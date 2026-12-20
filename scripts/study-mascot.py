"""Original rigid-looking toy, voxel-fused to test automatic deformation."""
import bpy, sys, pathlib
out=pathlib.Path(sys.argv[sys.argv.index('--')+1])
bpy.ops.wm.read_factory_settings(use_empty=True)
def part(x,z,w,h,d=.12):
    bpy.ops.mesh.primitive_uv_sphere_add(location=(x,0,z))
    bpy.context.object.scale=(w,d,h)
part(0,1.24,.245,.39,.16)
part(0,1.79,.24,.235,.21)
for sign in (-1,1):
    part(.145*sign,.55,.116,.55)
    part(.145*sign,.1,.13,.1,.19)
    part(.54*sign,1.445,.4,.097,.10)
    part(.94*sign,1.445,.105,.12)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.join()
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
o=bpy.context.object
o.data.remesh_voxel_size=.019
bpy.ops.object.voxel_remesh()
bpy.ops.export_scene.gltf(filepath=str(out/'toy.glb'))
s=bpy.context.scene
s.render.engine='CYCLES'
s.cycles.samples=4
s.render.film_transparent=True
s.render.resolution_percentage=100
s.render.resolution_x=s.render.resolution_y=512
s.world=bpy.data.worlds.new('Light')
s.world.color=(.4,.4,.4)
bpy.ops.object.light_add(type='AREA',location=(1,-3,4))
bpy.context.object.data.energy=350
bpy.ops.object.camera_add(location=(0,-5,1),rotation=(1.57079633,0,0))
s.camera=bpy.context.object
s.camera.data.type='ORTHO'
s.camera.data.ortho_scale=2.35
s.render.filepath=str(out/'toy.png')
bpy.ops.render.render(write_still=True)
