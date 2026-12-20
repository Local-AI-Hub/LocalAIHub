"""Synthetic, fully local solver check. Run with factory settings in background."""
import bpy,os,sys,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parent))
from author import bake,Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.object.armature_add(enter_editmode=True)
rig=bpy.context.object
rig.name='Practice'
eb=rig.data.edit_bones
eb.remove(eb[0])
def joint(name,point,parent=None):
    b=eb.new(name)
    b.head=point
    b.tail=b.head+Vector((0,0,.05))
    if parent:b.parent=eb[parent]
joint('root',(0,0,0))
joint('spine',(0,0,1),'root')
joint('neck',(0,0,1.5),'spine')
for side,j in [('.L',1),('.R',-1)]:
    joint('hip'+side,(.1*j,0,.92),'root')
    joint('knee'+side,(.1*j,0,.48),'hip'+side)
    joint('ankle'+side,(.1*j,0,.04),'knee'+side)
    joint('shoulder'+side,(.18*j,0,1.4),'spine')
    joint('elbow'+side,(.48*j,0,1.4),'shoulder'+side)
    joint('wrist'+side,(.77*j,0,1.4),'elbow'+side)
    joint('hand'+side,(.86*j,0,1.4),'wrist'+side)
bpy.ops.object.mode_set(mode='OBJECT')
plan=json.loads(Path(__file__).with_name('practice.json').read_text())
if '--' in sys.argv:
    path=Path(sys.argv[sys.argv.index('--')+1])
    if path.exists() or path.suffix!='.blend':
        raise ValueError('Use a new .blend path')
    bpy.ops.wm.save_as_mainfile(filepath=str(path.resolve()))
bake(plan)
sc=bpy.context.scene
assert sc.frame_end==49
for f in range(1,50):
    sc.frame_set(f)
    for s,j in [('.L',1),('.R',-1)]:
        assert (rig.pose.bones['ankle'+s].head-Vector((.14*j,0,.06))).length<.001
assert rig.animation_data.action
print('Synthetic action and both ankle contacts verified across 49 frames.')
