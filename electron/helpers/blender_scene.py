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
    return dict(name=scene.name, armatures=[armature(o) for o in scene.objects if o.type == "ARMATURE"],
                cameras=sorted(o.name for o in scene.objects if o.type == "CAMERA"),
                camera=scene.camera.name if scene.camera else None, start=scene.frame_start,
                end=scene.frame_end, current=scene.frame_current, engine=r.engine,
                width=r.resolution_x, height=r.resolution_y, percent=r.resolution_percentage,
                fps=r.fps / r.fps_base)


def dependencies():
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
            if not os.path.exists(filename.replace("<UDIM>", "1001")):
                missing.add(name)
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
    if anim.action:
        anim.action.use_fake_user = True
    anim.action = bpy.data.actions.new("Studio performance")
    anim.use_nla = False
    targets = {}
    for pair in data["entries"]:
        bone = rig.pose.bones[pair["to"]]
        basis = (rig.matrix_world @ bone.bone.matrix_local).to_quaternion()
        targets[str(pair["from"])] = (bone, basis)
    previous = {}
    for i, sample in enumerate(data["frames"]):
        f = request["start"] + i * scene.render.fps / scene.render.fps_base / data["fps"]
        for key, (bone, basis) in targets.items():
            if key in data["active"]:
                x,y,z,w = sample["rotations"].get(key, [0,0,0,1])
                q = basis.inverted() @ Quaternion((w,x,y,z)) @ basis
                if key in previous and previous[key].dot(q) < 0:
                    q.negate()
                previous[key] = q
                bone.rotation_mode = 'QUATERNION'
                bone.rotation_quaternion = q
                bone.keyframe_insert("rotation_quaternion", frame=f, group=bone.name)
            if key == data["hips"] and data["translate"]:
                matrix = (rig.matrix_world @ bone.bone.matrix_local).to_3x3()
                bone.location = matrix.inverted() @ Vector(sample["offset"])
                bone.keyframe_insert("location", frame=f, group=bone.name)
        print("HUB_DONE", i+1, flush=True)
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
    r.use_sequencer = False
    r.use_multiview = False
    r.use_border = False
    if request["draft"]:
        r.engine = "BLENDER_WORKBENCH"
        r.use_compositing = False
        r.resolution_percentage = min(100, max(1, 96000 // max(r.resolution_x, r.resolution_y)))
    r.image_settings.file_format = 'PNG'
    r.image_settings.color_mode = 'RGBA'
    r.image_settings.color_depth = '8'
    r.use_file_extension = True
    for i, frame in enumerate(range(request["start"], request["end"] + 1)):
        scene.frame_set(frame)
        scene.camera = camera
        r.filepath = str(directory / ("frame-%06d.png" % i))
        print("HUB_FRAME", i, frame, flush=True)
        bpy.ops.render.render(write_still=True, scene=scene.name)
        if not Path(r.filepath).is_file():
            raise RuntimeError("missing output")
        print("HUB_DONE", i + 1, flush=True)


bpy.ops.wm.open_mainfile(filepath=request["source"], load_ui=False, use_scripts=False)
if not bpy.data.filepath or not os.path.samefile(bpy.data.filepath, request["source"]):
    raise RuntimeError("Could not load file")
if "armature" in request:
    character_job()
elif "scene" in request:
    render()
else:
    report = dict(active=bpy.context.scene.name, scenes=[describe(s) for s in bpy.data.scenes],
                  missing=dependencies(), version=bpy.app.version_string)
    (directory / "inspection.json").write_text(json.dumps(report), encoding="utf8")
