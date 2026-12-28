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
 execFileSync(app.exe,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',path.resolve('scripts/blender-render-fixture.py'),'--',source],{windowsHide:true});
 const original=hash(source);
 const jobs=create({paths:()=>paths,worker:path.resolve('electron/helpers/blender_scene.py'),ffmpeg:()=>ffmpegPath});
 async function run(request,cancel=false){
   const job=jobs.start(app,request);
   let status,deadline=Date.now()+120000;
   assert.throws(()=>jobs.start(app,request),/Finish/);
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
 const actions=require('../electron/services/studioActions');
 actions.setJobs(jobs);
 const {dispatch}=require('../electron/agent/operations.cjs').createOperations({listTools:async()=>[],blender:actions.blender,blenderTool:actions.blenderTool});
 assert.equal((await dispatch('hub_tools',{}))[0].id,'blender');
 const call=args=>dispatch('hub_blender',{detail:'full',...args});
 await assert.rejects(call({action:'inspect',filePath:'relative.blend'}));
 const scan=await call({action:'inspect',filePath:source});
 while(jobs.busy())await new Promise(r=>setTimeout(r,50));
 const report=(await call({action:'status',jobId:scan.id})).selection;
 assert.equal(report.scenes.length,2);
 assert.ok(report.missing.some(x=>x.includes('missing-texture')));
 const scene=report.scenes.find(s=>s.name==='Main shot');
 assert.equal(scene.armatures[0].bones[0].parent,null);
 assert.deepEqual(scene.cameras,['Camera','Empty sky']);
 const choice={selectionId:report.id,scene:scene.name,camera:'Camera',start:3,end:5,draft:true,format:'sequence'};
 const render=await call({action:'render',...choice,end:100});
 await assert.rejects(call({action:'cancel',jobId:'invalid'}));
 await call({action:'cancel',jobId:render.id});
 await jobs.shutdown();
 assert.equal((await call({action:'status',jobId:render.id})).status,'canceled');
 assert.throws(()=>jobs.start(app,{...choice,end:2}),/range/);
 assert.throws(()=>jobs.start(app,{...choice,camera:'absent'}),/camera/);
 const seq=await run(choice);
 const files=fs.readdirSync(seq.folder).filter(f=>f.endsWith('.png'));
 assert.equal(files.length,3);
 const pixels=file=>execFileSync(ffmpegPath,['-v','error','-i',file,'-pix_fmt','rgb24','-f','rawvideo','-'],{windowsHide:true});
 const first=pixels(path.join(seq.folder,files[0]));
 assert.deepEqual(first,pixels(path.join(seq.folder,files[1])));
 const still=await run({...choice,start:4,camera:'Empty sky',format:'still',destination:root});
 const other=pixels(path.join(still.folder,fs.readdirSync(still.folder)[0]));
 assert.ok(!first.equals(other));
 const mp4=await run({...choice,format:'mp4',draft:false});
 const movie=path.join(mp4.folder,fs.readdirSync(mp4.folder)[0]);
 const info=JSON.parse(execFileSync(ffprobePath,['-v','error','-show_streams','-of','json',movie],{windowsHide:true})).streams[0];
 assert.deepEqual([info.nb_frames,info.r_frame_rate,info.width,info.height],['3','25/1',160,96]);
 const outputs=await listPipelineOutputs();
 assert.deepEqual(outputs.map(o=>o.kind).sort(),['collection','video']);
 const collection=outputs.find(o=>o.kind==='collection');
 assert.equal(collection.artifact.items.length,3);
 assert.ok(collection.artifact.items.every(i=>fs.existsSync(i.artifact.filePath)));
 const before=fs.readdirSync(root);
 const canceled=await run({...choice,end:500,destination:root},true);
 assert.equal(canceled.status,'canceled');assert.deepEqual(fs.readdirSync(root),before);
 assert.equal(hash(source),original);assert.ok(!fs.existsSync(path.join(root,'untouched.png')));
 await fs.utimes(source,new Date(),new Date(Date.now()+2000));
 assert.equal((await run({...choice,expectFailure:true})).status,'failed');
 console.log('PASS');
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-blend-'));try{await test(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1;});
