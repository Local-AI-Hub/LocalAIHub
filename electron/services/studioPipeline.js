const fs=require('fs-extra'),path=require('path'),os=require('os');
const {randomUUID}=require('crypto');
const {number,check,fields}=require('../shared/stage.cjs');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const {plan}=require('./studioStage');
const {validate}=require('../shared/studio.cjs');
const delay=()=>new Promise(r=>setTimeout(r,500));
function previewEngine(gpu){
 const model=gpu?.model||'';
 return gpu?.vram>=4096&&/(?:GTX (?:10|16)\d\d|RTX \d{4}|Radeon RX [56-9]\d{3})/i.test(model)?'eevee':'cycles';
}
async function autoPreview(options){
 const {quality:q,mode,start,end,samples}=options;
 if(q.engine||q.device||!['turntable','sequence','mp4'].includes(mode)||end-start<23||samples>16)return;
 const gpu=await require('systeminformation').graphics().then(g=>g.controllers.sort((a,b)=>b.vram-a.vram)[0]).catch(()=>null);
 q.engine=previewEngine(gpu);
}
function quality(q={}){
 fields(q,['device','engine','threads','denoise','noise','blur','transparent','textureLimit','lod','passes','qc','correct','bounces','subject']);
 check(['cpu','auto','cuda','optix','hip','oneapi','metal'].includes(q.device??'cpu'),'Choose a supported Cycles device.');
 check(['cycles','eevee'].includes(q.engine??'cycles'),'Choose Cycles or Eevee.');
 for(const k of ['denoise','blur','transparent','passes','qc','correct'])check(q[k]===undefined||typeof q[k]==='boolean');
 number(q.threads??4,1,64,true);number(q.bounces??6,0,32,true);number(q.noise??.04,.001,1);
 number(q.lod??1,.01,1);number(q.textureLimit??2048,64,8192,true);
 check(q.subject===undefined||typeof q.subject==='string'&&q.subject.length<=128,'Choose a subject for framing review.');
 return {...q,qc:q.qc||q.correct||!!q.subject};
}
let working=false,active;
const pending=[];
require('./storageOperations').watch(() => working || pending.length > 0);
async function pump(){
 if(working)return;
 working=true;
 try{while(pending.length){
  const item=pending.shift();
  active=item;
  try{await item.execute();}catch(e){await item.failed(e).catch(()=>{});}
  finally{active=null;}
 }}finally{working=false;}
}
// Hash external resources too. A .gltf may be unchanged while a sibling
// texture or binary buffer has been replaced between two render sessions.
async function dependencies(scene){
 const files=new Set(),models=new Set();
 if(scene.stage?.hdri)files.add(scene.stage.hdri);
 for(const o of scene.objects){
  if(o.source)models.add(o.source);
  for(const part of [o,...(o.finishes||[])])if(part.texture)files.add(part.texture);
 }
 for(const file of models){
  if(/[.]gl(tf|b)$/i.test(file))await require('./studioMedia').media(file,files);
  else files.add(file);
 }
 const hash=require('crypto').createHash('sha256');
 for(const file of [...files].sort()){
  check(path.isAbsolute(file)&&!/^[/\\]{2}/.test(file)&&!file.slice(2).includes(':'),'Select local scene files.');
  const stat=await fs.stat(file);
  check(stat.isFile()&&stat.size<=128*1024*1024,'Check scene files and the 128 MB asset limit.');
  hash.update(JSON.stringify([file,stat.size]));
  for await(const chunk of fs.createReadStream(file))hash.update(chunk);
 }
 return hash.digest('hex');
}
async function production(args,{jobs,paths,studio,settings,findBlender,send}){
 const p=args.production||{},task=p.task;
 const scene=await studio({action:'open',projectId:args.projectId});
 check(scene.revision===args.revision,'Reload the project before continuing.');
 check(scene.id===args.projectId,'Select a matching project.');
 if(['attach','transfer','hinge','reach','sit','unlink','collisions','rigid','cloth'].includes(task)){
  const app=['rigid','cloth'].includes(task)?await findBlender():null;
  return require('./studioInteractions').action(scene,p,studio,jobs,app,paths);
 }
 const root=path.join(paths.projectsRoot,'studio-production',scene.id);
 await safe(paths.projectsRoot,root);await fs.ensureDir(root);
 const file=id=>{check(typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id),'Select a queue or state ID.');return path.join(root,id+'.json');};
 async function write(row){
  const dst=file(row.key),tmp=dst+'.'+randomUUID();
  if(row.snapshot){
   const pose=dst+'.scene';
   await safe(root,pose);
   if(!await fs.pathExists(pose))await fs.writeJson(pose,row.snapshot,{flag:'wx'});
   delete row.snapshot;
  }
  await fs.writeJson(tmp,row,{flag:'wx'});
  // A concurrent worker may still have the previous record open on Windows.
  for(let attempt=0;;attempt++){
   try{await fs.rename(tmp,dst);break;}
   catch(error){
    if(attempt>=5||!['EPERM','EBUSY','EACCES'].includes(error.code)){
     await fs.remove(tmp).catch(()=>{});
     throw error;
    }
    await require('timers/promises').setTimeout(25*2**attempt);
   }
  }
 }
 async function read(key,full=false){
  const src=file(key);await safe(root,src);
  const row=await fs.readJson(src);check(row.key===key&&row.projectId===scene.id);
  if(row.workerId&&jobs.action){
   const job=await jobs.action({action:'status',jobId:row.workerId});
   Object.assign(row,{status:['publishing','canceling'].includes(job.status)?'running':job.status,
    progress:job.completed,total:job.total,message:job.message,filePath:job.filePath,folder:job.folder,
    device:job.device,review:job.review});
   if(job.status==='completed'&&row.redo?.frames&&row.review){
    row.review.requested=row.redo.frames.length;
    row.review.previousIssues=row.previousIssues;
    row.message='Reviewed '+row.review.checked+' frames after repair. '+row.review.issues+' still flagged.';
   }
   if(job.status==='completed'){delete row.redo;delete row.previousIssues;}
  }
  if(full&&!row.snapshot){
   await safe(root,src+'.scene');
   row.snapshot=await fs.readJson(src+'.scene');
  }
  return row;
 }
 const summary=({snapshot,...r})=>({...r,...(active?.key===r.key?{progress:jobs.status().completed,total:jobs.status().total}:{}),
  ...(!r.workerId&&['queued','running'].includes(r.status)&&active?.key!==r.key&&!pending.some(x=>x.key===r.key)?{status:'interrupted'}:{})});
 if(task==='status')return summary(await read(p.key));
 if(task==='list'){
   const rows=[],unreadable=[];
   const offset=number(p.offset??0,0,10000000,true),limit=number(p.limit??100,1,100,true);
   const query=String(p.search||'').trim().toLowerCase();
   for(const name of await fs.readdir(root))if(/^[a-f0-9-]{36}[.]json$/.test(name)){
     try{
       const row=await read(name.slice(0,-5));
       check(typeof row.status==='string'&&typeof row.name==='string'&&Number.isFinite(row.created));
       if(!query||String(row.name||'').toLowerCase().includes(query)||row.key.includes(query))rows.push(summary(row));
     }catch{unreadable.push(name);}
   }
   rows.sort((a,b)=>b.created-a.created||a.key.localeCompare(b.key));
   return {rows:rows.slice(offset,offset+limit),total:rows.length,unreadable,nextOffset:offset+limit<rows.length?offset+limit:null};
 }
 if(task==='hardware'){
  const gpu=(await require('systeminformation').graphics()).controllers.sort((a,b)=>b.vram-a.vram)[0];
  const mb=Math.round(os.freemem()/1048576),small=mb<6144||!(gpu?.vram>6144);
  return {gpu:gpu?.model,vramMB:gpu?.vram,freeMB:mb,size:small?720:1440,samples:small?4:16,quality:{engine:previewEngine(gpu),textureLimit:small?1024:2048,lod:small ? .5 : 1,threads:Math.min(6,Math.max(1,os.cpus().length-2)),bounces:small?3:6,denoise:true,qc:true}};
 }
 if(['restore','continuity','deliver','stop','sync','clearCache'].includes(task)){
  const row=await read(p.key,['restore','continuity'].includes(task));
  if(task==='clearCache'){
   check(row.status==='completed'&&active?.key!==p.key&&!pending.some(x=>x.key===p.key),'Choose a completed, inactive render.');
   const dir=path.join(root,row.key);
   await safe(root,dir);
   for(const name of await fs.readdir(dir)){
    if(!/^(?:frame-[0-9]{6}[.](png|exr|png[.]checksums)|review-[0-9]{6}[.]json)([.]part)?$/.test(name))continue;
    const target=path.join(dir,name);
    await safe(root,target);await fs.unlink(target);
   }
   return {message:'Cached frames cleared. Published files and scene state retained.'};
  }
  if(task==='stop'){
   const index=pending.findIndex(x=>x.key===p.key);
   if(row.workerId)await jobs.action({action:'cancel',jobId:row.workerId});
   else if(index>=0){pending.splice(index,1);row.status='canceled';await write(row);}
   else if(active?.key===p.key&&!active.jobId){active.stop=true;row.status='canceled';await write(row);}
   else{check(active?.key===p.key&&jobs.cancel(active.jobId),'Select a waiting or running render.');}
   return {message:'Stopping render. Finished frames are retained.'};
  }
  if(task==='sync')return require('./studioSync').sync(row,scene,studio,await findBlender(),paths,p);
  if(task==='deliver'){
   check(row.status==='completed'&&/\.(mp4|png)$/i.test(row.filePath||''),'Choose a finished video or still.');
   return send(row.filePath,p.append?(row.options.format==='still'?number(p.seconds??3,.01,3600):(row.options.end-row.options.start+1)/row.options.fps):undefined);
  }
  if(task==='restore'){
   const created=await studio({action:'create',portableScene:{...row.snapshot,name:(row.name+' copy').slice(0,120)}});
   return {openId:created.id};
  }
  const changes=[];
  for(const o of row.snapshot.objects){
   const now=scene.objects.find(x=>x.id===o.id);
   const keys=now?Object.keys({...o,...now}).filter(k=>JSON.stringify(o[k])!==JSON.stringify(now[k])):['removed'];
   if(keys.length)changes.push({id:o.id,name:o.name,keys});
  }
  for(const o of scene.objects)if(!row.snapshot.objects.some(x=>x.id===o.id))changes.push({id:o.id,name:o.name,keys:['added']});
  return {changes,sceneChanges:['stage','camera','background','light','fps','reference'].filter(k=>JSON.stringify(scene[k])!==JSON.stringify(row.snapshot[k]))};
 }
 if(!['save','queue','resume','rerender','repairFrames'].includes(task)){
  const operations=plan(scene,p);
  const next=await studio({action:'update',projectId:scene.id,revision:scene.revision,operations});
  return {revision:next.revision,added:operations.filter(o=>o.op==='add').map(o=>o.id)};
 }
 const {id,revision,missing,canUndo,canRedo,...snapshot}=scene;
 let row={key:randomUUID(),name:String(p.name||scene.name).slice(0,120),snapshot,projectId:id,revision,created:Date.now()};
 if(task==='save'){row.status='saved';await write(row);return summary(row);}
 let redo;
 if(task==='resume'||task==='rerender'||task==='repairFrames'){
  row=await read(p.key,true);
  check(row.options&&!(row.workerId&&['queued','running'].includes(row.status))&&active?.key!==row.key&&!pending.some(x=>x.key===row.key),'Choose an inactive render.');
  if(task==='repairFrames'){
   check(row.review&&row.status==='completed'&&row.options.quality?.qc,'Choose a completed render with frame checks.');
   const reports=[],cache=path.join(root,row.key);
   for(let i=0;i<=row.options.end-row.options.start;i++){
    const file=path.join(cache,'review-'+String(i).padStart(6,'0')+'.json');
    await safe(root,file);
    check(await fs.pathExists(file),'The review cache is incomplete. Resume the render first.');
    const entry=await fs.readJson(file);
    check(entry.frame===row.options.start+i,'Review data does not match this render.');
    reports.push(entry);
   }
   const flagged=require('./studioQuality').detect(reports,row.snapshot.stage?.shots);
   const frames=flagged.map(x=>x.frame);
   check(frames.length,'No frames were flagged in this render.');
   // Only isolated flashes get a luminance target. Never interpolate across a cut.
   const exposure={};
   for(const r of flagged)if(r.flags.includes('flash')){
    const i=r.frame-row.options.start;
    exposure[r.frame]=(reports[i-1].after.mean+reports[i+1].after.mean)/2;
   }
   redo={frames,exposure};
   row.options.quality.correct=true;
   row.previousIssues=frames.length;
  }else if(task==='rerender')redo=[number(p.start,row.options.start,row.options.end,true),number(p.end,p.start,row.options.end,true)];
  else redo=row.redo;
 }else{
  check(!missing.length,'Relink media first.');
  if(p.quality?.subject)check(scene.objects.some(o=>o.id===p.quality.subject&&!['camera','light'].includes(o.type)),'Choose an existing scene subject.');
  row.options=settings(scene,{...p,mode:p.mode||'sequence'});
  await autoPreview(row.options);
 }
 validate(row.snapshot);
 const options=settings({...row.snapshot,missing:[]},row.options);
 const fingerprint=await dependencies(row.snapshot);
 check(!row.fingerprint||row.fingerprint===fingerprint,'Scene assets changed. Start a new render to avoid mixing different versions.');
 const checkpoint=path.join(root,row.key);
 await safe(root,checkpoint);
 if(!row.fingerprint&&await fs.pathExists(checkpoint)){
   check(!(await fs.readdir(checkpoint)).some(f=>/^frame-.*[.](png|exr)$/i.test(f)),
     'This older render has unverified cached frames. Queue a fresh render.');
 }
 row.fingerprint=fingerprint;
 check(pending.length<32,'Wait for some queued renders to finish.');
 const app=await findBlender();check(app,'Link Blender before queueing.');
 if(jobs.studio&&task==='resume'&&row.workerId&&['interrupted','failed','canceled'].includes(row.status)){
  await jobs.action({action:'resume',jobId:row.workerId});
  return summary(await read(row.key));
 }
 row.status='queued';row.redo=redo;delete row.message;
 if(jobs.studio){
  delete row.workerId;
  for(const k of ['progress','total','filePath','folder','device','review'])delete row[k];
  row.workerToken=randomUUID();
  await write(row);
  const worker=await jobs.studio({key:row.key,projectId:row.projectId,token:row.workerToken,
    settings:options,redo,total:options.end-options.start+1});
  row.workerId=worker.id;
  await write(row);
  return summary(row);
 }
 await write(row);
 const item={key:row.key,failed:async e=>{row.status='failed';row.message=e.code?'Check render storage.':e.message;await write(row);},execute:async()=>{
  while(jobs.busy()||require('./studioDynamics').busy()||require('./studioGeneration').busy()){if(item.stop)return;await delay();}
  if(item.stop)return;
  row.status='running';await write(row);
  if(item.stop)return;
  const shot=validate((await read(row.key,true)).snapshot);
  if(item.stop)return;
  check(await dependencies(shot)===row.fingerprint,'Scene files changed while waiting. Queue a fresh render.');
  if(item.stop)return;
  item.jobId=jobs.start(app,{studio:shot,settings:options,checkpoint,redo}).id;
  let result;
  do{await delay();result=jobs.status();check(result.id===item.jobId,'Render status changed. Resume the saved frames.');}while(jobs.busy()||['running','canceling','publishing'].includes(result.status));
  Object.assign(row,{status:result.status,message:result.message,filePath:result.filePath,folder:result.folder,review:result.review,device:result.device});
  if(result.status==='completed'){
   if(redo?.frames&&row.review){
    row.review.requested=redo.frames.length;
    row.review.previousIssues=row.previousIssues;
    row.message='Reviewed '+row.review.checked+' frames after repair. '+row.review.issues+' still flagged.';
   }
   delete row.redo;delete row.previousIssues;
  }
  await write(row);
 }};
 pending.push(item);const result=summary(row);pump();return result;
}
module.exports={dependencies,autoPreview,previewEngine,quality,production};
