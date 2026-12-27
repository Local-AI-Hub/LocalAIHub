"""Pack the preview planes and sampled camera path into an editable scene."""
import json
import sys
from pathlib import Path
import bpy

cfg = json.loads(Path(sys.argv[-1]).read_text())
folder = Path(cfg["dir"])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 4
scene.cycles.use_denoising = False
scene.view_settings.view_transform = "Standard"
scene.render.resolution_x = cfg["width"]
scene.render.resolution_y = cfg["height"]
scene.render.resolution_percentage = 100
scene.render.fps = cfg["fps"]
scene.frame_end = cfg["frames"]
bpy.ops.object.camera_add(location=(0,0,0))
cam = scene.camera = bpy.context.object
cam.data.sensor_fit = 'HORIZONTAL'
cam.data.lens = cam.data.sensor_width * cfg["zoom"]
for frame in range(cfg["frames"]):
    t = frame/(cfg["frames"]-1)
    x,y = cfg["camera"]
    cam.location = (x*t*t*(3-2*t), y*t*t*(3-2*t), 0)
    cam.keyframe_insert(data_path="location",frame=frame+1)
for i,p in enumerate(cfg["planes"]):
    bpy.ops.mesh.primitive_plane_add(size=1,location=(0,0,-1/p))
    plane = bpy.context.object
    plane.scale = (1/p,cfg["height"]/cfg["width"]/p,1)
    plane.name = f"Depth {i+1}"
    mat = bpy.data.materials.new(plane.name)
    mat.use_nodes = True
    plane.data.materials.append(mat)
    nodes = mat.node_tree.nodes
    nodes.clear()
    link = mat.node_tree.links.new
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(str(folder/f"plane{i}.png"))
    tex.image.pack()
    emit = nodes.new("ShaderNodeEmission")
    mix = nodes.new("ShaderNodeMixShader")
    link(tex.outputs["Color"],emit.inputs["Color"])
    link(tex.outputs["Alpha"],mix.inputs[0])
    link(nodes.new("ShaderNodeBsdfTransparent").outputs[0],mix.inputs[1])
    link(emit.outputs[0],mix.inputs[2])
    link(mix.outputs[0],nodes.new("ShaderNodeOutputMaterial").inputs[0])
scene.cycles.transparent_max_bounces = 12
scene.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=str(folder/"shot.blend"))
print("HUB_RESULT "+json.dumps(dict(layers=len(cfg["planes"]))))
