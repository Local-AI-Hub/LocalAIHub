const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createStudio}=require('../electron/services/studioService');
const {createOperations}=require('../electron/agent/operations.cjs');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {poseAt}=require('../electron/shared/character.cjs');
async function test(root){
  require('../electron/services/configService').getAppPaths=()=>({projectsRoot:root,configRoot:root,toolsRoot:root,runtimesRoot:root});
  const studio=createStudio(root);
  const {dispatch}=createOperations({studio});
  const call=(name,args)=>{validateArguments(name,args);return dispatch(name,args);};
  const edit=args=>call('hub_studio_edit',{detail:'full',...args});
  let p=await edit({action:'create',name:'Animation desk'});
  const projectId=p.id;
  const update=async(...operations)=>p=await edit({projectId,revision:p.revision,action:'update',operations});
  const read=(objectId,frames,joints=false)=>call('hub_studio_read',{projectId,objectId,frames,joints});
  const motion=(id,patch)=>({op:'animate',id,patch:{channel:'position',...patch}});
  const layer={id:'add',name:'Add',start:0,end:20,fadeIn:4,fadeOut:4,mode:'add',weight:.5,enabled:true};
  const tracks={position:[[0,[0,0,0]],[20,[20,0,0]]]};
  await update({op:'add',id:'g',type:'group',patch:{position:[2,0,0]}},
    {op:'add',id:'a',type:'box',patch:{parent:'g',tracks,layers:[{...layer,tracks:{position:[[0,[4,0,0]]],scale:[[0,[3,1,1]]]}}]}},
    {op:'add',id:'b',type:'sphere',patch:{tracks}});
  const samples=(await read('a',[0,2,10,18,20])).samples;
  assert.deepEqual(samples.map(s=>s.worldPosition[0]),[2,5,14,21,22]);
  assert.equal(samples[2].scale[0],2);
  await update(motion('a',{frames:[0],action:'curve',curve:[0,0]}),motion('b',{frames:[0,20],action:'move',delta:2}));
  assert.equal((await read('a',[10])).samples[0].position[0],4.5);
  const prior=p;
  await assert.rejects(update(motion('b',{frames:[2],action:'delete'}),motion('a',{frames:[0],action:'copy',delta:20})),/same frame/);
  assert.deepEqual(await studio({action:'open',projectId}),prior);
  await update(motion('a',{frames:[20],action:'retime',factor:2}),motion('a',{frames:[0],layerId:'add',action:'copy',delta:10}));
  assert.equal(p.objects[1].tracks.position[1][0],40);
  assert.equal(p.objects[1].layers[0].tracks.position.length,2);
  p=await edit({action:'undo',projectId,revision:p.revision});
  assert.deepEqual(p.objects,prior.objects);
  p=await edit({action:'redo',projectId,revision:p.revision});
  await update(motion('a',{frames:[10],layerId:'add',action:'delete'}));
  await assert.rejects(update(motion('a',{frames:[0],action:'curve',curve:[-1,2]})));
  assert.throws(()=>read('a',[-1]));
  const app=await require('../electron/services/blenderService').discover({configRoot:root,toolsRoot:root});
  assert(app,'Blender required for the synthetic rig test.');
  const anim=require('../electron/shared/animation.cjs');
  const checks=[];
  for(const shape of [...anim.modes,[.1,.85]]){
    const obj={...p.objects[1],tracks:{position:[[0,[0,0,0],shape],[20,[10,5,1]]]},
      layers:[...p.objects[1].layers,{...layer,id:'blend',mode:'replace',tracks:{position:[[0,[3,1,0]]]}}]};
    for(const f of [0,1,5,10,17,20]){
      const value=anim.evaluate(obj,f);
      for(const channel of ['position','scale']){
        const raw=anim.unblend(obj,f,channel,value[channel]);
        assert(raw.every((n,i)=>Math.abs(n-anim.evaluate({...obj,layers:[]},f)[channel][i])<1e-7));
        checks.push([obj,f,channel,value[channel]]);
      }
    }
  }
  const helper=await fs.readFile(path.resolve('electron/helpers/studio_scene.py'),'utf8');
  const probe=path.join(root,'compare.py');
  await fs.writeFile(probe,'from mathutils import Vector\nimport json\nobjects={}\n'+helper.slice(helper.indexOf('def track_value'),helper.indexOf('def evaluate(f)'))+
    '\nfor obj,f,k,v in json.loads(r"""'+JSON.stringify(checks)+'"""):\n    assert (Vector(sample(obj,k,f))-Vector(v)).length<1e-5\n');
  execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-P',probe],{windowsHide:true});
  console.log('Blender curve and layer comparisons passed:',checks.length);
  const source=path.join(root,'actor.glb');
  execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-P',path.resolve('scripts/character-fixture.py'),'--',source],{windowsHide:true});
  await update({op:'add',id:'actor',type:'skeleton',patch:{source}});
  const inspect=frame=>call('hub_studio_action',{action:'rig',projectId,revision:p.revision,objectId:'actor',frame});
  const info=await inspect(0),map=info.suggested;
  const key=(frame,x)=>({frame,offset:[0,0,0],rotations:{[map.head]:[x,0,0]}});
  const rig={skin:0,map,keys:[key(0,10)],layers:[{...layer,keys:[key(0,0),key(20,40)]},
    {...layer,id:'override',mode:'replace',keys:[key(0,60)]}],
    contacts:[{end:'leftFoot',start:0,until:20,target:info.transforms[map.leftFoot].position,pole:[0,-1,0]}]};
  assert.equal(poseAt(rig,10,'linear').rotations[map.head][0],40);
  await update({op:'edit',id:'actor',patch:{rig}});
  await update(motion('actor',{channel:'pose',layerId:'add',action:'curve',curve:'easeIn',frames:[0]}));
  const result=await inspect(10);
  assert(Math.abs(result.solvedPose.rotations[map.head][0]-37.5)<.001);
  const ghosts=await read('actor',[8,10,12],true);
  assert.deepEqual(ghosts.samples[1].joints,result.transforms);
  assert.notDeepEqual(ghosts.samples[0].joints[map.head],ghosts.samples[2].joints[map.head]);
  await assert.rejects(read('actor',[0,1,2,3,4,5],true));
  // Exercise viewport controls without a browser, WebGL context or user files.
  function component(name){
    const filename=path.resolve('src/components',name);
    const code=require('esbuild').transformSync(fs.readFileSync(filename,'utf8'),{loader:'jsx',format:'cjs'}).code;
    const mod=new (require('module'))(filename);
    mod.filename=filename;mod.paths=module.paths;mod._compile(code,filename);return mod.exports;
  }
  const React=require('react');
  const html=require('react-dom/server').renderToStaticMarkup(React.createElement(component('AnimationDesk.jsx').default,
    {project:p,id:'actor',frame:10,end:20,info}));
  assert(html.includes('Dope sheet')&&html.includes('Add / pose'));
  const panel=require('react-dom/server').renderToStaticMarkup(React.createElement(component('MotionTransfer.jsx').default,
    {project:p,id:'actor',frame:10,end:20,clips:{actor:['Example clip']}}));
  assert(panel.includes('Check joint mapping')&&panel.includes('Example clip')&&panel.includes('Inspect .blend file'));
  const T=require('three'),scene=new T.Scene(),camera=new T.PerspectiveCamera();
  const manip={detach(){this.object=null;},attach(h){this.object=h;},setMode(m){this.mode=m;},setSpace(){}};
  let saved;
  const guides=component('studioGuides.js').createGuides(scene,manip,camera,{current:{edit:(id,patch)=>saved=patch}});
  const actor=p.objects[3],doc=(await require('../electron/services/studioMedia').media(source)).model;
  const solver=require('../electron/shared/character.cjs').create(T,doc);
  guides.reset(p,'actor',10,{id:'actor',tool:'joint:'+map.head,onion:2,path:true},20,true);
  guides.attach(actor,solver,result);
  assert.equal(scene.children[1].children.length,3);
  assert.equal(manip.mode,'rotate');
  manip.object.rotateX(Math.PI/12);guides.commit();
  assert(Math.abs(saved.rig.keys[1].rotations[map.head][0]-25)<.001);
  guides.reset(p,'actor',10,{id:'actor',tool:'ik:leftFoot'},20,true);
  guides.attach(actor,solver,result);
  assert.equal(manip.mode,'translate');
  manip.object.position.x+=.02;guides.commit();
  assert.equal(saved.rig.contacts.length,1);
  assert.equal(saved.rig.contacts[0].target[0],rig.contacts[0].target[0]+.02);
  solver.checkRig(saved.rig);
  const {folderPath}=await require('../electron/services/studioMedia').portable(root,{projectId,revision:p.revision},studio);
  const copy=await call('hub_studio_action',{action:'openPortable',folderPath});
  assert.deepEqual(copy.objects[3].rig.layers,p.objects[3].rig.layers);
  assert.deepEqual(copy.objects[1].layers,p.objects[1].layers);
  const descriptorPath=path.join(root,'agent-connection.json');
  const bridge=require('../electron/agent/bridge.cjs').createBridge({dispatch,descriptorPath});
  await bridge.start();
  const client=require('node:child_process').spawn(process.execPath,[require.resolve('../electron/agent/server.cjs')],{
    windowsHide:true,env:{...process.env,LOCALAIHUB_AGENT_CONNECTION:descriptorPath}
  });
  try{
    const lines=require('node:readline').createInterface({input:client.stdout})[Symbol.asyncIterator]();
    const send=message=>client.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
    const receive=async()=>JSON.parse((await lines.next()).value).result;
    send({id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'animation-test',version:'1'}}});
    assert((await receive()).capabilities.tools);
    send({method:'notifications/initialized'});
    send({id:2,method:'tools/call',params:{name:'hub_studio_edit',arguments:{detail:'full',action:'update',projectId,revision:p.revision,
      operations:[motion('a',{frames:[40],action:'move',delta:2})]}}});
    assert.equal((await receive()).structuredContent.result.objects[1].tracks.position[1][0],42);
    send({id:3,method:'tools/call',params:{name:'hub_studio_read',arguments:{projectId,objectId:'actor',frames:[8,10,12],joints:true}}});
    assert.deepEqual((await receive()).structuredContent.result.samples[1].joints,JSON.parse(JSON.stringify(result.transforms)));
    console.log('MCP stdio server, bridge, timeline edit and skeleton read passed.');
  }finally{client.kill();await bridge.stop();}
  console.log('MCP timing, curves, layered transforms, atomic history, pose layers, IK, skeleton samples and portable handoff passed.');
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'anim-test-'));try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
