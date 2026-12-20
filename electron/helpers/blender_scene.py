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
if "scene" in request:
    render()
else:
    report = dict(active=bpy.context.scene.name, scenes=[describe(s) for s in bpy.data.scenes],
                  missing=dependencies(), version=bpy.app.version_string)
    (directory / "inspection.json").write_text(json.dumps(report), encoding="utf8")
