"""Generate an original skinned test mannequin in Blender. No external assets."""
import bpy,sys
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.object.armature_add(enter_editmode=True)
rig=bpy.context.object
bones=rig.data.edit_bones
bones.remove(bones[0])
parts=[]
def bone(name,start,end,parent=None,radius=.055):
    b=bones.new(name)
    b.head=start
    b.tail=end
    if parent:b.parent=bones[parent]
    parts.append((name,Vector(start),Vector(end),radius))
bone('hips',(0,0,1),(0,0,1.2),radius=.15)
bone('spine',(0,0,1.2),(0,0,1.55),'hips',.18)
bone('head',(0,0,1.55),(0,0,1.85),'spine',.12)
bone('RibbonBase',(0,.15,1.78),(0,.24,1.63),'head',.015)
bone('RibbonMid',(0,.24,1.63),(0,.33,1.48),'RibbonBase',.015)
bone('RibbonTip',(0,.33,1.48),(0,.42,1.33),'RibbonMid',.015)
for side,s in [('left',1),('right',-1)]:
    x=.11*s
    bone(side+'Thigh',(x,0,1),(x,0,.54),'hips')
    bone(side+'Shin',(x,0,.54),(x,0,.08),side+'Thigh')
    bone(side+'Foot',(x,0,.08),(x,-.18,.08),side+'Shin')
    bone(side+'Arm',(.2*s,0,1.5),(.5*s,0,1.5),'spine')
    bone(side+'Forearm',(.5*s,0,1.5),(.8*s,0,1.5),side+'Arm')
    bone(side+'Hand',(.8*s,0,1.5),(.93*s,0,1.5),side+'Forearm')
    for i,finger in enumerate(['Thumb','Index','Middle','Ring','Pinky']):
        parent=side+'Hand'
        for j in range(3):
            name=side+'Hand'+finger+str(j+1)
            px=.92+.034*j
            y=(i-2)*.019
            bone(name,(px*s,y,1.5),((px+.034)*s,y,1.5),parent,.008)
            parent=name
bpy.ops.object.mode_set(mode='OBJECT')
for name,a,b,r in parts:
    bpy.ops.mesh.primitive_cube_add(size=1,location=(a+b)*.5)
    obj=bpy.context.object
    obj.dimensions=(2*r,2*r,(b-a).length)
    obj.rotation_euler=(b-a).to_track_quat('Z','Y').to_euler()
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    obj.vertex_groups.new(name=name).add(list(range(8)),1,'REPLACE')
    if name=='head':
        obj.shape_key_add(name='Basis')
        jaw=obj.shape_key_add(name='jawOpen')
        jaw.value=0
        for v in jaw.data:
            v.co.x*=3.5
        for label in ['viseme_PP','mouthSmileLeft','mouthSmileRight','eyeBlinkLeft','eyeBlinkRight','eyeLookOutLeft','eyeLookInRight','eyeLookInLeft','eyeLookOutRight','eyeLookUpLeft','eyeLookDownLeft','eyeLookUpRight','eyeLookDownRight']:
            key=obj.shape_key_add(name=label,from_mix=False)
            key.value=0
            key.data[0].co.z+=.01
    obj.parent=rig
    obj.modifiers.new('Deform','ARMATURE').object=rig
bpy.ops.export_scene.gltf(filepath=sys.argv[-1],export_format='GLB',export_animations=False)
