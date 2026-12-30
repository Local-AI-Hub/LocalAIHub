"""Background Blender worker. All scene edits are confined to this process."""
import bpy
import json
import os
import sys
from pathlib import Path

job = Path(sys.argv[-1])
request = json.loads(job.read_text(encoding="utf8"))
directory = job.parent


def armature(obj):
    bones = obj.data.bones
    return dict(name=obj.name, count=len(bones), truncated=len(bones) > 512,
                bones=[dict(name=b.name, parent=b.parent.name if b.parent else None,
                            deform=b.use_deform, head=list(b.head_local), tail=list(b.tail_local))
                       for b in list(bones)[:512]])


def describe(scene):
    r = scene.render
    return dict(name=scene.name, surfaces=[dict(name=o.name,kind=o.type,
                points=len(o.data.vertices if o.type=='MESH' else o.data.points),
                strands=len(o.data.curves) if o.type=='CURVES' else 0,
                groups=[g.name for g in o.vertex_groups][:512] if o.type=='MESH' else [])
                for o in scene.objects if o.type in ('MESH','CURVES')][:512], armatures=[armature(o) for o in scene.objects if o.type == "ARMATURE"],
                studioCameras=[dict(name=o.name,id=o.get("studio_camera_id"),studioName=o.get("studio_name")) for o in scene.objects if o.type=="CAMERA" and isinstance(o.get("studio_camera_id"),str)],
                cameras=sorted(o.name for o in scene.objects if o.type == "CAMERA"),
                camera=scene.camera.name if scene.camera else None, start=scene.frame_start,
                end=scene.frame_end, current=scene.frame_current, engine=r.engine,
                width=r.resolution_x, height=r.resolution_y, percent=r.resolution_percentage,
                fps=r.fps / r.fps_base)


def dependencies(fingerprint=False):
    import hashlib
    files = []
    missing = set()
    for group in (bpy.data.libraries, bpy.data.images, bpy.data.movieclips,
                  bpy.data.sounds, bpy.data.fonts, bpy.data.cache_files):
        for item in group:
            name = item.filepath
            if not name or name == "<builtin>" or getattr(item, "packed_file", None):
                continue
            if getattr(item, "source", "") in ("GENERATED", "VIEWER"):
                continue
            filename = bpy.path.abspath(name, library=item.library)
            filename = filename.replace("<UDIM>", "1001")
            if fingerprint:
                try:
                    stat = os.stat(filename)
                    files.append((filename, stat.st_size, stat.st_mtime_ns))
                except OSError:
                    files.append((filename, -1, -1))
            if not os.path.exists(filename):
                missing.add(name)
    # PC2 files belong to mesh modifiers, outside bpy.data.cache_files.
    for owner in bpy.data.objects:
        for modifier in owner.modifiers:
            if modifier.type != 'MESH_CACHE' or modifier.cache_format != 'PC2':
                continue
            name = modifier.filepath
            filename = bpy.path.abspath(name, library=owner.library)
            try:
                stat = os.stat(filename)
                if not os.path.isfile(filename) or stat.st_size < 32:
                    raise ValueError()
                if fingerprint:
                    files.append((filename, stat.st_size, stat.st_mtime_ns))
            except (OSError, ValueError):
                missing.add(name or 'Unassigned PC2 cache')
    if fingerprint:
        return hashlib.sha256(json.dumps(sorted(files)).encode()).hexdigest()
    return sorted(missing)


def character_job():
    from mathutils import Quaternion, Vector
    scene = bpy.data.scenes[request["scene"]]
    bpy.context.window.scene = scene
    rig = scene.objects[request["armature"]]
    if request["format"] == "glb":
        bpy.ops.object.select_all(action='DESELECT')
        meshes = [o for o in scene.objects if o.type == 'MESH' and o.find_armature() == rig]
        if not meshes:
            raise RuntimeError("No skinned meshes")
        for obj in [rig] + meshes:
            obj.hide_select = obj.hide_viewport = False
            obj.hide_set(False)
            obj.select_set(True)
        bpy.context.view_layer.objects.active = rig
        scene.frame_start, scene.frame_end = request["start"], request["end"]
        scene.frame_set(scene.frame_start)
        bpy.ops.export_scene.gltf(filepath=str(directory / "studio.glb"), export_format="GLB",
            use_selection=True, export_animations=True, export_animation_mode='SCENE',
            export_frame_range=True, export_anim_slide_to_zero=True, export_force_sampling=True, export_skins=True)
        print("HUB_DONE 1", flush=True)
        return
    data = request["motion"]
    anim = rig.animation_data_create()
    # Keep source strips in order. Push the active action down with its slot,
    # blend and extrapolation intact so a bounded strip can sit above it.
    if rig.library or anim.use_tweak_mode or any(t.is_solo for t in anim.nla_tracks) or (not anim.use_nla and anim.nla_tracks):
        raise ValueError("Unsupported linked, solo or disabled animation stack")
    import math
    start = request["start"]
    finish = start + (len(data["frames"])-1)*scene.render.fps/scene.render.fps_base/data["fps"]
    def evaluated(frame):
        scene.frame_set(frame)
        return [(rig.matrix_world @ bone.matrix).copy() for bone in rig.pose.bones]
    outside = {frame:evaluated(frame) for frame in
               {scene.frame_start,scene.frame_end,start-1,math.floor(finish)+1}
               if frame < start or frame > finish}
    scene.frame_set(start)
    if anim.action:
        old = anim.action
        slot = getattr(anim, "action_slot", None)
        if old.frame_range[1] <= old.frame_range[0] or anim.action_influence != 1:
            raise ValueError("Unsupported static or partial action")
        base = anim.nla_tracks.new()
        base.name = old.name
        strip = base.strips.new(old.name, int(old.frame_range[0]), old)
        if slot: strip.action_slot = slot
        strip.frame_start = old.frame_range[0]
        strip.frame_end = old.frame_range[1]
        strip.extrapolation = anim.action_extrapolation
        strip.blend_type = anim.action_blend_type
        anim.action = None
    anim.use_nla = True
    action = bpy.data.actions.new("Studio performance")
    anim.action = action
    targets = []
    for pair in data["entries"]:
        bone = rig.pose.bones[pair["to"]]
        basis = (rig.matrix_world @ bone.bone.matrix_local).to_quaternion()
        key = str(pair["from"])
        if key not in data["active"] and not (key == data["hips"] and data["translate"]): continue
        if any(not c.mute and c.influence for c in bone.constraints) or any(d.data_path.startswith(bone.path_from_id()) for d in anim.drivers):
            raise ValueError("Cannot replace constrained or driven channels")
        targets.append((key, bone, basis, pair.get("weight",1), bone.location.copy(), pair.get("twist")))
    expected = {}
    previous = {}
    for i, sample in enumerate(data["frames"]):
        f = request["start"] + i * scene.render.fps / scene.render.fps_base / data["fps"]
        for key, bone, basis, weight, origin, twist in targets:
            if key in data["active"]:
                x,y,z,w = sample["rotations"].get(key, [0,0,0,1])
                q = basis.inverted() @ Quaternion((w,x,y,z)) @ basis
                if twist:
                    # Blender bones run along local Y. Keep the full hinge swing
                    # on the proximal joint and split only axial rotation.
                    swing, angle = q.to_swing_twist('Y')
                    axial = Quaternion((0, 1, 0), angle * weight)
                    q = swing @ axial if twist == 'base' else axial
                elif weight != 1: q = Quaternion().slerp(q, weight)
                if bone.rotation_mode == 'QUATERNION':
                    if bone.name in previous and previous[bone.name].dot(q) < 0: q.negate()
                    previous[bone.name] = q
                    bone.rotation_quaternion = q
                    channel = "rotation_quaternion"
                elif bone.rotation_mode == 'AXIS_ANGLE':
                    axis, angle = q.to_axis_angle()
                    bone.rotation_axis_angle = (angle, *axis)
                    channel = "rotation_axis_angle"
                else:
                    bone.rotation_euler = q.to_euler(bone.rotation_mode, bone.rotation_euler)
                    channel = "rotation_euler"
                bone.keyframe_insert(channel, frame=f, group=bone.name)
            if key == data["hips"] and data["translate"]:
                matrix = (rig.matrix_world @ bone.bone.matrix_local).to_3x3()
                delta = Vector(sample["offset"])
                if data.get("relative"):
                    delta -= Vector(data["frames"][0]["offset"])
                bone.location = matrix.inverted() @ (delta / scene.unit_settings.scale_length)
                if data.get("relative"): bone.location += origin
                bone.keyframe_insert("location", frame=f, group=bone.name)
        if i in (0, len(data["frames"])//2, len(data["frames"])-1):
            expected[f] = [(bone, bone.matrix_basis.copy()) for _, bone, *_ in targets]
        print("HUB_DONE", i+1, flush=True)
    slot = getattr(anim, "action_slot", None)
    anim.action = None
    layer = anim.nla_tracks.new()
    layer.name = action.name
    strip = layer.strips.new(action.name, request["start"], action)
    if slot: strip.action_slot = slot
    strip.extrapolation = 'NOTHING'
    strip.blend_type = 'REPLACE'
    if len(data["frames"]) == 1:
        strip.frame_end = request["start"] + 0.01
    def close(a,b):
        return all(abs(x-y)<.0005 for u,v in zip(a,b) for x,y in zip(u,v))
    for frame, matrices in outside.items():
        if any(not close(a,b) for a,b in zip(matrices,evaluated(frame))):
            raise ValueError("The new strip would change existing motion outside the range")
    for frame, channels in expected.items():
        scene.frame_set(math.floor(frame),subframe=frame-math.floor(frame))
        if any(not close(bone.matrix_basis, matrix) for bone,matrix in channels):
            raise ValueError("The animation stack does not reproduce the supplied pose")
    scene.frame_start = min(scene.frame_start, request["start"])
    scene.frame_end = max(scene.frame_end, int(f+0.999999))
    scene.frame_set(request["start"])
    bpy.ops.file.make_paths_absolute()
    bpy.ops.wm.save_as_mainfile(filepath=str(directory / "studio.blend"), copy=True, relative_remap=False)


def render():
    scene = bpy.data.scenes[request["scene"]]
    camera = scene.objects[request["camera"]]
    if camera.type != 'CAMERA':
        raise ValueError("camera")
    bpy.context.window.scene = scene
    # Timeline camera cuts and compositor file outputs must not redirect the job.
    for marker in scene.timeline_markers:
        if marker.camera:
            marker.camera = None
    trees = list(bpy.data.node_groups)
    for other in bpy.data.scenes:
        tree = getattr(other, "compositing_node_group", None) or getattr(other, "node_tree", None)
        if tree:
            trees.append(tree)
    for tree in trees:
        for node in tree.nodes:
            if node.type == 'OUTPUT_FILE':
                node.mute = True
    r = scene.render
    r.threads_mode="FIXED"
    r.threads=int(os.environ.get("HUB_WORKER_THREADS", "1"))
    r.use_sequencer = False
    r.use_multiview = False
    r.use_border = False
    chunk=request.get('chunk')
    if chunk:
        import hashlib
        q=request['queue']
        if dependencies():raise ValueError('Missing dependencies')
        if dependencies(True)!=chunk['dependencies'] or bpy.app.version_string!=chunk['version']:
            raise ValueError('Changed dependencies or Blender version')
        w,h=r.resolution_x,r.resolution_y
        r.resolution_percentage=100
        r.resolution_x,r.resolution_y=[max(4,round(q['size']*x/max(w,h))) for x in (w,h)]
        device='CPU'
        r.engine='CYCLES'
        scene.cycles.samples=q['samples']
        scene.cycles.device='CPU'
        if q['engine']=='workbench':
            r.engine='BLENDER_WORKBENCH'
            r.use_compositing=False
            device='Workbench'
        elif q['engine']=='eevee':
            for name in ['BLENDER_EEVEE','BLENDER_EEVEE_NEXT']:
                try:
                    r.engine=name
                    device='EEVEE'
                    break
                except TypeError:pass
            if device=='CPU' and not q['fallback']:raise ValueError('EEVEE unavailable')
            if hasattr(scene,'eevee') and hasattr(scene.eevee,'taa_render_samples'):scene.eevee.taa_render_samples=q['samples']
        elif q['device']!='cpu':
            prefs=bpy.context.preferences.addons['cycles'].preferences
            for kind in (['CUDA','OPTIX'] if q['device']=='auto' else [q['device'].upper()]):
                try:
                    prefs.compute_device_type=kind
                    prefs.refresh_devices()
                    gpu=next(d for d in prefs.devices if d.type==kind)
                    for d in prefs.devices:d.use=d.id==gpu.id
                    scene.cycles.device='GPU'
                    device=kind
                    break
                except (TypeError,RuntimeError,StopIteration):pass
            if device=='CPU' and not q['fallback']:raise ValueError('GPU unavailable')
        print('HUB_DEVICE '+device,flush=True)
    elif request["draft"]:
        r.engine = "BLENDER_WORKBENCH"
        r.use_compositing = False
        r.resolution_percentage = min(100, max(1, 96000 // max(r.resolution_x, r.resolution_y)))
    r.image_settings.file_format = 'PNG'
    r.image_settings.color_mode = 'RGBA'
    r.image_settings.color_depth = '8'
    r.use_file_extension = True
    for i, frame in enumerate(range(request["start"], request["end"] + 1)):
        if chunk and not chunk['first']<=i<=chunk['last']:continue
        scene.frame_set(frame)
        scene.camera = camera
        r.filepath = str(directory / ("frame-%06d.png" % i))
        print("HUB_FRAME", i, frame, flush=True)
        bpy.ops.render.render(write_still=True, scene=scene.name)
        if not Path(r.filepath).is_file():
            raise RuntimeError("missing output")
        if chunk:
            if dependencies(True)!=chunk['dependencies']:raise ValueError('Changed dependencies')
            png=Path(r.filepath)
            image=bpy.data.images.load(str(png),check_existing=False)
            try:
                width,height=image.size
                if width!=r.resolution_x or height!=r.resolution_y:raise ValueError('Wrong frame size')
                image.scale(32,32)
                pixels=list(image.pixels)
                values=[sum(pixels[j:j+3])/3 for j in range(0,len(pixels),4)]
                flags=[]
                if max(values)<.005:flags.append('dark')
                if min(values)>.97:flags.append('white')
                if max(values)-min(values)<.01:flags.append('flat')
                if max(pixels[3::4])<.01:flags.append('transparent')
            finally:bpy.data.images.remove(image)
            dest=Path(chunk['dir'])/png.name
            meta=png.with_suffix('.json')
            meta.write_text(json.dumps(dict(frame=frame,hash=hashlib.sha256(png.read_bytes()).hexdigest(),flags=flags,device=device,job=request['jobId'])))
            # The user may publish to a different volume. Commit each cache
            # entry on its own volume and write its checksum record last.
            import shutil, tempfile
            for src,target in [(png,dest),(meta,str(dest)+'.json')]:
                with tempfile.NamedTemporaryFile(dir=dest.parent,delete=False) as partial:
                    with src.open('rb') as source:
                        shutil.copyfileobj(source,partial)
                os.replace(partial.name,target)
        print("HUB_DONE", i + 1, flush=True)


bpy.ops.wm.open_mainfile(filepath=request["source"], load_ui=False, use_scripts=False)
if not bpy.data.filepath or not os.path.samefile(bpy.data.filepath, request["source"]):
    raise RuntimeError("Could not load file")
if request.get("soft"):
    if dependencies() or dependencies(True)!=request["stamp"] or bpy.app.version_string!=request["version"]:
        raise ValueError("Changed dependencies")
    import runpy
    runpy.run_path(str(Path(__file__).with_name("soft_bake.py")), init_globals={"request":request,"directory":directory})
elif "motionProbe" in request:
    import importlib.util
    module = importlib.util.spec_from_file_location("hub_probe", Path(__file__).with_name("motion_probe.py"))
    probe = importlib.util.module_from_spec(module)
    module.loader.exec_module(probe)
    if dependencies() or dependencies(True) != request["stamp"]:
        raise ValueError("Relink changed assets")
    report = probe.probe(request["motionProbe"], lambda n: print("HUB_QA", n, flush=True))
    if dependencies(True) != request["stamp"]:
        raise ValueError("Changed assets")
    (directory / "probe.json").write_text(json.dumps(report, allow_nan=False), encoding="utf8")
elif "armature" in request:
    character_job()
elif "scene" in request:
    render()
else:
    report = dict(active=bpy.context.scene.name, scenes=[describe(s) for s in bpy.data.scenes],
                  missing=dependencies(), dependencyStamp=dependencies(True), version=bpy.app.version_string)
    (directory / "inspection.json").write_text(json.dumps(report), encoding="utf8")
