const assert=require('node:assert/strict'),fs=require('fs-extra'),path=require('path'),cp=require('child_process');
const {hash}=require('../electron/services/externalQueue');
const godot=require('../electron/services/godotService');
const {valid}=require('../electron/agent/walkthrough.cjs');
const actions=require('../electron/services/studioActions');
const wait=require('../electron/services/motionWorkers').wait;
async function test(root){
 const paths={configRoot:root,projectsRoot:root,runtimesRoot:root,toolsRoot:root,tempRoot:root};
 require('../electron/services/configService').getAppPaths=()=>paths;
 const app=await godot.link(paths,path.resolve(process.argv[2]));
 const blender=await require('../electron/services/blenderService').discover(paths);
 const filePath=path.join(root,'neutral.blend');
 cp.execFileSync(blender.exe,['-b','-t','2','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',path.resolve('scripts/walkthrough-fixture.py'),'--',filePath],{windowsHide:true,stdio:'pipe'});
 const original=await hash(filePath);
 const attach=()=>require('../electron/services/renderWorkers').attach({paths:()=>paths,worker:path.resolve('electron/helpers/blender_scene.py')});
 let jobs=attach();actions.setJobs(jobs);
 const {dispatch}=require('../electron/agent/operations.cjs').createOperations({blender:actions.blender});
 const call=args=>{
  require('../electron/agent/contracts.cjs').validateArguments('hub_blender',args);
  return dispatch('hub_blender',{...args,detail:'full'});
 };
 const base={filePath,trusted:true,scene:'Room',frame:1};
 const timeout=()=>AbortSignal.timeout(90000);
 const bad=path.join(root,'bad.blend');
 await fs.writeFile(bad,'corrupt');
 for(const file of [filePath+'.missing.blend',bad]){
  await assert.rejects(wait(await call({...base,filePath:file,action:'inspectGodot'}),timeout()),/Blender|packed|dependencies/);
 }
 const view=await wait(await call({...base,action:'inspectGodot'}),AbortSignal.timeout(60000));
 const result=await call({action:'readPlan',jobId:view.id});
 const {plan}=result;
 assert.equal(result.objects.length,8);
 assert.equal(result.lights.length,1);
 assert.equal(plan.interactions.length,4);
 Object.assign(plan,{resolution:128,samples:1,windows:true,sampleProps:true,start:[0,-2,0]});
 assert(valid(plan));
 assert(!valid({...plan,script:'custom.gd'}));
 assert(!valid({...plan,interactions:[{object:'Drawer',kind:'script'}]}));
 await assert.rejects(call({...base,action:'convertGodot',plan:{...plan,sourceHash:'a'.repeat(64)}}),/changed/);
 plan.pages[plan.include.indexOf('Pickup')]=1;
 const graph=require('../electron/services/studioGraph');
 const node={type:'blenderWalkthrough',label:'Neutral',config:{...base,task:'convert',options:plan}};
 const out=await graph.execute({node,dir:path.join(root,'output'),signal:AbortSignal.timeout(180000),progress:x=>console.log(x.message)});
 const dest=path.join(root,'relocated');
 const outputsDir=path.join(root,'final');
 await fs.ensureDir(outputsDir);
 const delivered=await require('../electron/services/pipelineArtifactService').copyArtifactToOutput(out.outputs.file,{outputsDir},{title:'Converted room'});
 assert.equal(await hash(delivered.filePath),await hash(out.outputs.file.filePath));
 await require('extract-zip')(delivered.filePath,{dir:dest});
 const report=await fs.readJson(path.join(dest,'report.json'));
 assert(report.projectTest&&report.windowsTest);
 assert.equal(await hash(path.join(dest,'windows','Walkthrough.pck')),report.pckSha256);
 assert.equal(await hash(filePath),original);
 assert(!await fs.pathExists(path.join(dest,'project','.godot')));
 for(const [exe,args] of [[app.exe,['--path',path.join(dest,'project'),'--import']],[app.exe,['--path',path.join(dest,'project'),'--','--hub-test']],[path.join(dest,'windows','Walkthrough.exe'),['--','--hub-test']]]){
  const log=path.join(root,'verify-'+require('crypto').randomUUID()+'.log');
  cp.execFileSync(exe,['--headless','--log-file',log,...args],{cwd:root,windowsHide:true,stdio:'pipe',timeout:60000});
  if(args.includes('--hub-test'))assert.match(await fs.readFile(log,'utf8'),/HUB_VERIFIED 8 4/);
 }
 const proof=cp.spawnSync(app.exe,['--headless','--path',path.join(dest,'project'),'--script',path.resolve('scripts/verify-walkthrough.gd')],{cwd:root,windowsHide:true,encoding:'utf8',timeout:30000});
 console.log(proof.stdout);
 assert.equal(proof.status,0,proof.stderr);
 console.log('Relocated project and Windows build passed',report.objects,report.interactions);
 if(process.env.HUB_WALK_RECOVERY==='1'){
  const fast={...plan,windows:false,resolution:64,pages:plan.pages.map(()=>0)};
  fast.interactions.push({object:'Wall',kind:'slide',delta:[.2,0,0]});
  const job=await call({...base,action:'convertGodot',plan:fast});
  const jobId=job.id;
  const action=action=>jobs.action({action,jobId});
  async function until(test){
   const end=Date.now()+90000;
   while(Date.now()<end){
    const row=await action('status');
    if(test(row))return row;
    assert(!['failed','completed'].includes(row.status),row.message);
    await require('timers/promises').setTimeout(80);
   }
   throw Error('Expected checkpoint or cancellation');
  }
  for(let round=0,prior;round<2;round++){
   const row=await until(r=>r.checkpoint&&r.checkpoint.key!==prior);
   await action('cancel');
   await until(r=>r.status==='canceled');
   await jobs.shutdown();
   prior=row.checkpoint.key;
   if(!round)await fs.writeFile(path.join(root,'walkthroughs',prior,'geometry.bin'),'corrupt');
   jobs=attach();actions.setJobs(jobs);
   await action('resume');
  }
  const recovered=await wait(await action('status'),timeout());
  assert(recovered.artifact.summary.reused);
  assert.equal(recovered.artifact.summary.interactions,5);
  assert.equal(await hash(filePath),original);
  console.log('Damaged checkpoint rebuilt, intact checkpoint reused across restart, slide verified.');
 }
 await jobs.shutdown();
}
(async()=>{
 const root=await fs.mkdtemp(path.resolve('private-benchmarks','walk-test-'));
 try{await test(root);}finally{if(!process.env.HUB_KEEP_TEST)await fs.remove(root);else console.log(root);}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
