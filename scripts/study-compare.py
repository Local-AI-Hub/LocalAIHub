"""Render the two toy meshes only, after animation round trip."""
import sys, pathlib, bpy
from mathutils import Vector
folder=pathlib.Path(sys.argv[sys.argv.index('--')+1])
bpy.ops.wm.read_factory_settings(use_empty=True)
s=bpy.context.scene
s.render.engine='CYCLES'
s.cycles.samples=6
s.render.resolution_percentage=100
s.render.resolution_x=1440
s.render.resolution_y=450
s.world=bpy.data.worlds.new('World')
s.world.color=(.055,.073,.11)
s.render.fps=24
for i,name in enumerate(['toy-bound','dense-bound','separated-bound']):
    bpy.ops.import_scene.gltf(filepath=str(folder/(name+'.gltf')))
    obj=next(o for o in bpy.context.selected_objects if o.type=='MESH')
    top=obj
    while top.parent: top=top.parent
    top.location.x+=2.34*i-2.34
    mat=bpy.data.materials.new('Ceramic')
    mat.diffuse_color=(.13,.65,.62,1) if not i else (.33,.48,.99,1) if i==2 else (.94,.43,.16,1)
    mat.use_nodes=True
    mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=mat.diffuse_color
    obj.data.materials.clear()
    obj.data.materials.append(mat)
s.frame_set(12)
for loc,energy in [((-3,-4,5),750),((4,0,4),520)]:
    bpy.ops.object.light_add(type='AREA',location=loc)
    light=bpy.context.object
    light.rotation_euler=(Vector((0,0,1))-light.location).to_track_quat('-Z','Y').to_euler()
    light.data.energy=energy
    light.data.size=4
bpy.ops.object.camera_add(location=(1,-9,2.2))
s.camera=bpy.context.object
s.camera.rotation_euler=(Vector((0,0,1))-s.camera.location).to_track_quat('-Z','Y').to_euler()
s.camera.data.type='ORTHO'
s.camera.data.ortho_scale=7.4
s.render.filepath=str(folder/'comparison.png')
bpy.ops.render.render(write_still=True)
