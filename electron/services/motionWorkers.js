const path=require('path'),fs=require('fs-extra'),{randomUUID}=require('crypto');
const {spawn}=require('child_process');
const {check,frame,last,seconds}=require('../shared/performance.cjs');
const {digest,uuid,live}=require('./workerJobs');
const {hash}=require('./externalQueue');
const safe=require('./pathSafetyService').assertNoReparsePointTraversal;
const resources=require('./workerResources'),sam=require('./samRuntime'),qa=require('./motionQA');
const performance=require('./performanceService');
const geometry=require('./captureGeometry'),solver=require('./samSolve');
const local=async file=>{
  check(typeof file==='string'&&path.isAbsolute(file)&&!/^[/\\]{2}/.test(file)&&!file.slice(2).includes(':')&&!file.split(/[\\/]/).includes('..'),'Choose a local file without traversal.');
  await safe(path.parse(file).root,file);
};
async function atomic(file,data){
  const tmp=file+'.'+randomUUID();
  await fs.writeFile(tmp,JSON.stringify(data),{flag:'wx',flush:true});
  await fs.rename(tmp,file);
}
async function read(file,max=1024*1024){
  check((await fs.stat(file)).size<=max,'Worker data exceeds the expected size.');
  return fs.readJson(file);
}
function run(exe,args,cwd,env,signal,onLine,message){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{cwd,env,windowsHide:true,stdio:['ignore','pipe','ignore']});
    const control=new AbortController();
    const stop=()=>control.abort();
    signal.addEventListener('abort',stop,{once:true});
    resources.monitor(child,control.signal);
    let error,pending='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',data=>{
      if(error||signal.aborted)return;
      const lines=(pending+data).split(/\r?\n/);pending=lines.pop();
      try{
        check(pending.length<131072,'Oversized worker response.');
        for(const line of lines)onLine(line);
      }catch(e){error=e;stop();}
    });
    child.once('error',()=>{error=Error(message);});
    child.once('close',code=>{
      signal.removeEventListener('abort',stop);
      if(error||signal.aborted||code!==0)reject(error||Error(message));else resolve();
    });
  });
}
function valid(r){
  if(['no person','multiple people','no pose','invalid projection'].includes(r?.missing))return true;
  return Number.isFinite(r?.score)&&r.score>=0&&r.score<=1&&['xy','xyz'].every(k=>Array.isArray(r[k])&&r[k].length===70&&
    r[k].every(v=>Array.isArray(v)&&v.length===k.length&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<10000)));
}
async function chunks(root,key,count){
  check(/^[a-f0-9]{64}$/.test(key),'Invalid tracking key.');
  const dir=path.join(root,'observations',key);
  await safe(root,dir);await fs.ensureDir(dir);
  const file=i=>path.join(dir,String(i).padStart(6,'0')+'.json');
  const rows=[],needed=new Set();
  for(let i=0;i<count;i++){
    await safe(root,file(i));
    try{
      const entry=await read(file(i),65536);
      if(entry.key===key&&entry.index===i&&entry.hash===digest([key,i,entry.row])&&valid(entry.row)){
        rows[i]=entry.row;continue;
      }
    }catch{}
    needed.add(i);
  }
  return {rows,needed,accept(i,row){
    check(needed.has(i)&&valid(row),'Unexpected or incomplete tracking frame.');
    const tmp=file(i)+'.'+randomUUID()+'.part';
    fs.writeFileSync(tmp,JSON.stringify({key,index:i,row,hash:digest([key,i,row])}),{flag:'wx',flush:true});
    fs.renameSync(tmp,file(i));rows[i]=row;needed.delete(i);
  }};
}
function cameraSpec(ref,c={}){
  const {width,height}=ref;
  const axis=c.fovAxis??'horizontal',pixels=axis==='horizontal'?width:height;
  const focal=c.fov==null ? .78*Math.max(width,height):pixels/(2*Math.tan(c.fov*Math.PI/360));
  check(['vertical','horizontal'].includes(axis)&&Number.isFinite(focal)&&focal>0,'Use a vertical or horizontal camera FOV.');
  return {...c,width,height,estimateFov:c.fov==null,fovAxis:axis,fov:c.fov??Math.atan(pixels/(2*focal))*360/Math.PI,focal};
}
function validateCapture(scene,args){
  const {body:b,frame:start,end}=args;
  check(args.revision===scene.revision&&scene.objects.some(o=>o.id===args.objectId&&o.clip===-1),'Use a current pose-mode actor and revision.');
  check(frame(start)&&frame(end)&&end>=start&&end-start<600,'Choose 1 to 600 editable performance frames.');
  check(['capture','stereo'].includes(b.motion)&&(!b.cameras||Array.isArray(b.cameras)&&b.cameras.length===(b.motion==='stereo'?2:1)),'Select one fixed camera or two synchronized views.');
  check(b.motion!=='stereo'||b.cameras?.length===2,'Supply two camera descriptions.');
  check(!b.face?.capture&&!b.hands?.some?.(h=>h.capture),'Keep separate MediaPipe capture layers outside SAM tracking.');
  check(!b.movingCamera&&!b.crop,'Use fixed cameras and the uncropped frame for SAM.');
  for(const [k,min,max] of [['heightMeters',.3,3],['baselineMeters',.1,30],['confidence',.05,1],['smoothing',0,.95],['maxGap',0,30],['scale',.01,10],['tolerance',.001,1],['floorMeters',-100,100],['yaw',-720,720]])
    check(b[k]===undefined||Number.isFinite(b[k])&&b[k]>=min&&b[k]<=max,'Check SAM '+k+'.');
  for(const k of ['trackHands','plant','level','clearance','selfCalibrate'])check(b[k]===undefined||typeof b[k]==='boolean','Use a switch for '+k+'.');
}
async function recordings(scene,args){
  validateCapture(scene,args);
  const b=args.body,refs=[],cams=[];
  for(const c of b.cameras||[{}]){
    const ref=c.filePath?{...await performance.link(await checked(c.filePath)),start:args.frame,inSeconds:c.inSeconds??0}:scene.reference&&{...scene.reference};
    check(ref&&Number.isFinite(ref.inSeconds)&&ref.inSeconds>=0,'Link each recording and check the in-points.');
    await local(ref.filePath);
    check(await performance.stamp(ref.filePath)===ref.version,'A take changed. Relink it.');
    check(ref.width*ref.height<=34000000,'Use a recording up to 8K.');
    refs.push(ref);cams.push(cameraSpec(ref,c));
  }
  let alignment;
  if(refs.length===2){
    if(b.clapSync){
      check(['audio',true,'clap','hands'].includes(b.clapSync),'Choose audio or visual clap sync.');
      alignment=(await geometry.sync(refs,b.clapSync==='hands',b.clapSync==='clap'))[0].alignment;
    }
    if(b.selfCalibrate)check(b.baselineMeters||b.heightMeters,'Enter measured camera separation or subject height.');
    else cams.forEach(require('./bodyCapture').camera);
  }
  for(const r of refs)check(args.frame>=r.start&&args.end<=last(r,scene.fps),'Keep the full range inside each synchronized recording.');
  return {refs,cams,alignment};
}
async function checked(file){await local(file);return file;}
function environment(tmp,threads){
  const env=resources.env(process.env,threads);
  for(const k of Object.keys(env))if(/^(HF_|HUGGING|TORCH_|PYTHON|GITHUB_TOKEN)/i.test(k))delete env[k];
  return {...env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HOME:tmp,TORCH_HOME:tmp,XDG_CACHE_HOME:tmp,
    MPLCONFIGDIR:tmp,TEMP:tmp,TMP:tmp,CUDA_CACHE_PATH:tmp,MOMENTUM_ENABLED:'0',PYTHONDONTWRITEBYTECODE:'1'};
}
function trackingClock(){
  let previous;
  const intervals=[];
  return (remaining,now=performanceClock())=>{
    if(previous!==undefined&&now>previous){
      intervals.push(now-previous);
      if(intervals.length>9)intervals.shift();
    }
    previous=now;
    if(!remaining)return 0;
    if(intervals.length<3)return undefined;
    const sorted=[...intervals].sort((a,b)=>a-b);
    return sorted[Math.floor(sorted.length/2)]*remaining/1000;
  };
}
const performanceClock=()=>require('node:perf_hooks').performance.now();
async function track(ctx,request,tmp,root,script,ffmpeg){
  const {refs,cams,args,fps}=request,{body:b}=args;
  const {signal,progress,threads,identity:{stamps}}=ctx;
  const count=args.end-args.frame+1,total=count*refs.length;
  const caches=[],views=[],keys=[];
  for(const [index,r] of refs.entries()){
    const width=r.width,height=r.height,focal=cams[index].focal,inTime=seconds(r,args.frame,fps);
    const spec={index,width,height,focal,inTime,fps,count,threshold:.35,hands:b.trackHands!==false,mirror:!!r.mirror};
    const key=digest([spec,stamps.clips[index],stamps.model,stamps.tool,stamps.tracker]);
    const cache=await chunks(root,key,count);
    keys.push(key);caches.push(cache);
    const filter='fps='+fps+':start_time=0:round=up:eof_action=pass,'+(r.mirror?'hflip,':'')+'scale='+width+':'+height;
    views.push({...spec,needed:[...cache.needed],decoder:[ffmpeg,'-v','error','-nostdin','-threads','1','-filter_threads','1',
      '-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,avi','-ss',inTime.toFixed(8),'-noaccurate_seek','-i',r.filePath,
      '-an','-vf',filter,'-frames:v',String(count),'-threads','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']});
  }
  const remaining=caches.reduce((n,c)=>n+c.needed.size,0),reused=total-remaining;
  let completed=reused;
  const runtime=remaining||b.selfCalibrate?await sam.linked():null,env=environment(tmp,Math.max(1,threads-1));
  if(remaining){
    const file=path.join(tmp,'tracking.json');
    await atomic(file,{views,runtime,pins:sam.pins(),cooldown:resources.cooldown()});
    progress({completed,total,checkpoint:{keys},message:resources.samMemory()+'Loading verified local SAM model. Reused '+reused+' frames.'});
    const eta=trackingClock();
    await run(runtime.python,['-I','-B','-S',script,file],tmp,env,signal,line=>{
      const [index,i,row]=JSON.parse(line);
      check(Number.isInteger(index)&&caches[index],'Unexpected camera index.');
      caches[index].accept(i,row);completed++;
      progress({completed,total,etaSeconds:eta(total-completed),
        message:'SAM camera '+(index+1)+' · '+completed+' / '+total+(row.missing?' · '+row.missing:'')});
    },'SAM tracking stopped. Check CUDA, memory, pinned runtime and clip decoding. Verified observations were kept.');
  }
  check(caches.every(c=>!c.needed.size),'Tracking ended early. Resume to fill missing frames.');
  progress({completed,total,etaSeconds:0,message:'Solving cameras, support and joint motion.',checkpoint:{keys}});
  const observations=caches.map(c=>c.rows);
  if(!observations.some(rows=>rows.some(r=>r.xyz)))throw Error('No single person detected. Check framing and visibility.');
  let calibration;
  if(cams.length===2&&b.selfCalibrate){
    calibration=await geometry.calibrate(solver.calibration(observations),cams,{...b,baselineMeters:b.baselineMeters??1},{python:runtime.python,site:runtime.site,env,fps,signal});
    cams.forEach((c,i)=>Object.assign(c,calibration.cameras[i]));
    if(!b.baselineMeters)calibration.baseline=null;
  }
  signal.throwIfAborted();
  const solved=solver.solve(observations,cams,{...b,start:args.frame},fps,calibration?.secondViewOffsetFrames);
  Object.assign(solved.stats,{alignment:request.alignment,keys,reused,calibration,sourceSeconds:views.map(v=>v.inTime),focalPixels:views.map(v=>v.focal),
    missingObservations:observations.map(v=>v.flatMap((r,i)=>r.missing?[{frame:args.frame+i,reason:r.missing}]:[]))});
  return {...solved,signal};
}

function create({paths,worker,ffmpeg,discover}){
  const base=()=>path.join(paths().runtimesRoot,'motion-jobs');
  const script=name=>path.join(path.dirname(worker),name);
  async function location(id,suffix){
    check(typeof id==='string'&&uuid.test(id),'Choose a valid motion ID.');
    const file=path.join(base(),id+suffix);
    await safe(paths().runtimesRoot,file);
    return file;
  }
  const sceneFor=async args=>{
    const scene=await require('./studioService').studio({action:'open',projectId:args.projectId});
    validateCapture(scene,args);return scene;
  };
  const ref=input=>input.planId||input.selectionId;
  async function request(input){
    const record=await read(await location(ref(input),'.request.json'));
    check(record.hash===digest(record.data)&&record.data.revision===input.revision,'Motion request changed. Start a fresh job.');
    return record.data;
  }
  async function fingerprints(input){
    const data=await request(input);
    if(input.planId){
      const scene=await sceneFor(data.args);
      const clips=[];
      for(const r of data.refs)clips.push(await hash(await checked(r.filePath)));
      const actor=scene.objects.find(o=>o.id===data.args.objectId);
      const assets=await require('./studioPipeline').dependencies({objects:[actor]});
      return {inputs:digest([scene.id,scene.revision,actor,assets,clips]),clips,settings:digest(data),
        calibrator:digest([await hash(script('stereo.py')),await hash(script('sam_stereo.py'))]),tracker:await hash(script('sam_track.py')),tool:await hash(ffmpeg()),model:digest(sam.pins()),
        solver:digest(await Promise.all(['./samSolve','./bodyDirector','./captureGeometry','./audioAlignment','../shared/character.cjs','./motionWorkers'].map(k=>hash(require.resolve(k)))))};
    }
    const app=await discover();
    check(app&&app.exe===data.exe,'Relink the inspected Blender version.');
    return {inputs:await hash(await checked(data.source)),settings:digest(data),tool:await hash(app.exe),
      solver:digest([await hash(worker),await hash(script('motion_probe.py')),await hash(require.resolve('./motionQA'))])};
  }
  async function execute(ctx){
    const {input,id,signal,progress,check:recheck}=ctx,data=await request(input);
    const root=base(),tmp=await fs.mkdtemp(path.join(root,'.work-'));
    const filePath=await location(ref(input),'.result.json');
    let result,summary,total;
    try{
      if(input.planId){
        const observed=await track(ctx,data,tmp,root,script('sam_track.py'),ffmpeg());
        const scene=await sceneFor(data.args);
        result=await require('./bodyDirector').draft(scene,data.args,observed);
        result.planId=input.planId;
        total=observed.samples.length*data.refs.length;
        summary={planId:input.planId,keyCount:result.plan.keys.length,missing:observed.stats.missing.length,
          reused:observed.stats.reused,warnings:result.diagnostics.warnings.slice(0,8)};
      }else{
        total=data.spec.end-data.spec.start+1;
        const file=path.join(tmp,'job.json');
        await atomic(file,{source:data.source,motionProbe:data.spec,stamp:data.stamp});
        const app=await discover();
        check(app?.exe===data.exe,'Blender installation changed.');
        await run(app.exe,resources.args(['--background','--factory-startup','--disable-autoexec','--offline-mode',
          '--python-exit-code','1','--python',worker,'--',file]),tmp,environment(tmp,ctx.threads),signal,line=>{
            const m=/^HUB_QA (\d+)$/.exec(line);
            if(m)progress({completed:+m[1],total,message:'Evaluating animated bones and support.'});
          },'Blender could not evaluate motion. Check the actor, support, linked files and rig constraints.');
        result=qa.analyze(data.spec,await read(path.join(tmp,'probe.json'),64*1024*1024));
        summary={actor:data.spec.actor,status:result.status,issueCount:result.issueCount,gait:result.gait,
          actors:result.actors.map(a=>({actor:a.actor,issueCount:a.issueCount,suppressed:a.suppressed})),unavailable:result.unavailable.slice(0,40),issues:result.issues.slice(0,8)};
      }
      await recheck();signal.throwIfAborted();
      progress({completed:total,total,status:'publishing',message:'Saving verified motion output.'});
      const artifact={kind:input.planId?'motion':'report',filePath,sha256:digest(result),summary};
      await atomic(filePath,result);
      return {filePath,artifact,total,completed:total,message:input.planId?'Editable capture draft ready.':'Evaluated motion report ready.'};
    }finally{await fs.remove(tmp).catch(()=>{});}
  }
  const backend={fingerprints,run:execute,async verifyCheckpoint(input,cp){
    // A cursor is never trusted. Rebuild the exact frame inventory on every run.
    return !!input.planId&&Array.isArray(cp.keys)&&cp.keys.length===(await request(input)).refs.length&&cp.keys.every(k=>/^[a-f0-9]{64}$/.test(k));
  },async verifyArtifact(input,artifact){
    return artifact.filePath===await location(ref(input),'.result.json')&&await hash(artifact.filePath)===artifact.sha256;
  }};
  async function submit(store,args,selection){
    const capture=args.action!=='motionQA';
    const requestId=args.requestId||randomUUID();
    check(typeof requestId==='string'&&/^[\w.:-]{1,160}$/.test(requestId),'Use a short request ID.');
    const key=digest(['motion',requestId]).slice(0,32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
    const file=await location(key,'.request.json');
    await fs.ensureDir(base());
    let data;
    if(capture){
      const {projectId,revision,objectId,frame,end}=args;
      const body={motion:'capture',assist:true,breathing:0,...args.body,backend:'sam'};
      const a={projectId,revision,objectId,frame,end,body};
      const scene=await sceneFor(a);
      check((await sam.setup('status')).linked,'Link an individually authorized runtime in Capture setup first.');
      const actor=await require('./faceDirection').actor(scene,objectId);
      check(actor.rig.map?.hips!=null,'Map the hips before tracking.');
      data={args:a,fps:scene.fps,revision,...await recordings(scene,a)};
    }else{
      check(selection&&selection.id===args.selectionId,'Inspect the trusted Blender file before motion QA.');
      const stat=await fs.stat(await checked(selection.source));
      check(selection.signature===[stat.size,stat.mtimeMs,stat.ino].join(':'),'The Blender file changed. Inspect it again.');
      const problem=require('../agent/motionOptions.cjs').validate(args.qa,args.armature,args.start,args.end);
      check(!problem,problem);
      const spec=qa.prepare(selection,{...args.qa,actor:args.armature,scene:args.scene,start:args.start,end:args.end});
      data={revision:1,source:selection.source,exe:selection.exe,stamp:selection.dependencyStamp,spec};
    }
    const input=capture?{planId:key,revision:data.revision}:{selectionId:key,revision:1};
    const record={requestId,data,hash:digest(data)};
    check(JSON.stringify(record).length<250000,'Reduce the motion request size.');
    if(await fs.pathExists(file))check((await read(file)).hash===record.hash,'Request ID already used for different motion.');
    else{
      const tmp=file+'.'+randomUUID();
      await fs.writeJson(tmp,record,{flag:'wx'});
      try{await fs.link(tmp,file);}
      catch(e){if(e.code!=='EEXIST'||(await read(file)).hash!==record.hash)throw e;}
      finally{await fs.remove(tmp);}
    }
    return store.submit(capture?'capture':'motionQC',input,requestId);
  }
  async function draft(store,args){
    const planId=args.planId,revision=args.revision;
    const data=await request({planId,revision});
    check(data.args?.projectId===args.projectId&&data.args.objectId===args.objectId,'Select the original capture actor and revision.');
    const id=(await read(await location(planId,'.request.json'))).requestId;
    const job=await store.action({action:'inspect',requestId:id});
    check(job.status==='completed'&&job.planId===planId&&await backend.verifyArtifact({planId},job.artifact),'Finish the capture and verify the draft before use.');
    check(digest(await fingerprints({planId,revision}))===digest(job.identity.stamps),'Capture source or rig changed. Start a fresh draft.');
    return read(job.filePath,32*1024*1024);
  }
  async function page(store,{jobId,offset=0,limit=100}){
    check(Number.isSafeInteger(offset)&&offset>=0&&Number.isInteger(limit)&&limit>0&&limit<=250,'Read up to 250 findings at a time.');
    const job=await store.action({action:'status',jobId});
    check(job.engine==='motionQC'&&job.status==='completed'&&await backend.verifyArtifact(store.input(jobId),job.artifact),'Choose a completed motion report with unchanged contents.');
    const report=await read(job.filePath,32*1024*1024);
    const items=report.issues.slice(offset,offset+limit);
    return {total:report.issueCount,stored:report.issues.length,truncated:report.truncated,items,
      nextOffset:offset+items.length<report.issues.length?offset+items.length:null};
  }
  return {submit,draft,page,backends:{capture:{...backend,resources:()=>({memoryMB:4100,lock:'sam-tracking'})},motionQC:backend}};
}
async function wait(job,signal,progress){
  const call=require('./studioActions').workerJobs;
  let prior;
  try{
    while(live.has(job.status)){
      signal?.throwIfAborted();
      const message=job.message+' ('+job.completed+'/'+(job.total||'?')+') '+job.id;
      if(message!==prior){progress?.({message});prior=message;}
      await require('timers/promises').setTimeout(350,null,{signal});
      job=await call({action:'status',jobId:job.id});
    }
    check(job.status==='completed',job.message);
    return job;
  }finally{
    if(signal?.aborted)await call({action:'cancel',jobId:job.id}).catch(()=>{});
  }
}
module.exports={run,environment,trackingClock,create,wait,chunks,valid,cameraSpec};
