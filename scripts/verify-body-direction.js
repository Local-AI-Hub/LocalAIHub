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
    await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'body-test',version:'1'}});
    client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const dispatch=async(name,args)=>(await rpc('tools/call',{name,arguments:args})).structuredContent.result;
    await roundTrip(dispatch);
  }finally{client.kill();await bridge.stop();}
  async function roundTrip(dispatch){
  const source=path.join(root,'test.glb');
  async function python(code){
    const script=path.join(root,'test.py');
    await fs.writeFile(script,code);
    execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',script,'--',source],{windowsHide:true});
  }

  await python(await fs.readFile('scripts/character-fixture.py','utf8'));
  let scene=await dispatch('hub_studio_edit',{action:'create',name:'Body tests'});
  const projectId=scene.id;
  const edit=async(action,operations)=>scene=await dispatch('hub_studio_edit',{action,projectId,revision:scene.revision,operations});
  await edit('update',[{op:'add',type:'skeleton',id:'a',patch:{source,clip:-1}},{op:'add',type:'box',id:'cup',patch:{position:[-.45,-.24,1.24]}}]);
  const args=()=>({objectId:'a',projectId,revision:scene.revision,frame:0,end:48});
  const view=(action,params)=>dispatch('hub_performance_view',{action,...args(),...params});
  const body=(motion,options={},params={})=>view('body',{body:{motion,...options},...params});
  const apply=(action,params)=>dispatch('hub_performance_edit',{action,...args(),...params});
  const {reconstruct}=require('../electron/services/bodyCapture');
  const cameras=[{position:[0,-4,1],lookAt:[0,0,1],fov:90},{position:[4,0,1],lookAt:[0,0,1],fov:90}];
  const views=cameras.map((c,j)=>Array.from({length:5},(_,i)=>({image:Array.from({length:33},(_,k)=>{
    const x=i*.1,z=k===11||k===12?.5:0;
    return [j?.5:.5+x/8,.5-z/(j?8-2*x:8),i===2&&k===15?0:1];
  })})));
  const stats={rejected:0,filled:0,missing:[],partial:[]};
  const rows=reconstruct(views,{start:0,cameras,smoothing:0},5,stats);
  assert(Math.abs(rows[4].root.x-.4)<1e-6);
  assert.equal(stats.filled,1);

  const video=path.join(root,'take.mp4');
  execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error','-f','lavfi','-i','color=s=128x128:d=4',video]);
  scene=await dispatch('hub_performance_edit',{projectId,revision:scene.revision,action:'link',filePath:video});
  const tracker=require('../electron/services/motionCapture');
  const detector=tracker.detect;
  tracker.detect=async(r,start,count)=>Array.from({length:count},(_,i)=>{
    const image=Array.from({length:33},(_,j)=>[.5+i*.001,j<20?.25:.5,i===4&&j===15?0:1]);
    const world=image.map(([x,y,v],j)=>[(j%2?1:-1)*.12,0,-y*2-j*.005,v]);
    return {image,world};
  });
  try{
    const mono=await body('capture',{smoothing:0});
    assert(mono.plan.keys.at(-1).offset[0]>.05);assert.equal(mono.diagnostics.filled,1);
    let idx=0;
    tracker.detect=async()=>views[idx++];
    const multi=await body('stereo',{cameras:cameras.map((c,i)=>({...c,filePath:video,inSeconds:i*.2})),smoothing:0,plant:false},{end:4});
    assert.deepEqual(multi.diagnostics.sourceSeconds,[0,.2]);
    assert(Math.abs(multi.plan.keys[4].offset[0]-.4)<1e-4);
  }finally{tracker.detect=detector;}
  for(const motion of ['walk','run','turn','sit','stand','idle','gesture','reach']){
    const r=await body(motion,motion==='reach'?{targetId:'cup'}:{});
    assert.equal(r.plan.keys.length,49);
    const {report}=await view('check',{plan:r.plan});
    console.log(motion,r.diagnostics.maxError,report.peakDegrees,report.warningCount,r.plan.keys.at(-1).offset);
    if(motion==='walk')assert.equal(r.plan.keys.at(-1).offset[1],-1);
    if(motion==='sit')assert(r.plan.keys.at(-1).offset[2]<-.3);
  }
  const mix=await body('walk',{path:[[0,0,0],[0,-.6,0],[.4,-1,0]],hands:[{side:'left',gesture:'fist'}],face:{emotion:'warm',phonemes:[{frame:0,phone:'AA'},{frame:20,phone:'SIL'}]}});
  assert(mix.plan.keys[3].weights.jawOpen>.8);
  assert(Object.keys(mix.plan.keys[3].rotations).length>20);
  const corrected=await body('refine',{plant:false,corrections:[{frame:12,offset:[.01,0,0],radius:3}]},{plan:mix.plan});
  assert(Math.abs(corrected.plan.keys[12].offset[0]-mix.plan.keys[12].offset[0]-.01)<1e-5);
  const fix=await body('refine',{plant:false,corrections:[{frame:5,rotations:{head:[10,0,0]}}]},{plan:walkPlan()});
  const head=(await dispatch('hub_studio_action',{action:'rig',objectId:'a',projectId})).suggested.head;
  assert.equal(fix.plan.keys[4].rotations[head][0],0);assert.equal(fix.plan.keys[5].rotations[head][0],10);
  function walkPlan(){return {start:0,end:48,keys:[0,4,5,6,48].map(frame=>({frame,rotations:{spine:[frame===5?60:0,0,0]}}))};}
  assert.equal((await body('refine',{plant:false,spikeDegrees:40},{plan:walkPlan()})).diagnostics.repaired,1);
  await assert.rejects(body('walk',{steps:-2}));
  const soft=await body('turn',{blendIn:6,blendOut:8});
  assert((await view('check',{plan:soft.plan})).report.peakDegrees<45);
  const pin=await body('idle',{pins:[{end:'rightHand',start:4,until:12,target:[-.4,-.2,1.2],pole:[0,1,0]}]});
  assert(pin.diagnostics.maxError<.002);
  const review=(await view('check',{plan:pin.plan})).report;
  assert(review.peakDegrees>70&&Math.abs(review.peakDegrees-pin.diagnostics.peakDegrees)<.001);
  assert.equal(review.peakFrame,pin.diagnostics.peakFrame);
  for(const plant of [undefined,true]){
    const idle=await body('idle',{plant});
    scene.revision=(await apply('direct',{plan:idle.plan})).revision;
    const sample=await dispatch('hub_studio_read',{projectId,objectId:'a',frames:[0,12,24,36,48],joints:true});
    const roles=(await dispatch('hub_studio_action',{action:'rig',projectId,objectId:'a'})).suggested;
    for(const id of [roles.leftFoot,roles.rightFoot]){
      const anchor=sample.samples[0].joints[id].position;
      for(const row of sample.samples)assert(Math.hypot(...row.joints[id].position.map((v,j)=>v-anchor[j]))<.001);
    }
    await edit('undo');
  }
  const forearm=(await dispatch('hub_studio_action',{action:'rig',objectId:'a',projectId})).suggested.rightForearm;
  assert.deepEqual(pin.plan.keys[3].rotations[forearm],[0,0,0]);
  assert(Math.hypot(...pin.plan.keys[7].rotations[forearm])>10);
  assert.deepEqual(pin.plan.keys[13].rotations[forearm],[0,0,0]);
  const far=await body('reach',{target:[4,0,1]});
  assert(far.diagnostics.misses&&far.diagnostics.warnings.length);
  const carry=await body('carry',{targetId:'cup',path:[[0,0,0],[.05,0,.1]]});
  assert(carry.diagnostics.maxError<.002);
  const result=await apply('place',{plan:carry.plan,prop:carry.prop});
  scene.revision=result.revision;
  const cup=await dispatch('hub_studio_read',{projectId,objectId:'cup',frames:[0,48]});
  assert.equal(cup.samples[1].worldPosition[2],1.34);
  await edit('undo');
  assert(!scene.objects[1].layers?.length&&!scene.objects[0].rig?.directions?.length);
  const walk=await body('walk',{steps:4,hands:[{side:'left',gesture:'fist'}],face:{emotion:'warm'}});
  const saved=await apply('direct',{plan:walk.plan});
  scene.revision=saved.revision;
  const samples=await dispatch('hub_studio_read',{projectId,objectId:'a',frames:[0,3,6,9,12],joints:true});
  const map=(await dispatch('hub_studio_action',{action:'rig',objectId:'a',projectId})).suggested;
  for(const sample of samples.samples){
    const p=sample.joints[map.rightFoot].position;
    assert(Math.abs(p[1])<.001,JSON.stringify(p));
  }
  await dispatch('hub_studio_action',{action:'render',projectId,revision:scene.revision,mode:'blend',start:0,end:48});
  while(jobs.busy())await new Promise(r=>setTimeout(r,100));
  const output=jobs.status();assert.equal(output.status,'completed',output.message);
  await python('import bpy\nbpy.ops.wm.open_mainfile(filepath='+JSON.stringify(output.filePath)+',use_scripts=False)\n'+
    'rig=next(o for o in bpy.context.scene.objects if o.type=="ARMATURE")\n'+
    'def pos(f,name):\n bpy.context.scene.frame_set(f)\n return (rig.matrix_world@rig.pose.bones[name].head).copy()\n'+
    'assert abs(pos(48,"hips").y-pos(0,"hips").y+1)<.001\nassert (pos(0,"rightFoot")-pos(12,"rightFoot")).length<.001');
  console.log('Body MCP, synthetic camera calibration, correction, carry, unified plan and Blender passed');
  }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'body-'));try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
