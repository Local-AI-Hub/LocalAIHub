const fs=require('fs-extra'),path=require('path'),os=require('os'),cp=require('child_process');
const assert=require('node:assert/strict'),resources=require('../electron/services/workerResources');
const {hash}=require('../electron/services/externalQueue');
const delay=require('timers/promises').setTimeout;
async function test(root){
 const paths={configRoot:root,projectsRoot:root,runtimesRoot:root,toolsRoot:root,tempRoot:root};
 require('../electron/services/configService').getAppPaths=()=>paths;
 const app=await require('../electron/services/blenderService').discover(paths);
 const file=path.join(root,'fixture.blend');
 function launch(script,...args){
  const r=cp.spawnSync(app.exe,['-b','-t','2','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',path.resolve('scripts',script),'--',...args],{windowsHide:true,env:resources.env(process.env,2),timeout:25000,encoding:'utf8'});
  if(script==='soft-review.py'&&args[0]==='missing'){
    assert.equal(r.status,1,r.stdout+r.stderr);
    assert.match(r.stdout+r.stderr,/Missing required PC2/);
    return;
  }
  assert.equal(r.status,0,r.stdout+r.stderr);
  if(script==='soft-review.py')console.log(r.stdout.split('\n').filter(x=>x.startsWith('Relocated')).join('\n'));
 }
 await resources.shared.schedule({exclusive:true},()=>launch('soft-fixture.py',file));
 const original=await hash(file);
 const stage=require('../electron/services/studioActions');
 const {dispatch}=require('../electron/agent/operations.cjs').createOperations({blender:stage.blender});
 const api=args=>dispatch('hub_blender',{...args,detail:'full'});
 const pool=resources.scheduler({policy:()=>({threads:2,parallel:1,headroom:{},cooldown:1})});
 const jobs=require('../electron/services/renderWorkers').attach({worker:path.resolve('electron/helpers/blender_scene.py'),paths:()=>paths,scheduler:pool});
 stage.setJobs(jobs);
 const inspect=async filePath=>{
  const pending=await stage.blender({action:'inspect',filePath});
  while(jobs.busy())await delay(30);
  const r=await stage.blender({action:'status',jobId:pending.id});
  assert.equal(r.status,'ready',r.message);
  return r.selection;
 };
 const selection=await inspect(file);
 const run=async args=>{
  const r=await api({...args,phase:'start'});
  const j=await require('../electron/services/motionWorkers').wait(r,AbortSignal.timeout(30000));
  console.log('Baked',j.artifact.summary.target,j.artifact.summary.contacts,j.artifact.summary.maxStretch,j.artifact.summary.clearanceFailures,j.artifact.summary.maxClearanceErrorM);return j;
 };
 const spec={selectionId:selection.id,scene:'Scene',action:'clothBake',start:1,end:12,bake:{target:'Sheet',colliders:['Support']}};
 const plan=await api({...spec,phase:'plan'});
 assert.ok(plan.points>20&&plan.cacheBytes>0);
 await assert.rejects(api({...spec,phase:'plan',bake:{...spec.bake,pins:['Missing']}}));
 const sheet=await run(spec);
 assert.ok(sheet.artifact.summary.contacts>0);
 const cloth={...spec,end:20,bake:{target:'Drape',rig:'Pilot',pins:['Stay'],colliders:['Support'],
   grabs:[{group:'Catch',bone:'Pivot',start:2,end:18}],selfDistance:.002}};
 async function recover(args){
   const complete=await run(args);
   const partial=await dispatch('hub_studio_action',{...args,phase:'start'});
   const call=action=>jobs.action({action,jobId:partial.id});
   const id=(await call('inspect')).identity.input.selectionId;
   const folder=path.join(root,'physics',id);
   for(let i=0;i<1200;i++){
    if(await fs.pathExists(path.join(folder,'state','000016.sha256')))break;
    await delay(15);
   }
   await call('cancel');
   while((await call('status')).status==='canceling')await delay(30);
   assert.equal((await call('status')).status,'canceled');
   assert.ok(!await fs.pathExists(path.join(folder,'result')));
   await fs.writeFile(path.join(folder,'state','000008.npz'),'corrupt');
   await fs.writeFile(path.join(folder,'state','000009.part'),'partial');
   const restored=await require('../electron/services/motionWorkers').wait(await call('resume'),AbortSignal.timeout(30000));
   assert.equal(restored.artifact.summary.reused,7);
   assert.equal(complete.artifact.files['motion.pc2'],restored.artifact.files['motion.pc2']);
   assert.deepEqual((await fs.readJson(path.join(complete.folder,'manifest.json'))).frames,(await fs.readJson(path.join(restored.folder,'manifest.json'))).frames);
   console.log(args.action,'cancellation, corrupt suffix recovery and identical bytes passed');
   return complete;
 }
 const drape=await recover(cloth);
 const hair=await recover({...spec,end:20,action:'hairBake',bake:{target:'Locks',rig:'Pilot',head:'Pivot',guideStride:2,zones:[{first:1,last:1,mode:'tuck'}],cuts:[19],colliders:['Support']}});
 assert.ok(hair.artifact.summary.contacts>0);
 const review=await api({action:'clothBake',phase:'review',jobId:sheet.id});
 assert.equal(review.frames.length,12);
 const copy=await api({action:'clothBake',phase:'apply',jobId:sheet.id});
 assert.equal(await hash(copy.filePath),sheet.artifact.files['scene.blend']);
 const pipeline=async(type,filePath,target,options)=>{
  const res=await require('../electron/services/studioGraph').execute({node:{type,label:'Fixture',config:{
    filePath,trusted:true,target,options,scene:'Scene',start:2,end:8}},dir:path.join(root,'artifacts'),input:()=>null,
    signal:AbortSignal.timeout(30000)});
  const folder=path.dirname(res.outputs.file.filePath);
  const manifest=await fs.readJson(path.join(folder,'manifest.json'));
  assert.equal(manifest.frames.length,7);
  return {id:type,folder};
 };
 const layer=await pipeline('clothBake',file,'Sheet',{colliders:['Support']});
 const stacked=await pipeline('hairBake',path.join(layer.folder,'scene.blend'),'Locks',{
  rig:'Performer',head:'Crown',colliders:['Sheet'],twoSided:['Sheet']});
 assert.equal(await hash(path.join(stacked.folder,'layer0.pc2')),await hash(path.join(layer.folder,'motion.pc2')));
 console.log('Both pipeline nodes and prior cloth cache verified');
 const moved=[];
 for(const r of [sheet,drape,hair,layer,stacked]){
  const dest=path.join(root,'moved-'+r.id);
  await fs.rename(r.folder,dest);
  assert.ok(!await fs.pathExists(r.folder));
  moved.push(dest);
 }
 assert.equal(await hash(file),original);
 await fs.rename(file,file+'.offline');
 await fs.rename(path.join(root,'physics'),path.join(root,'offline'));
 for(const folder of moved)await pool.schedule({exclusive:true},()=>launch('soft-review.py',folder));
 for(const [folder,key] of [[moved[0],'motion.pc2'],[moved.at(-1),'layer0.pc2']]){
  const cache=path.join(folder,key);
  await fs.rename(cache,cache+'.offline');
  await pool.schedule({exclusive:true},()=>launch('soft-review.py','missing',folder));
  const broken=await inspect(path.join(folder,'scene.blend'));
  assert.ok(broken.missing.includes('//'+key),JSON.stringify(broken.missing));
  await assert.rejects(api({...spec,phase:'plan',selectionId:broken.id}),/relink/);
  console.log('Missing cache rejected',key);
 }
 await jobs.shutdown();
}
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-soft-'));
 try{await test(root);}finally{await fs.remove(root);}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
