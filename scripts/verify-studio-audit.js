// Companion to the two-material preset regression in verify-studio-stage.
const fs=require('fs-extra'),path=require('path'),os=require('os'), {randomUUID}=require('crypto'),assert=require('node:assert/strict');
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-audit-'));
 try{
 const paths={projectsRoot:root,tempRoot:root,runtimesRoot:root};
 const studio=require('../electron/services/studioService').createStudio(root), {production}=require('../electron/services/studioPipeline');
 let s=await studio({action:'create',name:'QA'});
 const open=async()=>s=await studio({action:'open',projectId:s.id});
 const update=async operations=>s=await studio({action:'update',projectId:s.id,revision:s.revision,operations});
 const add=(id,type,patch={})=>({op:'add',id,type,patch});
 const call=async(task,p={})=>{
  const r=await production({projectId:s.id,revision:s.revision,production:{task,...p}},{studio,paths});
  if(r.revision&&!r.key)await open();
  return r;
 };
 await update([add('container','group',{visible:false}),add('wall','box',{parent:'container',position:[0,0,1]}),add('prop','box',{position:[0,0,1],scale:[.1,.1,.1]}),add('origin','box',{position:[2,1,3]})]);
 const actor={id:'actor',visible:true,clip:-1,rig:{map:{hips:0,spine:1}}};
 const scan=async()=>require('../electron/services/studioCollision').inspect({objects:[...s.objects,actor]},{},{pose:async()=>({transforms:[{position:[0,0,.9]},{position:[0,0,1.1]}]})});
 assert(!(await scan()).events.some(e=>e.b==='wall'));
 await update([{op:'edit',id:'container',patch:{visible:true}}]);
 assert((await scan()).events.some(e=>e.b==='wall'));
 await call('attach',{id:'prop',target:'origin',start:0,end:8,hold:false});
 await call('transfer',{id:'prop',target:'wall',start:4,end:8});
 const links=s.objects.find(o=>o.id==='prop').links;
 assert.equal(links[0].end,3);
 await call('unlink',{id:'prop',linkId:links[1].id});
 assert.equal(s.objects.find(o=>o.id==='prop').links[0].end,8);
 await update([add('base','box',{position:[3,0,1],scale:[2,2,.2]}),add('animated','sphere',{scale:[.1,.1,.1],layers:[{id:'drift',name:'drift',mode:'add',weight:1,curve:'linear',start:0,end:8,fadeIn:0,fadeOut:0,enabled:true,tracks:{position:[[0,[5,0,0]]]}}]})]);
 await assert.rejects(call('place',{id:'animated',target:'base'}),/position layers/);
 const state=(await call('save',{name:'Before'})).key;
 await update([{op:'scene',patch:{reference:{filePath:path.join(root,'reference.mp4'),start:0,duration:5,inSeconds:0,mirror:false,notes:[]}}}]);
 assert((await call('continuity',{key:state})).sceneChanges.includes('reference'));
 const dir=path.join(root,'studio-production',s.id);
 for(let i=0;i<100;i++){
  const key=randomUUID();
  await fs.writeJson(path.join(dir,key+'.json'),{key,projectId:s.id,created:Date.now()+i+100,status:'saved',name:'test'});
 }
 await fs.writeFile(path.join(dir,randomUUID()+'.json'),'{');
 const page=await call('list');
 assert.equal(page.total,101);
 assert.equal(page.unreadable.length,1);
 assert.equal((await call('list',{offset:100})).rows[0].key,state);
 assert.equal((await call('list',{search:'before'})).rows[0].key,state);
 await fs.writeFile(path.join(root,'source.blend'),'fixture');
 await assert.rejects(update([add('file','asset',{source:path.join(root,'source.blend')})]),/Blender/);
 const {library}=require('../electron/services/studioMedia');
 const hdri=path.join(root,'studio.hdr');
 await fs.writeFile(hdri,'test environment');
 await call('environment',{settings:{hdri}});
 await call('light',{keys:[[0,250],[2,500]]});
 await library({action:'savePreset',kind:'lighting',name:'Lights',projectId:s.id,revision:s.revision},paths,studio);
 const [entryId]=await fs.readdir(path.join(root,'libraries','studio-presets'));
 const copy=await studio({action:'create',name:'Lighting check'});
 const reuse=async scene=>library({action:'usePreset',entryId,projectId:scene.id,revision:scene.revision},paths,studio);
 const result=await reuse(await reuse(copy));
 assert.equal(result.objects.filter(o=>o.lamp).length,1);
 assert.deepEqual(result.objects.find(o=>o.lamp).lamp,s.objects.find(o=>o.lamp).lamp);
 assert.notEqual(result.stage.hdri,hdri);
 assert.deepEqual(await fs.readFile(result.stage.hdri),await fs.readFile(hdri));
 console.log('Studio audit regressions passed.');
 }finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
