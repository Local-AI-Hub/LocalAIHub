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
  const {inspect:inspectCollision}=require('../electron/services/studioCollision');
  const actor={id:'dummy',visible:true,clip:-1,rig:{map:{hips:0,spine:1}}};
  const cylinder={type:'cylinder',visible:true,id:'pillar',position:[0,0,0],scale:[1,1,1],rotation:[0,0,0],tracks:{}};
  const scan=x=>inspectCollision({objects:[actor,cylinder]},{radius:.04},{
    pose:async()=>({transforms:[{position:[x,x,-.1]},{position:[x,x,.1]}]})
  });
  assert.equal((await scan(.46)).total,0);
  assert.equal((await scan(.33)).penetrations,1);
  const source=path.join(root,'test.glb');
  async function python(code){
    const script=path.join(root,'test.py');
    await fs.writeFile(script,code);
    execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',script,'--',source],{windowsHide:true});
  }

  await python(await fs.readFile('scripts/character-fixture.py','utf8'));
  let scene=await dispatch('hub_studio_edit',{detail:'full',action:'create',name:'Body tests'});
  const projectId=scene.id;
  const edit=async(action,operations)=>scene=await dispatch('hub_studio_edit',{detail:'full',action,projectId,revision:scene.revision,operations});
  const add=(id,type,position,scale,more={})=>({op:'add',id,type,patch:{position,scale,...more}});
  const one=[1,1,1],origin=[0,0,0];
  await edit('update',[add('a','skeleton',origin,one,{source}),add('ball','sphere',[0,0,2],[.4,.4,.4]),add('door','box',[1,0,1],[2,.08,2]),add('cup','box',[0,1,1],[.12,.12,.12]),add('seat','box',[0,.25,.4],[.5,.5,.16]),add('sheet','plane',[0,0,1.6],[.3,.3,1]),add('block','box',[.5,0,2],[.3,.3,.3])]);
  const rig=(await dispatch('hub_studio_action',{action:'rig',projectId,objectId:'a',frame:0}));
  const change=(id,patch)=>({op:'edit',id,patch});
  await edit('update',[change('a',{rig:{skin:0,map:rig.suggested}}),add('b','skeleton',[.02,0,0],one,{source,rig:{skin:0,map:rig.suggested}})]);
  const call=async(task,id,p={})=>{
   const r=await dispatch('hub_studio_action',{action:'production',projectId,revision:scene.revision,production:{task,id,start:0,end:12,...p}});
   if(r.revision)scene=await dispatch('hub_studio_read',{projectId});
   return r;
  };
  const sample=async(objectId,f,joints=false)=>(await dispatch('hub_studio_read',{projectId,objectId,frames:[f],joints})).samples[0];
  await call('hinge','door',{angle:90});
  const door=await sample('door',14);
  assert(Math.abs(door.position[0])<.001&&Math.abs(door.position[1]-1)<.001);
  await call('attach','cup',{target:'a',bone:'rightHand'});
  const hand=(await sample('a',5,true)).joints[rig.suggested.rightHand];
  assert(Math.abs((await sample('cup',5)).position[0]-hand.position[0])<.001);
  await edit('update',[change('a',{position:[.3,0,0]})]);
  assert(Math.abs((await sample('cup',5)).position[0]-hand.position[0]-.3)<.001);
  await call('transfer','cup',{target:'b',bone:'leftHand',start:7});
  assert.deepEqual((await sample('cup',6)).position,(await sample('cup',7)).position);
  await assert.rejects(call('attach','seat',{target:'seat'}));
  await call('sit','a',{target:'seat',ease:6});
  const hip=(await sample('a',10,true)).joints[rig.suggested.hips].position;
  assert(Math.abs(hip[2]-.58)<.002);
  await call('reach','b',{target:'door',offset:[-.35,0,.2]});
  const hits=await call('collisions','a',{radius:.1});
  assert(hits.events.some(h=>h.kind==='characters'));
  assert(hits.events.some(h=>h.kind==='surface'));
  console.log('Hinge, live joint attachment, transfer, sit, reach, collision checks passed');
  await call('rigid','ball',{end:48,colliders:[],floor:0});
  const z=(await sample('ball',48)).position[2];console.log('Rest height',z);assert(Math.abs(z-.2)<.03);
  await call('rigid','ball',{ids:['ball','block'],colliders:[],end:16,floor:0,joint:{type:'HINGE',pivot:[.25,0,2],axis:'y'}});
  const cloth=await call('cloth','sheet',{end:18,colliders:['seat'],grid:8,pin:'edge'});
  const m=await fs.readJson(cloth.source);
  assert.equal(m.meshes[0].primitives[0].targets.length,18);
  const move=m.accessors[m.meshes[0].primitives[0].targets.at(-1).POSITION];
  assert(move.min[1]<-.05);
  console.log('Bullet and cloth passed',move.min);
  await call('rigid','cup',{start:13,end:48,colliders:[],floor:0});
  assert(Math.abs((await sample('cup',48)).position[2]-.06)<.04);
  await call('landscape','',{position:[0,10,0],resolution:12});
  const doorRig=(await call('door','')).added;
  await call('hinge',doorRig[0],{offset:[0,0,0],angle:90});
  const handle=await sample(doorRig.at(-1),12);
  assert(handle.worldPosition[1]>.7);
  const chair=(await call('chair','',{position:[4,0,0]})).added;
  await edit('update',[add('testProp','box',[4,0,2],[.1,.1,.1])]);
  await call('place','testProp',{target:chair[1]});
  assert(Math.abs((await sample('testProp',0)).position[2]-.51)<.001);
  await call('reach','a',{target:'testProp',limb:'leftHand',offset:[0,0,0],start:2,end:7});
  await call('attach','testProp',{target:'a',bone:'leftHand',start:7,end:10});
  assert(scene.objects.find(o=>o.id==='a').rig.directions.some(d=>d.name==='Approach before grip'));
  await call('unlink','testProp');
  assert(!scene.objects.find(o=>o.id==='testProp').constraintFrames);
  await assert.rejects(call('cloth','sheet',{grid:300}));
  await assert.rejects(call('rigid','ball',{mass:-1}));
  await call('sit','b',{target:chair[1],ease:6});
  await edit('update',[
    add('swing','box',[1,0,1],[2,.1,2]),add('held','sphere',origin,[.1,.1,.1]),
    add('receiver','box',[3,0,1],one,{tracks:{position:[[10,[3,0,1]],[15,[4,0,1]]]}})
  ]);
  await call('hinge','swing',{angle:90,end:10});
  await call('hinge','swing',{angle:-90,start:15,end:20});
  for(const f of [10,14,15])assert.deepEqual((await sample('swing',f)).position,[0,1,1]);
  assert.deepEqual((await sample('swing',20)).position,[1,0,1]);
  await call('attach','held',{target:'seat',end:5,hold:true});
  await call('transfer','held',{target:'receiver',start:10,end:15,keep:true});
  for(const f of [5,9,10])assert.deepEqual((await sample('held',f)).position,[0,.25,.4]);
  assert.deepEqual((await sample('held',15)).position,[1,.25,.4]);
  await assert.rejects(call('array','held',{ids:['held'],count:2}),/attachment or hinge/);
  await edit('undo');
  await edit('redo');
  assert.deepEqual((await sample('held',10)).position,[0,.25,.4]);
  // A legacy file should play correctly on open before any new edit.
  const file=path.join(root,'studio-3d',scene.id+'.json'),record=await fs.readJson(file);
  delete record.scene.interactionVersion;
  record.scene.objects.find(o=>o.id==='held').constraintFrames=[];
  await fs.writeJson(file,record);
  assert.deepEqual((await sample('held',10)).position,[0,.25,.4]);
  assert.equal((await fs.readJson(file)).scene.interactionVersion,undefined);
  const startJob=await dispatch('hub_studio_action',{projectId,revision:scene.revision,action:'render',mode:'blend',start:0,end:20});
  let job;
  do{await new Promise(r=>setTimeout(r,250));job=await dispatch('hub_studio_action',{action:'status',jobId:startJob.id});}while(['running','publishing'].includes(job.status));
  assert.equal(job.status,'completed',job.message);
  const inspect=`import bpy
s=bpy.context.scene
door=next(o for o in s.objects if o.get('studio_id')=='door')
cloth=next(o for o in s.objects if o.name=='Cloth' and o.type=='MESH')
def low(f):
 s.frame_set(f)
 ev=cloth.evaluated_get(bpy.context.evaluated_depsgraph_get())
 return min((ev.matrix_world@v.co).z for v in ev.data.vertices)
a=low(0)
b=low(18)
print('Result',a,b,door.location[:])
assert a-b>.2 and abs(door.location.y-1)<.001
from mathutils import Vector
for id,f,expected in [('held',10,(0,.25,.4)),('held',15,(1,.25,.4)),('swing',15,(0,1,1)),('swing',20,(1,0,1))]:
 s.frame_set(f)
 node=next(o for o in s.objects if o.get('studio_id')==id)
 assert (node.matrix_world.translation-Vector(expected)).length<.0001`;
  execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode',job.filePath,'--python-exit-code','1','--python-expr',inspect],{windowsHide:true});
  console.log('Physics Blender round trip passed');
  }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'physics-'));try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
