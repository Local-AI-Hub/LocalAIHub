// No native renderers or production data. Only the isolated test process substitutes spawn.
const fs=require('fs-extra'),os=require('os'),path=require('path'),assert=require('node:assert/strict');
const {randomUUID}=require('crypto');
const cp=require('child_process'),spawn=cp.spawn;
const wait=require('timers/promises').setTimeout;
const resources=require('../electron/services/workerResources');
const {create,live}=require('../electron/services/workerJobs');
const storage=require('../electron/services/storageOperations');
const scheduler=p=>resources.scheduler({policy:()=>p,probe:async()=>{},gpus:async()=>[]});
const small={threads:4,parallel:1,cooldown:0,headroom:{}};
async function until(predicate){
  const deadline=Date.now()+8000;
  while(!await predicate()){if(Date.now()>deadline)throw Error('Timed out waiting for test worker.');await wait(15);}
}
async function guards(root){
  const queue=require('../electron/services/externalQueue');
  const source=path.join(root,'guard.blend');
  await fs.writeFile(source,'tiny');
  const selection={source,dependencyStamp:'mock',version:'mock'};
  for(const [sample,error] of [[105,/soft limit/],[130,/stop limit/],[null,/unavailable/]]){
    const state={id:randomUUID(),total:1,settings:{start:0,queue:queue.settings({softMB:100,stopMB:120})}};
    await assert.rejects(queue.run({state,root,tmp:root,selection,signal:new AbortController().signal,
      sample:async()=>sample,launch:()=>assert.fail('GPU guard allowed launch')}),error);
  }
  const pool=resources.scheduler({policy:()=>({...small,parallel:2}),probe:async()=>{},gpus:async()=>[{id:0,total:6144,used:400,reserve:768}]});
  let active=0,peak=0;
  const run=()=>pool.schedule({gpu:true},async()=>{peak=Math.max(peak,++active);await wait(10);active--;});
  await Promise.all([run(),run()]);
  assert.equal(peak,1);
  console.log('GPU conflict exclusion, external queue soft/hard limits and unavailable monitor passed');
}
async function ownership(){
  if(process.platform!=='win32')return;
  const controller=new AbortController();
  const idle='setTimeout(()=>{},4000)';
  const child=spawn(process.execPath,['-e',`const grandchild=require("child_process").spawn(process.execPath,
    ["-e","setTimeout(()=>{},4000)"],{stdio:"ignore",windowsHide:true});
    console.log(grandchild.pid);setTimeout(()=>{},4000)`],{windowsHide:true});
  const sibling=spawn(process.execPath,['-e',idle],{windowsHide:true});
  resources.monitor(child,controller.signal);
  try{
    const [data]=await require('events').once(child.stdout,'data');
    const pid=Number(data);
    assert.ok(pid>0);
    const closed=require('events').once(child,'close');
    controller.abort();
    await closed;
    await wait(120);
    assert.throws(()=>process.kill(pid,0));
    assert.equal(process.kill(sibling.pid,0),true);
    console.log('Owned child and descendant stopped, independent sibling survived');
  }finally{sibling.kill();}
}
async function policies(root){
  resources.configure(root);
  const current=await resources.settings();
  if(current.available>=4){
    const policy={...small,cooldown:2,headroom:{0:768}};
    await resources.settings(policy);
    resources.configure(root);
    assert.deepEqual((await resources.settings()).policy,policy);
    await resources.settings(current.policy);
  }
  assert.equal(resources.defaults(12,15.9).threads,4);
  assert.ok(resources.defaults(32,64).threads>4);
  assert.throws(()=>resources.validate({...small,parallel:5},12));
  assert.throws(()=>resources.validate({...small,headroom:{0:-1}},12));
  for(const policy of [small,{...small,threads:8,parallel:2}]){
    const pool=scheduler(policy);
    let peak=0,sum=0,count=0;
    const run=opts=>pool.schedule(opts,async n=>{
      sum+=n;peak=Math.max(++count,peak);assert.ok(sum<=policy.threads);
      const data=await require('util').promisify(cp.execFile)(process.execPath,['-e',
        'console.log(JSON.stringify(["OMP_NUM_THREADS","MKL_NUM_THREADS","OPENBLAS_NUM_THREADS","HUB_WORKER_THREADS"].map(k=>+process.env[k])))'],
        {env:resources.env(),windowsHide:true,cwd:root});
      assert.deepEqual(JSON.parse(data.stdout),[n,n,n,n]);
      assert.deepEqual(resources.args(['-b','-P']),['-b','-t',String(n),'-P']);
      sum-=n;count--;
    });
    await Promise.all([run({}),run({})]);
    assert.equal(peak,policy.parallel);
    console.log(policy.threads+' threads, peak '+peak+' child worker(s), aggregate and environment passed');
    peak=0;
    await Promise.all([run({lock:'cache'}),run({lock:'cache'})]);
    assert.equal(peak,1);
    assert.ok(!pool.busy());
  }
  for(const threads of [2,6]){
    await scheduler({...small,threads}).schedule({},()=>{
      assert.equal(resources.env().OMP_NUM_THREADS,String(threads));
      assert.equal(resources.args(['--background'])[2],String(threads));
    });
  }
  const gpu=resources.scheduler({policy:()=>({...small,parallel:2,headroom:{1:512}}),probe:async()=>{},
    gpus:async()=>[{id:0,total:8192,used:0,reserve:1024},{id:1,total:4096,used:3700,reserve:256}]});
  await assert.rejects(gpu.schedule({gpu:true},()=>assert.fail()),/GPU 1/);
  assert.equal(await gpu.schedule({},()=>42),42);
  const pool=scheduler({...small,cooldown:1});
  await pool.schedule({},()=>true);
  const before=Date.now();await pool.schedule({},()=>true);assert.ok(Date.now()-before>=980);
  const blocked=resources.scheduler({probe:async()=>{throw Error('External process');}});
  await assert.rejects(blocked.schedule({},()=>assert.fail()),/External process/);
  assert.ok(!blocked.busy());
  console.log('Conflicting locks, GPU headroom, cooldown and foreign process rejection passed');
}
async function contracts(){
  const {adapters}=require('../electron/services/workerAdapters');
  const stamps=Object.fromEntries(['inputs','tool','model','solver','settings'].map(k=>[k,'a'.repeat(64)]));
  for(const [engine,kind] of Object.entries({capture:'motion',motionQC:'report',cloth:'clothCache',hair:'hairCache'})){
    const input={[engine==='capture'?'planId':'selectionId']:randomUUID(),revision:1};
    await assert.rejects(adapters()[engine].identity(input),/not installed/);
    const adapter=adapters({[engine]:{fingerprints:async()=>stamps,verifyCheckpoint:async()=>false,
      verifyArtifact:async()=>true,run:async()=>({artifact:{kind}})}})[engine];
    assert.equal((await adapter.identity(input)).engine,engine);
    await assert.rejects(adapter.identity({...input,script:'untrusted'}),/saved/);
    await assert.rejects(adapter.run({input,checkpoint:{index:0}}),/checkpoint/);
    assert.ok(await adapter.verify(await adapter.run({input,signal:new AbortController().signal}),input));
    assert.equal(adapter.verify({artifact:{kind:'wrong'}},input),false);
  }
  console.log('Four deferred engine contracts passed with synthetic backends');
}
async function lifecycle(root){
  let version=1,starts=0;
  const adapter={
    resources:()=>({}),
    identity:async input=>({input,version,model:'synthetic',solver:'mock'}),
    async run({id,signal,input,progress,checkpoint,attempt}){
      starts++;
      if(attempt===1){
        for(let i=1;i<=44;i++)progress({message:'Chunk '+i,completed:i,total:45,checkpoint:{index:i}});
        await wait(5000,null,{signal});
      }
      if(input.test==='running')assert.equal(checkpoint.index,44);
      const filePath=path.join(root,id+'.txt');
      await fs.writeFile(filePath,'verified');
      return {artifact:{filePath,kind:'file'},completed:45,total:45};
    },verify:async r=>await fs.readFile(r.artifact.filePath,'utf8')==='verified'
  };
  const make=(dir,timeout)=>create({root:dir,adapters:{capture:adapter},scheduler:scheduler(small),timeout});
  const jobs=make(root);
  await assert.rejects(jobs.submit('command',{exe:'unknown'}),/installed/);
  const [a,b]=await Promise.all([1,2].map(()=>jobs.submit('capture',{test:'running'},'repeat')));
  assert.equal(a.id,b.id);
  await assert.rejects(jobs.submit('capture',{test:'mismatch'},'repeat'),/different/);
  const c=await jobs.submit('capture',{test:'queued'});
  await until(()=>jobs.status(a.id).completed===44);
  const snapshot=path.join(root,'restart');
  await fs.copy(path.join(root,'worker-jobs'),path.join(snapshot,'worker-jobs'));
  assert.equal(jobs.cancel('unowned'),false);
  assert.ok(jobs.cancel(c.id));assert.ok(jobs.cancel(a.id));
  await until(()=>!jobs.busy());
  assert.equal(starts,1);
  for(const job of [a,c]){
    assert.equal(jobs.status(job.id).status,'canceled');
    assert.equal(await fs.pathExists(path.join(root,job.id+'.txt')),false);
  }
  const corrupt=randomUUID();
  await fs.writeFile(path.join(snapshot,'worker-jobs',corrupt+'.json'),'{');
  const again=make(snapshot);
  const list=await again.action({action:'list',limit:2});
  assert.equal(list.total,3);assert.equal(list.next,2);
  assert.equal(again.status(corrupt).status,'corrupt');
  assert.equal(again.status(c.id).status,'interrupted');
  const record=await again.action({action:'inspect',requestId:'repeat'});
  assert.equal(record.status,'interrupted');assert.equal(record.events.length,40);
  assert.equal(starts,1);
  const resume={action:'resume',jobId:a.id};
  version++;
  await assert.rejects(again.action(resume),/fingerprint/);
  version--;
  await again.action(resume);
  await until(()=>!again.busy());
  assert.equal(again.status(a.id).status,'completed');
  assert.equal(again.status(a.id).attempt,2);
  assert.equal((await again.submit('capture',{test:'running'},'repeat')).id,a.id);
  assert.equal(starts,2);
  const short=make(path.join(root,'timeout'),50);
  const timed=await short.submit('capture',{test:'timeout'});
  await until(()=>!short.busy());
  assert.match(short.status(timed.id).message,/time limit/);
  console.log('Idempotency, bounded events, restart, corruption, explicit resume, stale identity, cancellation and timeout passed');
}
async function renders(root){
  const worker=path.join(root,'fixture.cjs');
  const fake=path.join(root,'fixture.exe');
  await fs.writeFile(fake,'not executable');
  await fs.writeFile(worker, String.raw`
    const fs=require('fs'),path=require('path'),crypto=require('crypto');
    const job=JSON.parse(fs.readFileSync('job.json'));
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
    if(job.studio){fs.writeFileSync('frame-000000.png',png);console.log('HUB_DONE 1');}
    else if(!job.chunk)fs.writeFileSync('inspection.json',JSON.stringify({version:'1',dependencyStamp:'fixed',scenes:[{name:'scene',cameras:['cam'],fps:24}]}));
    else {
      if(job.start===99)process.exit(0);
      for(let i=job.chunk.first;i<=job.chunk.last;i++){
        const name=path.join(job.chunk.dir,'frame-'+String(i).padStart(6,'0')+'.png');
        fs.writeFileSync(name,png);
        fs.writeFileSync(name+'.json',JSON.stringify({hash:crypto.createHash('sha256').update(png).digest('hex'),frame:job.start+i,job:job.jobId,flags:[]}));
      }
      if(job.start===88)setTimeout(()=>{},6000);
    }
  `);
  await fs.copy(worker,path.join(root,'studio_scene.py'));
  cp.spawn=(exe,args,options)=>{
    assert.equal(exe,fake);
    assert.ok(args.includes('--disable-autoexec')&&args.includes('--offline-mode'));
    assert.equal(args[args.indexOf('-t')+1],options.env.HUB_WORKER_THREADS);
    return spawn(process.execPath,[worker],options);
  };
  const {attach}=require('../electron/services/renderWorkers');
  const paths={projectsRoot:root,runtimesRoot:root,tempRoot:root,configRoot:root};
  const app={exe:fake};
  const config={paths:()=>paths,worker,discover:async()=>app,scheduler:scheduler(small)};
  const jobs=attach(config);
  const source=path.join(root,'sample.blend');
  await fs.writeFile(source,'sample');
  jobs.start(app,{source});
  await until(()=>!jobs.busy());
  const {selection}=jobs.status();
  assert.ok(selection,jobs.status().message);
  const input={selectionId:selection.id,scene:'scene',camera:'cam',start:1,end:2,format:'sequence',queue:{chunk:2}};
  const run=async request=>{
    const job=await jobs.start(app,request);
    await until(()=>!live.has(jobs.status(job.id).status));
    return jobs.status(job.id);
  };
  const done=await run({...input,requestId:'demo'});
  assert.equal(done.status,'completed',done.message);
  assert.equal((await fs.readJson(path.join(done.folder,'manifest.json'))).items.length,2);
  assert.equal((await run({...input,requestId:'demo'})).id,done.id);
  const cache=path.dirname(done.manifest);
  await fs.writeFile(path.join(cache,'frame-000001.png'),'corrupt');
  const retry=await run({...input,queue:{resume:done.queueId}});
  assert.equal(retry.status,'completed',retry.message);
  assert.equal(retry.review.reused,1);
  await fs.appendFile(worker,'\n');
  const mismatch=await run({...input,queue:{resume:done.queueId}});
  assert.equal(mismatch.status,'failed');
  assert.match(mismatch.message,/worker code changed/);
  const fail=await run({...input,start:99,end:99});
  assert.equal(fail.status,'failed');
  assert.equal(await fs.pathExists(path.join(root,'pipeline-runs','blender-'+fail.id,'outputs')),false);
  const slow=await jobs.start(app,{...input,start:88,end:88});
  await until(()=>jobs.status(slow.id).checkpoint);
  await assert.rejects(storage.exclusive(()=>true),/Wait/);
  assert.ok(jobs.cancel(slow.id));
  await until(()=>!jobs.busy());
  assert.equal(jobs.status(slow.id).status,'canceled');
  assert.equal(await fs.pathExists(path.join(root,'pipeline-runs','blender-'+slow.id,'outputs')),false);
  const restored=attach(config);
  const actions=require('../electron/services/studioActions');
  actions.setJobs(restored);
  const {dispatch}=require('../electron/agent/operations.cjs').createOperations({});
  const call=args=>dispatch('hub_worker_jobs',args);
  assert.equal((await actions.blender({action:'status',jobId:done.id})).folder,done.folder);
  assert.equal((await call({action:'status',requestId:'demo'})).id,done.id);
  await assert.rejects(call({action:'list',exe:fake}));
  await call({action:'resume',jobId:slow.id});
  await until(()=>!restored.busy());
  assert.equal(restored.status(slow.id).review.reused,1);
  const studio=require('../electron/services/studioService').createStudio(root);
  const scene=await studio({action:'create',name:'Fixture'});
  const production=p=>require('../electron/services/studioPipeline').production({projectId:scene.id,revision:scene.revision,production:p},
    {paths,jobs:restored,studio,settings:actions.settings,findBlender:async()=>app});
  const row=await production({task:'queue',mode:'thumbnail'});
  assert.ok(row.workerId);
  let result;
  await until(async()=>!live.has((result=await production({task:'status',key:row.key})).status));
  assert.equal(result.status,'completed',result.message);
  assert.ok(await fs.pathExists(result.filePath));
  assert.equal((await call({action:'inspect',jobId:row.workerId})).artifact.filePath,result.filePath);
  const updated=await studio({action:'update',projectId:scene.id,revision:scene.revision,
    operations:[{op:'add',id:'cam',type:'camera'},{op:'scene',patch:{camera:'cam'}}]});
  const ref=path.join(root,'input.json');
  await fs.writeJson(ref,{projectId:scene.id,revision:updated.revision});
  const configService=require('../electron/services/configService'),blenderService=require('../electron/services/blenderService');
  const original=[configService.getAppPaths,blenderService.discover];
  configService.getAppPaths=()=>paths;blenderService.discover=config.discover;
  const messages=[],rename=fs.rename;
  let locked=false;
  fs.rename=async(src,dst,...args)=>{
    if(!locked&&dst.includes('studio-production')&&dst.endsWith('.json')&&await fs.pathExists(dst)){
      locked=true;
      throw Object.assign(Error('Transient sharing violation'),{code:'EPERM'});
    }
    return rename(src,dst,...args);
  };
  try{
    const pipeline=await require('../electron/services/studioGraph').execute({
      node:{type:'studioRender',label:'Tiny render',config:{mode:'still',qc:false,start:0,end:0}},
      input:port=>port==='scene'?{filePath:ref}:undefined,dir:path.join(root,'artifacts'),
      progress:e=>messages.push(e.message),signal:new AbortController().signal});
    assert.ok(locked);
    assert.equal(pipeline.outputs.image.kind,'image');
    assert.ok(await fs.pathExists(pipeline.outputs.image.filePath));
    const report=await fs.readJson(pipeline.outputs.render.filePath);
    assert.ok(messages.some(m=>m.includes(report.workerId)));
    assert.equal((await call({action:'status',jobId:report.workerId})).filePath,pipeline.outputs.image.filePath);
    console.log('Studio Render pipeline output and progress matched durable MCP job');
  }finally{fs.rename=rename;[configService.getAppPaths,blenderService.discover]=original;}
  await restored.shutdown();
  cp.spawn=spawn;
  console.log('Blender frame recovery, unpublished partials, worker stop, storage exclusion, MCP and Studio artifact passed');
}
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-workers-'));
  try{await contracts();await guards(root);await ownership();await policies(root);await lifecycle(path.join(root,'records'));await renders(root);}
  finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
