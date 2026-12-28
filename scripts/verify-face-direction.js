const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
async function test(root){
  const paths={configRoot:root,projectsRoot:root,toolsRoot:root,runtimesRoot:root,tempRoot:root};
  require('../electron/services/configService').getAppPaths=()=>paths;
  const app=await require('../electron/services/blenderService').discover(paths);
  assert(app);
  const jobs=require('../electron/services/blenderRender').create({paths:()=>paths,worker:path.resolve('electron/helpers/blender_scene.py')});
  const actions=require('../electron/services/studioActions');
  actions.setJobs(jobs);
  const {studio}=require('../electron/services/studioService');
  const {dispatch:handle}=require('../electron/agent/operations.cjs').createOperations({studio,blender:actions.blender});
  const descriptorPath=path.join(root,'agent-connection.json');
  const bridge=require('../electron/agent/bridge.cjs').createBridge({dispatch:handle,descriptorPath,sanitizeError:e=>e.message});
  await bridge.start();
  const client=require('node:child_process').spawn(process.execPath,[require.resolve('../electron/agent/server.cjs')],{
    windowsHide:true,env:{...process.env,LOCALAIHUB_AGENT_CONNECTION:descriptorPath}
  });
  try{
    const lines=require('node:readline').createInterface({input:client.stdout})[Symbol.asyncIterator]();
    let id=0;
    async function rpc(method,params){
      client.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
      const reply=JSON.parse((await lines.next()).value);
      assert.equal(reply.id,id);
      if(reply.error)throw Error(reply.error.message);
      if(reply.result.isError)throw Error(reply.result.content[0].text);
      return reply.result;
    }
    await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'face-test',version:'1'}});
    client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const dispatch=async(name,args)=>(await rpc('tools/call',{name,arguments:name==='hub_studio_edit'?{...args,detail:'full'}:args})).structuredContent.result;
    await roundTrip(dispatch);
  }finally{client.kill();await bridge.stop();}
  async function roundTrip(dispatch){
  const file=path.join(root,'test.blend'),source=path.join(root,'test.glb');
  async function python(code){
    const script=path.join(root,'test.py');
    await fs.writeFile(script,code);
    execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',script,'--',source],{windowsHide:true});
  }

  await python(await fs.readFile('scripts/character-fixture.py','utf8'));
  let scene=await dispatch('hub_studio_edit',{action:'create',name:'Face tests'});
  const projectId=scene.id;
  const edit=async(action,operations)=>scene=await dispatch('hub_studio_edit',{action,projectId,revision:scene.revision,operations});
  await edit('update',['a','b'].map((id,i)=>({op:'add',id,type:'skeleton',patch:{source,clip:-1,position:[i,-2*i,0]}})));
  const face=(action,extra={})=>dispatch('hub_facial_animation',{action,projectId,revision:scene.revision,objectId:'a',frame:0,end:29,...extra});
  const info=await face('controls');
  const head=info.bones.find(b=>b.name==='head').id;
  assert.equal(info.suggestions.headYaw.bone,head);
  const controls=require('../electron/shared/faceControls.cjs').controls({
    expressions:['crease'],bones:[{id:0,name:'Jaw'},{id:1,name:'TeethLower',parent:0},{id:2,name:'tongueTip'},{id:3,name:'Brow.L'}]
  },{wrinkleBrow:{morph:'crease',threshold:.25,gain:1.5}});
  const detailed=controls.key(3,{jawOpen:.5,browInnerUp:.75,tongueUp:1});
  assert.equal(detailed.rotations[0][0],11);
  assert.equal(detailed.rotations[1],undefined);
  assert.equal(detailed.rotations[2][0],-18);
  assert(detailed.rotations[3][0]<0);
  assert.equal(detailed.weights.crease,.625);
  const expressionMap={tongueUp:{bone:head,degrees:[2,0,0]},browInnerUp:['mouthSmileLeft','mouthSmileRight']};
  await assert.rejects(face('bind',{expressionMap:{jawOpen:{bone:99999,degrees:[1,0,0]}}}));
  const bound=await face('bind',{expressionMap});
  scene.revision=bound.revision;
  assert.deepEqual((await face('controls')).saved,expressionMap);
  const phonemes=[{phone:'P',frame:1},{phone:'AH0',frame:4},{phone:'L',frame:7},{phone:'SIL',frame:11}];
  const {plan}=await face('speech',{phonemes,lead:1});
  const smooth=(await face('speech',{phonemes,smoothing:.6})).plan.keys;
  const hard=(await face('speech',{phonemes,smoothing:0})).plan.keys;
  assert(smooth[6].weights.jawOpen<hard[6].weights.jawOpen);
  for(const i of [1,2,3,4,7,11,12])assert.deepEqual(smooth[i],hard[i]);
  assert.equal(plan.keys[0].weights.viseme_PP,1);
  assert.equal(plan.keys[3].weights.jawOpen,.92);
  assert.equal(plan.keys[6].rotations[head][0],2);
  assert.equal(plan.keys[10].weights.jawOpen,0);
  await assert.rejects(face('speech',{phonemes:[{phone:'bad',frame:1}]}),/ARPAbet/);
  const words=[{word:'thank',start:0,end:.5}];
  assert.equal((await face('speech',{words})).cues[0].shape,'TH');
  assert.equal((await face('perform',{targetId:'b'})).plan.keys[10].rotations[head][0],0);
  assert.equal((await face('gaze',{targetId:'b'})).plan.keys[10].weights.eyeLookDownLeft,0);
  const directed=await face('perform',{phonemes,x:.5,emotion:'concerned'});
  assert(directed.plan.keys[10].rotations[head][2]>0);
  assert(directed.plan.keys.some(k=>k.weights.eyeBlinkLeft>.8));
  assert(directed.plan.keys[8].weights.mouthSmileLeft>.7);
  const video=path.join(root,'take.mp4');
  execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error','-f','lavfi','-i','color=s=128x128:d=2','-f','lavfi','-i','sine=duration=2','-shortest',video]);
  scene=await dispatch('hub_performance_edit',{action:'link',projectId,revision:scene.revision,filePath:video});
  const tracker=require('../electron/services/motionCapture'),detect=tracker.detect;
  tracker.detect=async()=>Array.from({length:30},(_,i)=>i===9?{}:{jawOpen:.9,eyeBlinkLeft:1,headYaw:i*.01});
  try{
    assert.deepEqual((await face('combine',{phonemes,captureMix:0})).plan.keys,(await face('perform',{phonemes})).plan.keys);
    const combined=await face('combine',{phonemes,captureMix:1});
    assert.deepEqual(combined.missing,[9]);
    assert.equal(combined.plan.keys[2].weights.jawOpen,0);
    assert.equal(combined.plan.keys[5].weights.jawOpen,.9);
    assert.equal(combined.plan.keys[6].weights.eyeBlinkLeft,1);
    assert((await face('combine')).cues.length);
    await assert.rejects(face('calibrate',{calibration:{jawOpen:{neutral:.8,peak:.1}}}));
    tracker.detect=async()=>Array.from({length:30},(_,i)=>({jawOpen:i<3?.2:i===5?.5:.8}));
    const learned=await face('calibrate',{neutralFrames:3});
    scene.revision=learned.revision;
    assert.deepEqual(learned.calibration,{jawOpen:{neutral:.2,peak:.8}});
    const calibrated=await face('combine',{phonemes,captureMix:1,smoothing:0});
    assert.equal(calibrated.plan.keys[5].weights.jawOpen,.5);
    assert.equal(calibrated.plan.keys[2].weights.jawOpen,0);
    scene.revision=(await face('calibrate',{calibration:{}})).revision;
  }finally{tracker.detect=detect;}
  const lines=[{speaker:'a',listener:'b',frame:0,end:14,phonemes,emotion:'warm'},
    {speaker:'b',listener:'a',frame:15,end:29,words,response:'concerned'}];
  assert.equal((await face('previewDialogue',{lines})).summary.length,4);
  await assert.rejects(face('dialogue',{lines:[lines[0],lines[0]]}),/overlapping/);
  const done=await face('dialogue',{lines});
  await assert.rejects(face('dialogue',{lines}),/Reload/);
  scene=await dispatch('hub_studio_read',{projectId});
  assert.equal(scene.revision,done.revision);
  assert(scene.objects.every(o=>o.rig.directions.length===2));
  await dispatch('hub_studio_action',{action:'render',projectId,revision:scene.revision,mode:'blend',start:0,end:29});
  while(jobs.busy())await new Promise(r=>setTimeout(r,100));
  const result=jobs.status();
  assert.equal(result.status,'completed',result.message);
  await python('import bpy\nbpy.ops.wm.open_mainfile(filepath='+JSON.stringify(result.filePath)+',use_scripts=False)\n'+
    'shapes=[s for s in bpy.data.shape_keys if s.key_blocks.get("jawOpen")]\nassert len(shapes)>=2\n'+
    'bpy.context.scene.frame_set(5)\nassert max(s.key_blocks["jawOpen"].value for s in shapes)>.8\n'+
    'bpy.context.scene.frame_set(2)\nassert max(s.key_blocks["jawOpen"].value for s in shapes)<.01');
  await edit('undo');
  assert(scene.objects.every(o=>!o.rig?.directions?.length));
  console.log('MCP bindings, timed speech, simulated tracker fusion, dialogue, undo and headless Blender playback passed.');
  }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'face-'));try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1});
