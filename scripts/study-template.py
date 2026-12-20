"""Optional offline MPFB benchmark, no project or user configuration saved."""
import bpy, sys, time, pathlib, addon_utils, json
out = pathlib.Path(sys.argv[sys.argv.index('--')+1])
start = time.perf_counter()
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
assert addon_utils.enable('bl_ext.blender_org.mpfb',default_set=True)
from bl_ext.blender_org.mpfb.services.humanservice import HumanService
body = HumanService.create_human()
HumanService.add_builtin_rig(body,'mixamo')
rig = body.find_armature()
assert rig
print('TEMPLATE',len(body.data.vertices),len(rig.data.bones),time.perf_counter()-start,flush=True)
bpy.ops.object.select_all(action='DESELECT')
body.select_set(True)
rig.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(out/'template.glb'),use_selection=True,export_apply=True,export_animations=False,export_materials='NONE')
