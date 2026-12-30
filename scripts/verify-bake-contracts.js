// No Blender process. A tiny Node child emits the Blender file protocol.
const fs=require('fs-extra'),os=require('os'),path=require('path'),cp=require('child_process');
const assert=require('node:assert/strict'),{randomUUID}=require('crypto');
const policy=require('../electron/services/workerResources');
const {create,live}=require('../electron/services/workerJobs');
const {hash}=require('../electron/services/externalQueue');
async function fake(file){
 const {identity,spec}=await fs.readJson(file);
 const out=path.join(path.dirname(file),'result');
 console.log('HUB_SOFT 1 0');
 if(spec.bake.target==='Slow')await require('timers/promises').setTimeout(8000);
 const data=Buffer.alloc(spec.cacheBytes);
 data.write('POINTCACHE2');
 data.writeInt32LE(1,12);
 data.writeInt32LE(spec.points,16);
 data.writeFloatLE(spec.start,20);
 data.writeFloatLE(1,24);
 data.writeInt32LE(spec.end-spec.start+1,28);
 await fs.writeFile(path.join(out,'motion.pc2'),data);
 await fs.writeFile(path.join(out,'scene.blend'),'mock scene');
 await fs.writeJson(path.join(out,'manifest.json'),{spec,identity,frames:[{frame:1},{frame:2}],layers:{},
  summary:{engine:spec.engine},sha256:await hash(path.join(out,'motion.pc2')),sceneHash:await hash(path.join(out,'scene.blend'))});
}
async function check(root){
 const spawn=cp.spawn;
 cp.spawn=(exe,args,opt)=>{
  assert.equal(exe,process.execPath);
  assert.equal(opt.env.OMP_NUM_THREADS,'1');
  return spawn(process.execPath,[__filename,args.at(-1)],opt);
 };
 const source=path.join(root,'fake.blend');
 await fs.writeFile(source,'source');
 const stat=await fs.stat(source);
 const selection={source,id:randomUUID(),missing:[],exe:process.execPath,signature:[stat.size,stat.mtimeMs,stat.ino].join(':'),
  scenes:[{name:'Scene',fps:24,armatures:[],surfaces:['Hair','Cloth','Slow'].map(name=>({name,kind:name==='Hair'?'CURVES':'MESH',groups:[],points:9}))}]};
 const engine=require('../electron/services/softBake').create({paths:()=>({runtimesRoot:root}),worker:path.resolve('electron/helpers/blender_scene.py'),discover:async()=>({exe:process.execPath})});
 const scheduler=policy.scheduler({policy:()=>({threads:1,parallel:1,headroom:{},cooldown:0}),probe:async()=>{}});
 const store=create({root,scheduler,adapters:require('../electron/services/workerAdapters').adapters(engine.backends)});
 const stage=require('../electron/services/studioActions');
 stage.setJobs({bake:a=>engine.submit(store,a,selection),action:a=>store.action(a)});
 const {dispatch}=require('../electron/agent/operations.cjs').createOperations({blender:stage.blender});
 const call=args=>dispatch('hub_blender',args);
 const until=async(id,done)=>{
  for(let i=0;i<200;i++){
   const row=await store.action({action:'status',jobId:id});
   if(done(row))return row;
   await require('timers/promises').setTimeout(20);
  }
  throw Error('Job did not reach expected state.');
 };
 for(const target of ['Cloth','Hair','Slow']){
  const action=target==='Hair'?'hairBake':'clothBake';
  const args={action,phase:'start',scene:'Scene',selectionId:selection.id,start:1,end:2,requestId:randomUUID(),bake:{target}};
  const plan=await call({...args,phase:'plan'});
  assert.equal(plan.points,9);
  const {id}=await dispatch('hub_studio_action',args);
  assert.equal((await call(args)).id,id);
  if(target==='Slow'){
   await until(id,r=>r.completed===1);
   await store.action({action:'cancel',jobId:id});
   assert.equal((await until(id,r=>!live.has(r.status))).status,'canceled');
   await fs.appendFile(source,'changed');
   await assert.rejects(store.action({action:'resume',jobId:id}),/changed/);
   break;
  }
  const row=await until(id,r=>!live.has(r.status));
  assert.equal(row.status,'completed',row.message);
  const review=await call({action,jobId:id,phase:'review'});
  assert.equal(review.frames.length,2);
  const clone=await call({action,jobId:id,phase:'apply'});
  assert.notEqual(clone.filePath,row.filePath);
  assert.equal(await hash(clone.filePath),row.artifact.files['scene.blend']);
  await fs.appendFile(path.join(row.folder,'motion.pc2'),'damaged');
  await assert.rejects(call({action,jobId:id,phase:'apply'}),/changed/);
 }
 await store.shutdown();
 console.log('Both typed bake contracts, worker admission, idempotency, publication, review, copy, corruption, cancel and stale-source checks passed');
}
(async()=>{
 if(process.argv[2])return fake(process.argv[2]);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-bake-contract-'));
 try{await check(root);}finally{await fs.remove(root);}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
