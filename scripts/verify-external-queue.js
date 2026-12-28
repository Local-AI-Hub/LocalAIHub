const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {execFileSync}=require('child_process');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const {create}=require('../electron/services/blenderRender');
const hash=file=>require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function test(root){
 const paths={configRoot:root,tempRoot:root,runtimesRoot:root};
 // Route the real output scanner to this test's isolated run directory.
 const config=require('../electron/services/configService');
 config.ensureStorage=async()=>{};
 config.getAppPaths=()=>paths;
 const {listPipelineOutputs}=require('../electron/services/pipelineOutputStoreService');
 const app=await require('../electron/services/blenderService').discover(paths);
 assert.ok(app,'A local Blender installation is required.');
 const source=path.join(root,'QA scene.blend');
 const fixture=path.join(root,'scene.py');
 await fs.writeFile(fixture,(await fs.readFile('scripts/blender-render-fixture.py','utf8')).split('\n').filter(l=>!l.includes('bpy.data.images')).join('\n'));
 execFileSync(app.exe,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',fixture,'--',source],{windowsHide:true});
 const original=hash(source);
 const jobs=create({paths:()=>paths,worker:path.resolve('electron/helpers/blender_scene.py'),ffmpeg:()=>ffmpegPath});
 async function run(request,cancel=false){
   const job=jobs.start(app,request);
   let status,deadline=Date.now()+120000;
   assert.throws(()=>jobs.start(app,{...request,queue:undefined}),/Finish/);
   while(true){
     await new Promise(r=>setTimeout(r,30));status=jobs.status();
     if(!['running','publishing','canceling'].includes(status.status))break;
     if(Date.now()>deadline){await jobs.shutdown();throw Error('Timeout');}
     if(cancel&&status.completed>0&&status.status==='running'){
       assert.equal(jobs.cancel('wrong'),false);assert.ok(jobs.cancel(job.id));
     }
   }
   await jobs.shutdown();
   console.log(status.status,status.message,status.completed);
   if(status.status==='failed'&&!request.expectFailure)throw Error(status.message);
   return status;
 }
 const {selection}=await run({source});
 const choice={selectionId:selection.id,scene:'Main shot',camera:'Camera',start:3,end:5,format:'sequence'};
 const queue={engine:'cycles',size:96,samples:1,device:'cpu',chunk:1};
 const stopped=await run({...choice,queue},true);
 assert.equal(stopped.status,'canceled');assert(!stopped.folder);
 queue.resume=stopped.queueId;
 const done=await run({...choice,queue});
 assert(done.review.reused>=1&&done.review.checked===3);
 const cache=path.dirname(done.manifest);
 await fs.writeFile(path.join(cache,'frame-000001.png'),'corrupt');
 const recovered=await run({...choice,queue});
 assert.equal(recovered.review.reused,2);
 assert.equal((await run({...choice,queue:{...queue,size:128},expectFailure:true})).status,'failed');
 const first=jobs.start(app,{...choice,queue});
 const second=jobs.start(app,{...choice,queue});
 const third=jobs.start(app,{...choice,queue});
 assert.equal(second.status,'queued');
 assert(jobs.cancel(third.id));
 while(jobs.busy())await new Promise(r=>setTimeout(r,50));
 assert.equal(jobs.status(second.id).status,'completed');
 assert.equal(jobs.status(first.id).review.reused,3);
 assert.equal(jobs.status(third.id).status,'canceled');
 assert.equal(hash(source),original);
 console.log('CPU queue recovery passed');
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-blend-'));try{await test(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1;});
