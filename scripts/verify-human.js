const path=require('path'),fs=require('fs-extra'),assert=require('node:assert/strict');
const {execFileSync}=require('child_process');
const ffmpeg=require('ffmpeg-ffprobe-static').ffmpegPath;

module.exports=async function verifyHuman({root,run,action,dispatch,blender,current}){
  const filePath=path.join(root,'body.png'),side=path.join(root,'profile.png'),video=path.join(root,'front.mp4');
  function draw(file,profile){
    const boxes=profile?[[83,14,50,63,'orange'],[76,77,67,151,'blue'],[79,228,55,196,'red']]:
      [[89,14,40,66,'orange'],[65,80,90,147,'blue'],[35,83,34,13,'blue'],[150,83,34,13,'blue'],
       [35,93,17,135,'orange'],[167,93,17,135,'orange'],[66,227,39,197,'red'],[115,227,39,197,'red']];
    execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','color=white:s=220x448:d=2','-vf',
      boxes.map(box=>'drawbox='+box.join(':')+':fill').join(','),...(file===video?[]:['-frames:v','1']),file],{windowsHide:true});
  }
  draw(filePath,false);draw(side,true);draw(video,false);
  const human={isolation:'border',landmarks:false};
  const check=async(overrides,fail=false)=>run({action:'reviewHuman',filePath,human:{...human,...overrides}},fail);
  for(const item of [{height:-1},{guides:{chin:.19,shoulder:.15}},{guides:{knee:2}},{guides:{bad:1}},{tripo:1}]){
    await check(item,true);
  }
  const front=await check({});
  assert(front.capture.selected.legsClear);
  assert.equal(front.capture.silhouette.length,100);
  const multi=await check({side,back:filePath});
  assert.notEqual(multi.capture.measurements.headDepth,front.capture.measurements.headDepth);
  const clip=await run({action:'reviewHuman',filePath:video,human:{...human,video:true,count:3,duration:1}});
  assert.equal(clip.capture.candidates.length,3);
  await run({action:'reviewHuman',filePath:video,human:{...human,video:true,count:3,duration:20}},true);
  const job=await run({action:'human',filePath,human:{...human,side,back:filePath,face:filePath,
    accessory:'glasses',hair:'long',hairColor:'#533225',beard:'short',hem:'short',guides:{hip:.502}}});
  assert.equal(job.capture.measurements.hip,.502);
  assert.equal(job.rig.testsPerformed.unweighted,0);
  assert(job.rig.testsPerformed.depthMetres.Palm>.03);
  assert.equal(Object.keys(job.rig.testsPerformed.bends).length,6);
  assert.equal(job.rig.joints,54);
  assert.equal(Object.keys(job.rig.testsPerformed.fingerTests).length,10);
  assert(Object.values(job.rig.testsPerformed.targetTravel).filter(x=>x>0).length>=55);
  assert(job.profile.faceControls.eyeBlinkLeft&&job.profile.faceControls.jawOpen&&job.profile.faceControls.mouthSmileRight);
  const doc=await fs.readJson(job.filePath);
  assert(doc.images.some(i=>i.bufferView!=null||i.uri?.startsWith('data:')));
  assert(doc.meshes.some(m=>m.primitives[0].attributes.TEXCOORD_0!=null));
  const solver=require('../electron/shared/character.cjs').create(require('three'),doc,0);
  const {leftForearm,leftHand,rightShin}=job.profile.map;
  const pose=solver.solve({...job.profile,keys:[{frame:0,rotations:{[leftForearm]:[90,0,0],[leftHand]:[0,60,0],[rightShin]:[75,0,0]}}]},0,'linear');
  assert(pose.weights.leftElbowVolume>.5&&pose.weights.rightKneeVolume>.4);
  assert(pose.weights.rightElbowVolume<.001);
  const twist=solver.bones.find(b=>b.name==='leftForearmTwist');
  assert(Math.abs(pose.solvedPose.rotations[twist.id][1]-39)<.1);
  const copy=path.join(root,'copy.gltf');
  await fs.copy(job.filePath,copy);
  const restored=await run({action:'openPackage',filePath:copy});
  assert.deepEqual(restored.rig.warnings,job.rig.warnings);
  assert.deepEqual(restored.profile.faceControls,job.profile.faceControls);
  assert((await action({action:'packages'})).packages.some(row=>row.filePath===job.filePath));
  const scene=current(),actor={projectId:scene.id,revision:scene.revision,objectId:scene.objects.at(-1).id,frame:0,end:12};
  const face=args=>dispatch('hub_facial_animation',{...actor,...args});
  const audit=await face({action:'validate'});
  assert.deepEqual(audit.missing,[]);
  assert.deepEqual(audit.hands,{left:15,right:15});
  const hand=await dispatch('hub_hand_animation',{...actor,action:'gesture',gesture:'grip',closeFrames:6,diameter:.04,spread:.2,jointCurls:{index:[0,.5,1]}});
  assert.equal(hand.plan.keys[1].frame,6);
  assert.equal(Object.keys(hand.plan.keys[1].rotations).length,15);
  const calibration={jawOpen:{neutral:.1,peak:.8}};
  scene.revision=actor.revision=(await face({action:'calibrate',calibration})).revision;
  assert.deepEqual((await face({action:'controls'})).calibration,calibration);
  const biased=await face({action:'expression',weights:{mouthSmileLeft:1,mouthSmileRight:1},asymmetry:.7});
  assert(biased.plan.keys.some(k=>k.weights.mouthSmileLeft===.3&&k.weights.mouthSmileRight===1));
  const saved=await run({action:'packageCharacter',projectId:scene.id,revision:scene.revision,objectId:actor.objectId});
  assert.deepEqual(saved.profile.faceCalibration,calibration);
  const bare=path.join(root,'bare.gltf');
  delete doc.extras;
  for(const mesh of doc.meshes){
    delete mesh.weights;
    if(mesh.extras)delete mesh.extras.targetNames;
    for(const p of mesh.primitives)delete p.targets;
  }
  for(const n of doc.nodes)delete n.weights;
  await fs.writeJson(bare,doc);
  const prepared=await run({action:'packageCharacter',filePath:bare,avatar:{prepareFace:true,map:job.profile.map}});
  assert(prepared.avatar.prepared.added.includes('mouthSmileLeft'));
  assert(prepared.profile.faceControls.eyeBlinkLeft);
  assert(!(await fs.readJson(bare)).meshes.some(m=>m.weights));
  const inspect=path.join(root,'validate-expression.py');
  await fs.writeFile(inspect,`import bpy,sys
for file in sys.argv[-2:]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=file)
    face=next(o for o in bpy.context.scene.objects if o.type=='MESH' and o.data.shape_keys and o.data.shape_keys.key_blocks.get('mouthSmileLeft'))
    def sample():
        bpy.context.view_layer.update()
        return [v.co.copy() for v in face.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.vertices]
    rest=sample()
    for channel in ('eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight','jawOpen'):
        key=face.data.shape_keys.key_blocks[channel]
        assert key.value==0
        key.value=1
        travel=[(a-b).length for a,b in zip(rest,sample())]
        assert max(travel)>.0001,channel
        key.value=0
`);
  execFileSync(blender,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',inspect,'--',job.filePath,prepared.filePath],{windowsHide:true});
  console.log('Human fitting, video selection, deformation and portable package checks passed.');
};
