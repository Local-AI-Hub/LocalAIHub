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
    await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'transfer-test',version:'1'}});
    client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const dispatch=async(name,args)=>(await rpc('tools/call',{name,arguments:args})).structuredContent.result;
    await roundTrip(dispatch);
  }finally{client.kill();await bridge.stop();}
  async function roundTrip(dispatch){
  const file=path.join(root,'test.blend'),source=path.join(root,'test.glb');
  async function python(code){
    const script=path.join(root,'test.py');
    await fs.writeFile(script,code);
    execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',script,'--',source],{windowsHide:true});
  }
  await python((await fs.readFile('scripts/character-fixture.py','utf8'))+`
rig.name='Fixture'
bone=rig.pose.bones['head']
bone.rotation_mode='XYZ'
for f,v in [(1,0),(11,0.55)]:
    bone.rotation_euler.x=v
    bone.keyframe_insert('rotation_euler',frame=f)
    hips=rig.pose.bones['hips']
    hips.location.x=v
    hips.keyframe_insert('location',frame=f)
bpy.context.scene.render.fps=24
bpy.context.scene.frame_start=1
bpy.context.scene.frame_end=11
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(file)})
`);
  const before=await fs.readFile(file);
  async function poll(job){
    while(jobs.busy())await new Promise(r=>setTimeout(r,100));
    const result=await dispatch('hub_blender',{action:'status',jobId:job.id,detail:'full'});
    assert(['ready','completed'].includes(result.status),result.message);
    return result;
  }
  const {selection}=await poll(await dispatch('hub_blender',{action:'inspect',filePath:file}));
  const rig={selectionId:selection.id,scene:selection.active,armature:'Fixture'};
  let p=await studio({action:'create',name:'Transfer'});
  const action=(action,opts)=>dispatch('hub_studio_action',{action,projectId:p.id,revision:p.revision,...opts});
  const glb=await poll(await action('extractRig',{...rig,start:1,end:11}));
  const doc=(await require('../electron/services/studioMedia').media(source)).model;
  const head=doc.nodes.findIndex(n=>n.name==='head');assert(head>=0);
  doc.nodes[head].name='DifferentJoint';
  doc.nodes.find(n=>n.name==='hips').name='Pelvis';
  doc.nodes[head].rotation=[0,0,Math.SQRT1_2,Math.SQRT1_2];
  const target=path.join(root,'different.gltf');
  await fs.writeJson(target,doc);
  p=await studio({action:'update',projectId:p.id,revision:p.revision,operations:[
    {op:'add',id:'src',type:'skeleton',patch:{source:glb.filePath,clip:0}},
    {op:'add',id:'dst',type:'skeleton',patch:{source:target}}]});
  const args={sourceId:'src',objectId:'dst',clip:0,start:0,end:10,at:5};
  const map=await action('mapMotion',args);
  const h=map.sourceBones.find(b=>b.name==='head').id;
  assert(map.clips.length);
  assert(map.unmatched.includes('head'));
  await assert.rejects(action('transferMotion',{...args,mapping:{[h]:99999}}));
  assert(map.entries.some(e=>e.source==='hips'&&e.target==='Pelvis'));
  await assert.rejects(action('transferMotion',{...args,end:6000}));
  await assert.rejects(action('transferMotion',{...args,clip:9999}));
  const result=await action('transferMotion',{...args,rootScale:0.5,mapping:{[h]:head}});
  assert(result.animated>0);
  await assert.rejects(action('transferMotion',args),/Reload/);
  p=await studio({action:'open',projectId:p.id});
  const keys=p.objects[1].rig.layers[0].keys;
  assert(Math.abs(keys[10].offset[0]-0.275)<0.001);
  assert.equal(keys.length,11);assert.equal(keys[0].frame,5);
  assert(Math.hypot(...keys[10].rotations[head])>20);
  console.log('Imported Blender motion, changed rest axes and manual skeleton mapping',keys[10].rotations[head]);
  const dest={...rig,sourceId:'dst',start:5,end:15,at:12,mapping:{[head]:'head'}};
  assert((await action('mapBlender',dest)).entries.some(e=>e.to==='head'));
  const output=await poll(await action('applyBlender',dest));
  assert(before.equals(await fs.readFile(file)));
  await python(`import bpy
bpy.ops.wm.open_mainfile(filepath=${JSON.stringify(output.filePath)},use_scripts=False)
rig=bpy.data.objects['Fixture']
assert rig.animation_data.nla_tracks[-1].strips[0].extrapolation=='NOTHING'
for f,x in [(1,0),(11,.55),(23,.55)]:
    bpy.context.scene.frame_set(f)
    assert abs(rig.pose.bones['hips'].location.x-x)<.001
    assert abs(rig.pose.bones['head'].rotation_euler.x-x)<.001
bpy.context.scene.frame_set(22)
assert abs(rig.pose.bones['hips'].location.x-0.275)<0.001
assert abs(rig.pose.bones['head'].rotation_euler.to_quaternion().angle-0.55)<0.01, rig.pose.bones['head'].rotation_quaternion[:]
`);
  // A separate disposable scene with an existing lower NLA strip, an
  // active Euler action and a different timebase.
  await python(`import bpy
bpy.ops.wm.open_mainfile(filepath=${JSON.stringify(file)},use_scripts=False)
rig=bpy.data.objects['Fixture']
a=rig.animation_data
active=a.action
a.action=None
for f in [1,80]:
    rig.location.z=.125
    rig.keyframe_insert('location',frame=f)
lower=a.action
a.action=None
a.nla_tracks.new().strips.new('Base',1,lower)
a.action=active
bpy.context.scene.render.fps=48
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(file)})
`);
  const mixed=await fs.readFile(file);
  const selected=await poll(await dispatch('hub_blender',{action:'inspect',filePath:file}));
  const relative=await poll(await action('applyBlender',{...dest,at:40,rootMode:'relative',selectionId:selected.selection.id}));
  assert(mixed.equals(await fs.readFile(file)));
  await python(`import bpy
bpy.ops.wm.open_mainfile(filepath=${JSON.stringify(relative.filePath)},use_scripts=False)
rig=bpy.data.objects['Fixture']
assert len(rig.animation_data.nla_tracks)==3
for f,x in [(1,0),(11,.55),(39,.55),(40,.55),(60,.825),(61,.55),(80,.55)]:
    bpy.context.scene.frame_set(f)
    assert abs(rig.matrix_world.translation.z-.125)<.001
    assert abs(rig.pose.bones['hips'].location.x-x)<.001,(f,rig.pose.bones['hips'].location.x)
`);
  const own=await action('transferMotion',{...args,objectId:'src',at:0});
  const copy=await studio({action:'open',projectId:p.id});
  assert.equal(copy.objects[0].clip,-1);
  assert.equal(copy.objects[0].rig.layers[0].id,own.layerId);
  assert.equal(copy.objects[1].rig.layers.length,1);
  console.log('MCP stdio, scaled hip travel, self-import, new Blender action and unchanged source verified.');
  }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'transfer-'));try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1});
