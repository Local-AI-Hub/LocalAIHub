const assert=require('node:assert/strict'),fs=require('fs-extra'),path=require('path');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'rig-transfer-'));
const {match,mpfb}=require('../electron/services/studioTransfer');
const {boneRole}=require('../electron/shared/character.cjs');
async function test(){
 const source=['Hips','Spine','Spine1','Spine2','Neck','Head'],dest=['root','head','spine05','spine04','spine03','spine02','spine01','neck01','neck02','neck03'];
 for(const side of ['Left','Right']){
   const suffix='.'+side[0];
   for(const stem of ['Shoulder','Arm','ForeArm','Hand','UpLeg','Leg','Foot','ToeBase'])source.push(side+stem);
   for(const stem of ['clavicle','upperarm01','upperarm02','lowerarm01','lowerarm02','wrist','upperleg01','upperleg02','lowerleg01','lowerleg02','foot','toe1-1'])dest.push(stem+suffix);
   for(const [i,digit] of ['Thumb','Index','Middle','Ring','Pinky'].entries())for(let j=1;j<=3;j++){
     source.push(side+'Hand'+digit+j);dest.push('finger'+(i+1)+'-'+j+suffix);
   }
 }
 function skeleton(bones){
   return {bones,map:Object.fromEntries(bones.filter(b=>boneRole(b.name)).map(b=>[boneRole(b.name),b.id]))};
 }
 const src=skeleton(source.map((n,id)=>({id,name:'mixamorig:'+n}))),target=skeleton(dest.map(name=>({name,id:name})));
 const standard=match(src,target),preset=mpfb(src,target.bones);
 console.log('Matched source joints',standard.entries.length,new Set(preset.entries.map(e=>e.from)).size,'targets',preset.entries.length);
 assert.deepEqual(preset.unmatched,[]);
 assert.equal(mpfb(src,target.bones,{1:'spine03'}).entries.find(e=>e.from===1).confidence,'manual');
 const single=mpfb({bones:[src.bones[1]],map:{spine:1}},target.bones);
 assert.equal(single.entries.length,5);
 const app=await require('../electron/services/blenderService').discover({configRoot:root,toolsRoot:root});
 function run(script,...args){
   require('child_process').execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',script,'--',...args],{cwd:root,windowsHide:true});
 }
 const file=path.join(root,'rig.blend'),job=path.join(root,'job.json'),py=path.join(root,'test.py');
 fs.writeFileSync(py,`import bpy
bpy.ops.object.armature_add(enter_editmode=True)
o=bpy.context.object
o.name='Actor'
bones=o.data.edit_bones
prev=None
for i in range(5):
    b=bones.new('spine0'+str(5-i))
    b.head=(0,0,i)
    b.tail=(0,0,i+1)
    b.parent=prev
    b.roll=.13*i
    prev=b
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.wm.save_as_mainfile(filepath='rig.blend')
`);
 run(py);
 const before=fs.readFileSync(file);
 fs.writeJsonSync(job,{source:file,scene:'Scene',armature:'Actor',start:40,format:'blend',motion:{hips:'0',translate:false,entries:single.entries,active:['1'],fps:24,frames:[{rotations:{}},{rotations:{1:[Math.sin(.25),0,0,Math.cos(.25)]}}]}});
 run(path.resolve('electron/helpers/blender_scene.py'),job);
 assert(before.equals(fs.readFileSync(file)));
 fs.writeFileSync(py,`import bpy
bpy.ops.wm.open_mainfile(filepath='studio.blend',use_scripts=False)
rig=bpy.data.objects['Actor']
for f,angle in [(39,0),(40,0),(41,.5),(42,0)]:
    bpy.context.scene.frame_set(f)
    tip=rig.pose.bones['spine01']
    delta=tip.matrix @ tip.bone.matrix_local.inverted()
    assert abs(delta.to_quaternion().angle-angle)<.001
    if f==41:
        assert abs(tip.rotation_quaternion.angle-.1)<.001
        assert abs(tip.tail.y)>1
`);
 run(py);
 console.log('Distributed rotation and posed tip verified in reopened Blender scene');
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.remove(root));
