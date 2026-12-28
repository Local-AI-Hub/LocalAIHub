const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const character=require('../electron/shared/character.cjs');
async function test(root){
  const paths={projectsRoot:root,tempRoot:root,runtimesRoot:root,configRoot:root};
  require('../electron/services/configService').getAppPaths=()=>paths;
  const {studio}=require('../electron/services/studioService');
  const app=await require('../electron/services/blenderService').discover(paths);
  assert(app);
  const source=path.join(root,'sample.glb');
  execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-P',path.resolve('scripts/character-fixture.py'),'--',source],{windowsHide:true});
  const {dispatch}=require('../electron/agent/operations.cjs').createOperations({studio});
  let scene=await dispatch('hub_studio_edit',{detail:'full',action:'create',name:'Character test'});
  async function update(...operations){
    scene=await dispatch('hub_studio_edit',{detail:'full',projectId:scene.id,action:'update',revision:scene.revision,operations});
  }
  const inspect=frame=>dispatch('hub_studio_action',{projectId:scene.id,objectId:'body',frame,action:'rig'});
  await update({op:'add',type:'skeleton',id:'body',patch:{source,curve:'smooth'}},
    {op:'add',type:'camera',id:'cam',patch:{position:[0,-4,1],rotation:[90,0,0]}},
    {op:'scene',patch:{camera:'cam',fps:24,background:'#000000'}});
  const base=await inspect(0),map=base.suggested;
  const hand=(action,params={})=>dispatch('hub_hand_animation',{action,projectId:scene.id,revision:scene.revision,objectId:'body',frame:0,end:4,side:'left',...params});
  const fingers=await hand('inspect');
  assert.equal(Object.keys(fingers.suggested).length,5);
  const fist=await hand('gesture',{gesture:'fist',axes:{thumb:'-z'}});
  assert.equal(Object.keys(fist.plan.keys[0].rotations).length,15);
  assert(fist.plan.keys[0].rotations[fingers.suggested.thumb[0]][2]<0);
  const grip=await hand('gesture',{gesture:'grip',gripId:'cam',offset:[.55,.3,-3.77],pole:[0,1,0]});
  assert.equal(grip.plan.contacts.length,5);
  await assert.rejects(hand('gesture',{mapping:{thumb:[map.head,null,null]}}),/finger joints/);
  const {GLTFLoader}=await import('three/examples/jsm/loaders/GLTFLoader.js');
  global.ProgressEvent??=class{};
  const {model}=await require('../electron/services/studioMedia').media(source);
  const gltf=await new GLTFLoader().parseAsync(model,'');
  const visible=new Map();
  gltf.scene.traverse(n=>{const index=gltf.parser.associations.get(n)?.nodes;if(index!=null)visible.set(index,n);});
  assert(base.bones.every(b=>visible.has(b.id)));
  console.log('Mapped',map);
  assert.equal(Object.keys(map).length,15);
  const locks=['leftFoot','rightFoot','leftHand'].map(end=>{
    const {position,orientation}=base.transforms[map[end]];
    return {end,start:0,until:4,target:end==='leftHand'?[.55,-.23,1.3]:position,pole:end==='leftHand'?[0,1,0]:[0,-1,0],orientation};
  });
  const rig={skin:0,map,keys:[{frame:0,offset:[0,0,0],rotations:{}},{frame:4,offset:[.06,0,-.3],rotations:{[map.head]:[0,0,60]}}],
    contacts:locks,limits:{[map.head]:[[-20,-20,-20],[20,20,20]]},poses:[{name:'Dip',offset:[0,0,-.3],rotations:{}}]};
  const edit=rig=>update({op:'edit',id:'body',patch:{rig}});
  await edit(rig);
  const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
  for(let frame=0;frame<=4;frame++){
    const current=await inspect(frame);
    for(const c of locks){
      const solved=current.transforms[map[c.end]];
      assert(distance(solved.position,c.target)<.001,JSON.stringify(current.warnings));
      assert(Math.abs(Math.abs(solved.orientation.reduce((s,x,i)=>s+x*c.orientation[i],0))-1)<1e-5);
    }
    assert(current.balance);
  }
  const middle=await inspect(2);
  gltf.scene.rotation.x=Math.PI/2;
  for(const [id,t] of Object.entries(middle.transforms)){
    const obj=visible.get(+id);
    obj.position.fromArray(t.translation);obj.quaternion.fromArray(t.rotation);
  }
  gltf.scene.updateMatrixWorld(true);
  for(const c of locks){
    const n=visible.get(map[c.end]);
    assert(distance(n.getWorldPosition(n.position.clone()).toArray(),c.target)<.001);
  }
  await assert.rejects(edit({...rig,map:{...map,head:9999}}),/joint IDs/);
  assert(Math.abs(middle.transforms[map.hips].position[2]-.85)<1e-5);
  assert(Math.abs(character.poseAt(rig,1,'smooth').offset[2]+.046875)<1e-7);
  assert.equal(character.poseAt(rig,1,'hold').offset[2],0);
  await assert.rejects(edit({...rig,contacts:[...locks,locks[0]]}),/overlap/);
  await assert.rejects(edit({...rig,map:{...map,leftFoot:map.rightFoot}}),/distinct/);
  await edit({...rig,contacts:[{...locks[0],target:[8,0,0]}]});
  assert((await inspect(1)).warnings.length);
  scene=await dispatch('hub_studio_edit',{detail:'full',action:'undo',projectId:scene.id,revision:scene.revision});
  assert.equal(scene.objects[0].rig.poses[0].name,'Dip');
  const action=(object,action,other={})=>dispatch('hub_studio_action',{action,projectId:object.id,revision:object.revision,objectId:'body',...other});
  const solved=await inspect(4);
  assert(Math.abs(solved.solvedPose.rotations[map.head][2]-20)<.01);
  await action(scene,'savePreset',{kind:'pose',frame:4,name:'Captured pose'});
  const {presets}=await action(scene,'library');
  let second=await dispatch('hub_studio_edit',{detail:'full',action:'create',name:'Second take'});
  second=await dispatch('hub_studio_edit',{detail:'full',action:'update',projectId:second.id,revision:1,operations:[{op:'add',id:'body',type:'skeleton',patch:{source}}]});
  second=await action(second,'usePreset',{entryId:presets[0].id,frame:9});
  const reapplied=await action(second,'rig',{frame:9});
  for(const bone of base.bones)assert(distance(solved.transforms[bone.id].position,reapplied.transforms[bone.id].position)<.001);
  const recording=path.join(root,'take.mp4');
  execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','testsrc2=size=240x160:rate=24:duration=2','-c:v','libx264',recording]);
  const perf=(action,params={})=>dispatch(['frame','sheet','compare','check','capture','polish'].includes(action)?'hub_performance_view':'hub_performance_edit',{detail:'full',action,projectId:scene.id,revision:scene.revision,...params});
  const solver=character.create(require('three'),model);
  const capture=require('../electron/services/motionCapture');
  const row=Array.from({length:33},()=>[0,0,0,0]);
  row[11]=[0,0,1,1];row[13]=[0,0,.6,1];row[15]=[.2,0,.4,1];
  const draft=capture.draft([row,[]],scene,scene.objects[0],solver,rig,{mode:'body',frame:1,end:2});
  assert.deepEqual(draft.missing,[2]);
  assert.deepEqual(draft.partial,[1]);
  assert.equal(Object.keys(draft.plan.keys[0].rotations).length,2);
  assert.throws(()=>capture.draft([[]],scene,scene.objects[0],solver,rig,{mode:'body',frame:1,end:1}),/No confident/);
  if(process.env.HUB_CAPTURE_TEST_VIDEO){
    scene=await perf('link',{filePath:process.env.HUB_CAPTURE_TEST_VIDEO});
    if(process.env.LOCALAIHUB_HAND_TASK){
      const tracked=await hand('capture',{frame:0,end:11});
      assert(tracked.plan.keys.length);
      assert(tracked.plan.keys.every(k=>k.rotations[map.leftHand]?.every(Number.isFinite)));
      await perf('check',{objectId:'body',plan:tracked.plan});
      console.log('Finger samples',tracked.plan.keys.length,'missing',tracked.missing.length);
    }
    for(const mode of ['body','face']){
      const {plan,missing,partial}=await perf('capture',{objectId:'body',mode,frame:0,end:11,
        ...(mode==='face'&&process.env.HUB_CAPTURE_TEST_CROP?{crop:JSON.parse(process.env.HUB_CAPTURE_TEST_CROP)}:{})});
      assert(plan.keys.length);
      await perf('check',{objectId:'body',plan});
      console.log(mode,plan.keys.length,'keys',missing.length,'missing',partial.length,'partial');
    }
  }
  const slow=path.join(root,'slow.mp4');
  execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','testsrc2=size=160x96:rate=10:duration=1','-c:v','libx264',slow]);
  scene=await perf('link',{filePath:slow});
  const still=async frame=>(await perf('frame',{frame})).preview.data;
  assert.equal(await still(0),await still(2));
  assert.notEqual(await still(2),await still(3));
  assert.equal(await still(22),await still(23));
  scene=await perf('link',{filePath:recording});
  scene=await perf('sync',{inSeconds:.25,mirror:true,start:1});
  scene=await perf('note',{frame:2,end:3,kind:'contact',text:'Plant both feet'});
  assert.equal(scene.reference.notes.length,1);
  await assert.rejects(perf('frame',{frame:0}),/playhead/);
  await assert.rejects(perf('note',{frame:3,text:'stale',revision:1}),/Reload/);
  const sheet=await perf('sheet',{frame:1,count:6,step:3});
  assert.deepEqual(sheet.frames.map(k=>k.frame),[1,4,7,10,13,16]);
  assert.equal(sheet.frames[0].seconds,.25);
  const jpegSize=preview=>{
    const input=Buffer.from(preview.data,'base64');
    return execFileSync(require('ffmpeg-ffprobe-static').ffprobePath,['-v','error','-show_entries','stream=width,height','-of','csv=p=0','-i','pipe:0'],{input}).toString().trim();
  };
  assert.equal(jpegSize(sheet.preview),'1286,642');
  assert.equal(jpegSize((await perf('frame',{frame:2})).preview),'768,768');
  const before=await Promise.all([0,1,2,3,4].map(inspect));
  const plan={name:'Look aside',start:1,end:3,keys:[{frame:1,rotations:{head:[0,0,0]}},{frame:3,rotations:{head:[0,0,-20]}}]};
  const checked=await perf('check',{objectId:'body',plan});
  assert(checked.report.peakDegrees>0);
  await assert.rejects(perf('direct',{objectId:'body',plan:{...plan,end:2}}),/Order keys/);
  await assert.rejects(perf('direct',{objectId:'body',plan:{...plan,keys:[{frame:2,rotations:{unknown:[1,2,3]}}]}}),/Map/);
  const saved=await perf('direct',{objectId:'body',plan});
  scene=await dispatch('hub_studio_read',{projectId:scene.id});
  assert.equal(scene.revision,saved.revision);
  assert.deepEqual((await inspect(0)).transforms,before[0].transforms);
  assert.deepEqual((await inspect(4)).transforms,before[4].transforms);
  assert.notDeepEqual((await inspect(2)).transforms[map.head],before[2].transforms[map.head]);
  assert.deepEqual((await inspect(2)).transforms[map.leftFoot],before[2].transforms[map.leftFoot]);
  scene=await dispatch('hub_studio_edit',{detail:'full',action:'undo',projectId:scene.id,revision:scene.revision});
  assert.deepEqual((await inspect(2)).transforms,before[2].transforms);
  scene=await dispatch('hub_studio_edit',{detail:'full',action:'redo',projectId:scene.id,revision:scene.revision});
  const body=await inspect(2);
  assert(body.expressions.includes('jawOpen'));
  const face={name:'Expression',start:1,end:3,curve:'linear',keys:[{frame:1,weights:{jawOpen:0}},{frame:3,weights:{jawOpen:1}}]};
  await assert.rejects(perf('direct',{objectId:'body',plan:{...face,keys:[{frame:1,weights:{wrong:1}}]}}),/expression/);
  const savedFace=await perf('direct',{objectId:'body',plan:face});
  scene=await dispatch('hub_studio_read',{projectId:scene.id});
  assert.equal(scene.revision,savedFace.revision);
  assert.deepEqual((await inspect(2)).transforms,body.transforms);
  assert.equal((await inspect(2)).weights.jawOpen,.5);
  assert.equal((await inspect(4)).weights.jawOpen,undefined);
  const polish=await perf('polish',{objectId:'body',frame:0,end:4,smoothing:.5});
  assert.equal(polish.plan.keys[3].weights.jawOpen,.625);
  assert.equal(polish.plan.keys[0].weights.jawOpen,0);
  await perf('check',{objectId:'body',plan:polish.plan});
  await action(scene,'savePreset',{kind:'action',name:'Turn',start:0,end:4});
  const savedAction=(await action(scene,'library')).presets.find(p=>p.kind==='action');
  second=await action(second,'usePreset',{entryId:savedAction.id,frame:12});
  assert.equal((await action(second,'rig',{frame:15})).weights.jawOpen,1);
  assert.equal((await action(second,'rig',{frame:11})).weights.jawOpen,undefined);
  const facial=(action,params={})=>dispatch('hub_facial_animation',{action,projectId:scene.id,revision:scene.revision,objectId:'body',frame:0,end:4,...params});
  const custom=await facial('saveExpression',{name:'Grin',weights:{mouthSmileLeft:.7,mouthSmileRight:.9}});
  assert((await facial('expressions')).presets.some(p=>p.id===custom.id));
  const smile=await facial('expression',{presetId:custom.id,fade:1,strength:.5});
  assert.equal(smile.plan.keys[1].weights.mouthSmileLeft,.35);
  assert.equal(smile.plan.keys[0].weights.mouthSmileLeft,0);
  const voice=path.join(root,'voice.wav');
  execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','sine=frequency=850:duration=0.25','-af','adelay=250,apad=pad_dur=0.25',voice]);
  const speaking=await facial('speech',{filePath:voice,end:17});
  assert.equal(speaking.plan.keys[0].weights.jawOpen,0);
  assert(speaking.plan.keys[8].weights.jawOpen>.5);
  assert.equal(speaking.plan.keys[17].weights.jawOpen,0);
  const corrected=await facial('speech',{smoothing:0,cues:[{frame:1,shape:'AA',level:1},{frame:3,shape:'MBP',level:1}]});
  assert.equal(corrected.plan.keys[2].weights.jawOpen,.92);
  assert.equal(corrected.plan.keys[3].weights.jawOpen,0);
  assert.equal(corrected.plan.keys[3].weights.viseme_PP,1);
  assert.equal(corrected.plan.keys[2].weights.viseme_PP,0);
  await assert.rejects(facial('speech',{cues:[{frame:9,shape:'AA',level:1}]}),/mouth cues/);
  const lips=await perf('direct',{objectId:'body',plan:corrected.plan});
  scene=await dispatch('hub_studio_read',{projectId:scene.id});
  assert.deepEqual(scene.objects[0].rig.directions.find(d=>d.id===lips.directionId).cues,corrected.cues);
  scene=await dispatch('hub_studio_edit',{detail:'full',action:'undo',projectId:scene.id,revision:scene.revision});
  const blink=await facial('blink',{duration:3,interval:8});
  assert.equal(blink.plan.keys[1].weights.eyeBlinkRight,1);
  const look=await facial('gaze',{x:.5,y:-.25});
  assert.equal(look.plan.keys[0].weights.eyeLookOutLeft,.5);
  assert.equal(look.plan.keys[0].weights.eyeLookDownRight,.25);
  const track=await facial('gaze',{targetId:'cam'});
  assert.equal(track.plan.keys.length,5);
  await assert.rejects(facial('gaze',{targetId:'missing'}),/different scene/);
  for(const {plan} of [smile,blink,track]){
    await perf('direct',{objectId:'body',plan});
    scene=await dispatch('hub_studio_read',{projectId:scene.id});
  }
  const combined=await inspect(1);
  assert.equal(combined.weights.eyeBlinkLeft,1);
  assert.equal(combined.weights.mouthSmileRight,.45);
  assert.deepEqual((await inspect(2)).transforms,body.transforms);
  console.log('Expression library, audio analysis, cue correction, blinks and gaze passed');
  const gripCheck=await perf('check',{objectId:'body',plan:grip.plan});
  assert.equal(gripCheck.report.warnings.filter(w=>w.warning.includes('misses target')).length,0);
  assert(grip.plan.contacts.every(c=>Math.abs(Math.hypot(...c.orientation)-1)<1e-5));
  await perf('direct',{objectId:'body',plan:fist.plan});
  scene=await dispatch('hub_studio_read',{projectId:scene.id});
  assert((await inspect(2)).solvedPose.rotations[fingers.suggested.index[1]]);
  const worker=path.resolve('electron/helpers/blender_scene.py');
  const jobs=require('../electron/services/blenderRender').create({paths:()=>paths,worker,ffmpeg:()=>ffmpegPath});
  require('../electron/services/studioActions').setJobs(jobs);
  const job=await dispatch('hub_studio_action',{action:'render',projectId:scene.id,revision:scene.revision,mode:'sequence',size:320,start:0,end:4,samples:2});
  while(jobs.busy())await new Promise(r=>setTimeout(r,100));
  const result=jobs.status();
  assert.equal(result.status,'completed',result.message);
  const paired=await perf('compare',{frame:2,jobId:job.id});
  assert.equal(jpegSize(paired.preview),'1026,512');
  scene=await perf('note',{noteId:scene.reference.notes[0].id,remove:true});
  await assert.rejects(perf('compare',{frame:2,jobId:job.id}),/revision/);
  console.log('Reference sheet, notes, reversible motion ranges and matched render verified');
  const heights=[],widths=[];
  for(const name of (await fs.readdir(result.folder)).filter(n=>n.endsWith('.png'))){
    const raw=execFileSync(ffmpegPath,['-v','error','-i',path.join(result.folder,name),'-pix_fmt','gray','-f','rawvideo','-']);
    heights.push(Math.floor(raw.findIndex(v=>v>100)/320));
    const y=heights.at(-1);
    widths.push(Math.max(...Array.from({length:16},(_,i)=>raw.subarray((y+i)*320,(y+i+1)*320).filter(v=>v>100).length)));
  }
  console.log('Expression widths',widths);
  assert(widths[3]>widths[1]*1.35&&widths[4]<widths[3]);
  await update({op:'add',type:'layer',id:'plate',patch:{name:'MovingPlate',source:path.join(result.folder,'frame-0000000.png'),tracks:{position:[[0,[0,0,0]],[4,[4,0,0]]]}}});
  await dispatch('hub_studio_action',{action:'render',projectId:scene.id,revision:scene.revision,mode:'blend',start:0,end:4});
  while(jobs.busy())await new Promise(r=>setTimeout(r,100));
  const handoff=jobs.status();
  assert.equal(handoff.status,'completed',handoff.message);
  assert(handoff.filePath.endsWith('.blend'));
  execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec',handoff.filePath,'--python-exit-code','1','--python-expr',
    "import bpy; s=bpy.context.scene; assert s.camera and s.frame_start==0 and s.frame_end==4; s.frame_set(2); assert abs(bpy.data.objects['MovingPlate'].location.x-2)<.001; assert any(i.packed_file for i in bpy.data.images); assert abs(next(iter(bpy.data.shape_keys)).key_blocks['jawOpen'].value-.5)<.001; assert any(o.type=='ARMATURE' and o.animation_data for o in s.objects)"],{windowsHide:true});
  console.log('Action reuse, smoothing and Blender handoff verified');
  {
  scene=await studio({action:'create',name:'Shared contacts'});
  const actor=(id,x)=>({op:'add',id,type:'skeleton',patch:{source,position:[x,0,0],clip:-1,rig:{skin:0,map}}});
  await update(actor('one',0),actor('two',.05));
  const profileRig={skin:0,map,appearance:{jawOpen:.32},lengths:{[map.leftHand]:1.12}};
  await update({op:'edit',id:'one',patch:{rig:profileRig}});
  const act=(action,extra={})=>dispatch('hub_studio_action',{detail:'full',projectId:scene.id,revision:scene.revision,objectId:'one',action,...extra});
  await act('savePreset',{kind:'profile',name:'Profile test'});
  const entryId=(await act('library')).presets.find(p=>p.kind==='profile').id;
  scene=await act('usePreset',{objectId:'two',entryId});
  const second=await act('rig',{objectId:'two'});
  assert.equal(second.weights.jawOpen,.32);
  assert.deepEqual(scene.objects[1].rig.lengths,profileRig.lengths);
  const options={partnerId:'two',start:1,end:4,limb:'leftHand',partnerLimb:'leftHand'};
  await assert.rejects(act('shareContact',{...options,partnerId:'one'}),/different/);
  const report=await act('previewContact',{...options,offset:[10,0,0]});
  assert.equal(report.missed[0],4);
  const shared=await act('shareContact',options);
  await assert.rejects(act('shareContact',options),/Reload/);
  const reload=async()=>{scene=await studio({action:'open',projectId:scene.id});};
  await reload();
  assert.deepEqual(scene.objects[0].rig.directions[0].contacts[0].target,scene.objects[1].rig.directions[0].contacts[0].target);
  await act('shareContact',{...options,entryId:shared.entryId,mode:'follow'});
  await reload();
  assert(scene.objects.every(o=>o.rig.directions.length===1));
  await assert.rejects(update({op:'edit',id:'one',patch:{rig:profileRig}}),/both sides/);
  await act('removeContact',{partnerId:'two',entryId:shared.entryId});
  await reload();
  assert(scene.objects.every(o=>!o.rig.directions.length));
  scene=await studio({action:'undo',projectId:scene.id,revision:scene.revision});
  assert(scene.objects.every(o=>o.rig.directions.length===1));
  const moving={op:'add',id:'handle',type:'box',patch:{tracks:{position:[[0,[.51,-.23,1.3]],[4,[.59,-.23,1.3]]]}}};
  await update(moving);
  const anchored=await act('shareContact',{...options,entryId:shared.entryId,mode:'anchor',anchorId:'handle',partnerOffset:[.05,0,0]});
  assert(anchored.worstMeters.every(v=>v<.001),JSON.stringify(anchored));
  await reload();
  for(const [i,o] of scene.objects.slice(0,2).entries()){
    const solved=await act('rig',{objectId:o.id,frame:2});
    assert(Math.abs(solved.transforms[map.leftHand].position[0]-(.55+.05*i))<.001);
  }
  const spring=(opts={})=>dispatch('hub_secondary_motion',{action:'draft',projectId:scene.id,revision:scene.revision,objectId:'one',start:0,end:24,...opts});
  const rigInfo=await spring({action:'inspect'});
  const jointId=name=>rigInfo.bones.find(b=>b.name===name).id;
  const chainArgs={root:jointId('RibbonBase'),tip:jointId('RibbonTip'),wind:[5,0,0],swing:20};
  const sim=await spring(chainArgs);
  const gust=await spring({...chainArgs,gust:3,gustHz:1.5,bodyRadius:.06,thickness:.015});
  assert.notDeepEqual(sim.plan.keys,gust.plan.keys);
  assert.deepEqual(gust,await spring({...chainArgs,gust:3,gustHz:1.5,bodyRadius:.06,thickness:.015}));
  await assert.rejects(spring({...chainArgs,bodyRadius:-1}));
  assert.equal(sim.plan.keys.length,25);
  assert(sim.maxSwing>1&&sim.maxSwing<20.01);
  assert.deepEqual(sim,await spring(chainArgs));
  assert.equal((await spring({...chainArgs,strength:0})).maxSwing<.0001,true);
  assert((await spring({...chainArgs,floor:2})).unresolved>0);
  const sphere=await spring({...chainArgs,colliderId:'handle',radius:3});
  assert(sphere.hits>0&&sphere.unresolved>0);
  const bounded=await spring({...chainArgs,wind:[30,0,0],swing:5});
  assert(bounded.maxSwing>4.9&&bounded.maxSwing<5.001);
  await assert.rejects(spring({...chainArgs,end:600}),/600 frames/);
  await assert.rejects(spring({...chainArgs,tip:map.rightFoot}),/descendant/);
  await assert.rejects(spring({root:map.leftArm,tip:map.leftHand}),/contact/);
  await assert.rejects(spring({...chainArgs,frequency:0}),/frequency/);
  await perf('check',{objectId:'one',plan:sim.plan});
  await perf('direct',{objectId:'one',plan:sim.plan});
  await reload();
  const tipAt=async frame=>(await act('rig',{objectId:'one',frame})).transforms[chainArgs.tip].position;
  const initial=await tipAt(0),moved=await tipAt(4);
  assert(moved[0]>initial[0]+.001);
  {
    const range={start:1,end:12};
    const keys=Array.from({length:12},(_,i)=>({frame:i+1,rotations:{[map.head]:[0,0,i]},weights:{jawOpen:i===5?1:0}}));
    await perf('direct',{objectId:'one',plan:{name:'Reduction fixture',...range,curve:'linear',keys}});
    await reload();
    await assert.rejects(act('diagnose',{start:0,end:600}),/600 frames/);
    const review=await act('diagnose',range);
    assert.equal(review.report.characters.length,2);
    assert(review.report.issues.some(i=>i.frame===6&&i.message.includes('expression')));
    assert(review.report.redundant>=10);
    assert.equal(review.report.characters[0].contactFrames,4);
    const original=structuredClone(scene.objects);
    const sample=()=>Promise.all(keys.map(k=>act('rig',{frame:k.frame})));
    const before=await sample();
    const compact=await act('optimize',range);
    assert(compact.report.savedBytes>0);
    await assert.rejects(act('handoff',range),/Reload/);
    await reload();
    assert.equal((await act('optimize',range)).revision,scene.revision);
    const after=await sample();
    for(const [i,row] of after.entries()){
      assert.deepEqual(row.weights,before[i].weights);
      for(const [id,t] of Object.entries(row.transforms)){
        const prev=before[i].transforms[id];
        for(const field of ['position','orientation'])
          assert(t[field].every((n,j)=>Math.abs(n-prev[field][j])<1e-7));
      }
    }
    const delivery=await act('handoff',range);
    const folder=delivery.folderPath;
    assert.equal(delivery.clips.length,2);
    const manifest=await fs.readJson(path.join(folder,'manifest.json'));
    assert(!manifest.reference&&!JSON.stringify(manifest).includes(path.basename(source)));
    assert(manifest.objects[0].source===manifest.objects[1].source);
    const hashes=await fs.readFile(path.join(folder,'SHA256SUMS.txt'),'utf8');
    for(const line of hashes.trim().split('\n')){
      const [hash,file]=line.split('  ');
      assert.equal(require('crypto').createHash('sha256').update(await fs.readFile(path.join(folder,file))).digest('hex'),hash);
    }
    const clip=path.join(folder,delivery.clips[0].file);
    const gltf=await fs.readJson(clip);
    assert.equal(gltf.accessors[gltf.animations[0].samplers[0].input].min[0],0);
    execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','--python-expr',
      "import bpy,sys; bpy.ops.import_scene.gltf(filepath=sys.argv[-1]); assert any(o.type=='ARMATURE' and o.animation_data for o in bpy.context.scene.objects)",'--',clip],{windowsHide:true});
    const reopened=await require('../electron/services/studioMedia').portable(folder,{mode:'open'},studio);
    assert(!reopened.missing.length);
    const copy=await act('rig',{projectId:reopened.id,frame:4});
    assert.deepEqual(copy.transforms,after[3].transforms);
    // Damage only the disposable delivery, leaving both original actors intact.
    await fs.unlink(reopened.objects[0].source);
    const missingArgs={...range,projectId:reopened.id,revision:reopened.revision};
    assert.equal((await act('diagnose',missingArgs)).report.errors,2);
    await assert.rejects(act('handoff',missingArgs),/Resolve/);
    scene=await studio({action:'undo',projectId:scene.id,revision:scene.revision});
    assert.deepEqual(scene.objects,original);
    // Remove the artificial facial jump before the original profile handoff test.
    scene=await studio({action:'undo',projectId:scene.id,revision:scene.revision});
    console.log('Scene review, reduction, undo, checksums, portable reopen and Blender import verified',compact.report.redundant);
  }
  console.log('Secondary motion verified',sim.maxSwing,'degrees');
  await act('render',{mode:'blend',start:0,end:4});
  while(jobs.busy())await new Promise(r=>setTimeout(r,100));
  const pairJob=jobs.status();
  assert.equal(pairJob.status,'completed',pairJob.message);
  execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec',pairJob.filePath,'--python-exit-code','1','--python-expr',
    "import bpy; s=bpy.context.scene; s.frame_set(2); assert len([o for o in s.objects if o.type=='ARMATURE' and o.animation_data])==2; assert len([k for k in bpy.data.shape_keys if k.key_blocks.get('jawOpen') and abs(k.key_blocks['jawOpen'].value-.32)<.001])==2; rigs=[o for o in s.objects if o.type=='ARMATURE']; s.frame_set(0); before=[o.pose.bones['RibbonTip'].head.copy() for o in rigs]; s.frame_set(4); assert sum((o.pose.bones['RibbonTip'].head-p).length>.001 for o,p in zip(rigs,before))==1"],{windowsHide:true});
  await update({op:'edit',id:'one',patch:{tracks:{position:[[0,[0,0,0]],[3,[.1,0,0]],[24,[.1,0,0]]]},
    rig:{...scene.objects[0].rig,directions:scene.objects[0].rig.directions.filter(d=>d.sharedWith)}}});
  const lag=await spring({...chainArgs,preset:'soft',wind:[0,0,0]});
  const amplitude=k=>Math.hypot(...k.rotations[chainArgs.root]);
  assert(amplitude(lag.plan.keys[3])>1);
  assert(amplitude(lag.plan.keys.at(-1))<.05);
  console.log('Inertial lag and settling verified');
  console.log('Paired Blender handoff verified');
  console.log('Character profiles, shared contact preview, paired update and undo passed');
  }
  console.log('Head row by rendered frame',heights);
  assert(heights.length===5&&heights[4]-heights[0]>8);
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-rig-'));try{await test(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e);process.exitCode=1;});
