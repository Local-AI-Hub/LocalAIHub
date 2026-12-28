import bpy,sys,math
from pathlib import Path
path=Path(sys.argv[-1])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(path))
import tempfile
work=tempfile.TemporaryDirectory()
blend=str(Path(work.name)/'roundtrip.blend')
bpy.ops.wm.save_as_mainfile(filepath=blend)
bpy.ops.wm.open_mainfile(filepath=blend)
objects=list(bpy.context.scene.objects)
rig=next(o for o in objects if o.type=='ARMATURE')
print('rig',len(rig.data.bones),'images',[(x.name,x.colorspace_settings.name) for x in bpy.data.images])
print('meshes',[o.name for o in objects if o.type=='MESH'])
def mesh(name):return next(o for o in objects if o.type=='MESH' and o.name.startswith(name))
def points(o):
 bpy.context.view_layer.update()
 e=o.evaluated_get(bpy.context.evaluated_depsgraph_get())
 return [e.matrix_world@v.co for v in e.data.vertices]
def delta(o,b):
 d=max((x-y).length for x,y in zip(points(o),b))*1000
 print(o.name,round(d,4))
 return d
assert len(rig.data.bones)==1185
assert {'sRGB','Non-Color'} <= {i.colorspace_settings.name for i in bpy.data.images if i.packed_file}
for name,key in [('Left eye','eyeLookInLeft'),('Fitted body','eyeBlinkLeft'),('Teeth','jawOpen'),('Teeth','tongueOut')]:
 o=mesh(name)
 k=o.data.shape_keys.key_blocks[key]
 b=points(o);k.value=1;print(key);assert delta(o,b)>.01;k.value=0
for joint,names in [('lowerarm_l',['Studio warm-up jacket','Fitted body']),('calf_l',['Tapered track trousers']),('head',['Gathered chignon'])]:
 bone=rig.pose.bones[joint]
 before=[(mesh(n),points(mesh(n))) for n in names]
 bone.rotation_mode='XYZ';bone.rotation_euler.x=.6
 for o,b in before:assert delta(o,b)>5
 bone.rotation_euler.x=0
bpy.ops.wm.read_factory_settings(use_empty=True)
work.cleanup()
print('PASS')
