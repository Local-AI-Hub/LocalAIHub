const path=require('path'),fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {pathToFileURL}=require('url');
const {execFile}=require('child_process');
const {frame,seconds,last,reference,check}=require('../shared/performance.cjs');
const {studio}=require('./studioService');
const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');

function command(exe,args,input){
  return new Promise((resolve,reject)=>{
    const child=execFile(exe,args,{encoding:'buffer',windowsHide:true,timeout:20000,maxBuffer:5*1024*1024},(err,data)=>{
      if(err||!data?.length)reject(Error('Could not decode the selected reference or render. Check the video format and time range.'));
      else resolve(data);
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
  });
}
async function stamp(file){
  const info=await fs.stat(file).catch(()=>null);
  check(info?.isFile(),'Relink the missing performance video.');
  return info.size+'-'+info.mtimeMs;
}
async function link(filePath,prev){
  reference({filePath,start:0,inSeconds:0,mirror:false,duration:1,notes:[]});
  check(path.isAbsolute(filePath),'Choose a local video path.');
  const version=await stamp(filePath);
  const data=await command(resolveFfprobePath(),['-v','error','-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,avi',
    '-select_streams','v:0','-show_entries','stream=start_time,duration,width,height,avg_frame_rate:stream_tags=DURATION:stream_side_data=rotation:format=duration','-of','json',filePath]);
  const meta=JSON.parse(data),v=meta.streams?.[0];
  const duration=require('./recordingTiming').videoDuration(v,meta.format);
  check(v?.width&&duration>0&&duration<=7200,'Choose a video up to two hours long.');
  const rotate=Math.abs(v.side_data_list?.find(x=>Number.isFinite(x.rotation))?.rotation||0)%180===90;
  return {filePath,width:rotate?v.height:v.width,height:rotate?v.width:v.height,version,duration,rate:v.avg_frame_rate,start:prev?.start??0,inSeconds:prev?.inSeconds??0,mirror:prev?.mirror??false,notes:prev?.notes??[]};
}
async function jpeg(file,time,size,mirror=false){
  // Keep the picture active at the requested timestamp, even when the
  // reference rate differs from the scene or the playhead is on the last hold.
  const isStill=/\.png$/i.test(file);
  const filter=(isStill?'':'fps=1:start_time=0:round=up:eof_action=pass,')+(mirror?'hflip,':'')+'scale='+size+':'+size+':force_original_aspect_ratio=decrease,pad='+size+':'+size+':(ow-iw)/2:(oh-ih)/2,setsar=1';
  return command(resolveFfmpegPath(),['-v','error','-threads','2','-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,avi,image2,png_pipe',
    ...(isStill?[]:['-ss',time.toFixed(6),'-noaccurate_seek']),'-i',file,'-an','-vf',filter,'-frames:v','1','-q:v','3','-c:v','mjpeg','-f','image2pipe','pipe:1']);
}
async function images(scene,args){
  const r=scene.reference,f=args.frame??r.start;
  check(frame(f)&&f>=r.start&&f<=last(r,scene.fps),'Move the playhead into the linked take.');
  check(await stamp(r.filePath)===r.version,'The recording changed. Relink it before reviewing.');
  const compare=args.action==='compare',sheet=args.action==='sheet';
  const step=sheet?(args.step??Math.max(1,Math.round(scene.fps/4))):1;
  const count=sheet?(args.count??12):1;
  check(Number.isInteger(step)&&step>=1&&step<=10000&&Number.isInteger(count)&&count>=1&&count<=12,'Choose 1 to 12 samples and a positive frame step.');
  const size=compare?512:sheet?320:768,frames=[],parts=[];
  for(let i=0;i<count;i++){
    const n=f+i*step;
    if(n>last(r,scene.fps))break;
    const t=seconds(r,n,scene.fps);
    parts.push(await jpeg(r.filePath,t,size,r.mirror));
    frames.push({frame:n,seconds:t});
  }
  let render;
  if(compare){
    check(args.jobId,'Choose a completed Studio render.');
    const s=await require('./studioActions').action({action:'status',jobId:args.jobId});
    check(s.settings?.format!=='blend','Render an image or video to compare.');
    check(s.status==='completed'&&s.projectId===scene.id&&s.revision===scene.revision,'Render this revision before comparing.');
    const {start,end,format,fps}=s.settings;
    check(f>=start&&f<=end,'Choose a frame in the completed render.');
    const file=format==='sequence'?path.join(s.folder,'frame-'+String(f).padStart(7,'0')+'.png'):s.filePath;
    await assertNoReparsePointTraversal(require('./configService').getAppPaths().runtimesRoot,file);
    parts.push(await jpeg(file,format==='mp4'?(f-start)/fps:0,size));
    render=s.id;
  }
  const columns=Math.min(4,parts.length),rows=Math.ceil(parts.length/columns);
  const bytes=parts.length===1?parts[0]:await command(resolveFfmpegPath(),['-v','error','-f','image2pipe','-c:v','mjpeg','-i','pipe:0','-frames:v','1',
    '-vf','tile='+columns+'x'+rows+':nb_frames='+parts.length+':padding=2','-q:v','4','-c:v','mjpeg','-f','image2pipe','pipe:1'],Buffer.concat(parts));
  check(bytes.length<1450000,'Use fewer reference samples.');
  return {frames,revision:scene.revision,columns,rows,mirror:r.mirror,render,preview:{mimeType:'image/jpeg',data:bytes.toString('base64')}};
}
function plan(rig,args){
  const p=args.plan;
  check(p&&typeof p==='object','Supply a motion plan.');
  const directions=[...(rig.directions||[])];
  const index=directions.findIndex(d=>d.id===args.directionId);
  if(args.directionId)check(index>=0,'Choose an existing edit.');
  function resolve(key){
    const id=Object.hasOwn(rig.map||{},key)?rig.map[key]:key;
    check(/^(0|[1-9]\d*)$/.test(String(id)),'Map the requested joint role first.');
    return id;
  }
  check(Array.isArray(p.keys||[])&&Array.isArray(p.contacts||[]));
  const keys=(p.keys||[]).map(k=>{
    const rotations={};
    for(const [name,v] of Object.entries(k.rotations||{})){
      const id=resolve(name);
      check(!Object.hasOwn(rotations,id),'Specify each joint once per key.');
      rotations[id]=v;
    }
    return {frame:k.frame,rotations,...(k.weights!=null?{weights:k.weights}:{}),...(k.offset!=null?{offset:k.offset}:{})};
  });
  const direction={id:args.directionId||randomUUID(),name:p.name||'Directed motion',enabled:true,start:p.start,end:p.end,curve:p.curve||'smooth',keys,contacts:p.contacts||[]};
  if(p.cues!=null){
    require('../shared/performance.cjs').validateCues(p.cues,p.start,p.end);
    direction.cues=p.cues.map(({frame,shape,level})=>({frame,shape,level}));
  }
  if(index<0)directions.push(direction);else directions[index]=direction;
  return {rig:{...rig,directions},direction};
}
async function motion(scene,args,commit,observe){
  const o=scene.objects.find(v=>v.id===args.objectId);
  check(o&&['asset','skeleton'].includes(o.type)&&o.clip===-1,'Select a skinned model in pose mode.');
  const {model}=await require('./studioMedia').media(o.source);
  const solver=require('../shared/character.cjs').create(require('three'),model,o.rig?.skin??0);
  let rig=o.rig||{skin:0,map:solver.suggested},direction;
  if(args.action==='polish'){
    const plan=await require('./animationAction').sample(scene,o,rig,{start:args.frame,end:args.end,smoothing:args.smoothing??.35});
    return {revision:scene.revision,plan};
  }
  if(args.action==='capture'){
    solver.checkRig(rig);
    check(scene.reference&&await stamp(scene.reference.filePath)===scene.reference.version,'Link the current recording before capture.');
    const draft=await require('./motionCapture').capture(scene,o,solver,rig,args);
    const latest=await studio({action:'open',projectId:scene.id});
    check(latest.revision===scene.revision&&await stamp(scene.reference.filePath)===scene.reference.version,'Scene or recording changed during capture. Reload and try again.');
    return draft;
  }
  if(args.action==='direct'||args.plan)({rig,direction}=plan(rig,args));
  solver.checkRig(rig);
  const start=direction?.start??args.frame??0,end=direction?.end??args.end??start;
  check(frame(start)&&frame(end)&&end>=start&&end-start<600,'Review or direct 1 to 600 frames at a time.');
  const {world}=require('./characterService');
  const sampled=require('../shared/performance.cjs').compile(rig);
  const defaults=Object.create(null);
  if(observe)for(const node of model.nodes){
    const mesh=model.meshes?.[node.mesh];
    mesh?.extras?.targetNames?.forEach((name,i)=>{defaults[name]=node.weights?.[i]??mesh.weights?.[i]??0;});
  }
  const warnings=[];
  const active=f=>direction||rig.keys?.length||rig.layers?.some(l=>l.enabled&&l.start<=f&&l.end>=f)||
    rig.contacts?.some(c=>c.start<=f&&c.until>=f)||rig.directions?.some(d=>d.enabled&&d.start<=f&&d.end>=f);
  let peakJoint=null,peak=0,peakFrame=start,balance=0,previous,warningCount=0;
  for(let f=Math.max(0,start-1);f<=Math.min(99999,end+1);f++){
    if(f%20===0)await new Promise(resolve=>setImmediate(resolve));
    const pose=solver.solve(sampled,f,o.curve,world(scene,o,f));
    if(f>=start&&f<=end){
      observe?.(f,pose,previous,rig,defaults);
      for(const warning of pose.warnings){
        warningCount++;
        if(warnings.length<20)warnings.push({frame:f,warning});
      }
      if(pose.balance)balance=Math.max(balance,Math.hypot(...pose.balance));
    }
    if(previous&&f>=start&&f<=end){
      for(const side of ['leftFoot','rightFoot']){
        const id=rig.map?.[side];
        if(id==null)continue;
        const p=pose.transforms[id].position,q=previous[id].position;
        const drift=Math.hypot(p[0]-q[0],p[1]-q[1]);
        if(Math.max(p[2],q[2])<=.12&&drift>.025){
          warningCount++;
          if(warnings.length<20)warnings.push({frame:f,warning:side+' possible slide near ground ('+Math.round(drift*1000)+' mm)'});
        }
      }
    }
    if(previous&&f>start&&f<=end&&active(f)&&active(f-1))for(const [id,t] of Object.entries(pose.transforms)){
      const dot=t.rotation.reduce((s,x,i)=>s+x*previous[id].rotation[i],0);
      const angle=Math.acos(Math.min(1,Math.abs(dot)))*360/Math.PI;
      if(angle>45){
        warningCount++;
        if(warnings.length<20)warnings.push({frame:f,warning:'Joint '+id+' turns '+Math.round(angle)+' degrees in one frame'});
      }
      if(angle>peak){peak=angle;peakFrame=f;peakJoint=Number(id);}
    }
    previous=pose.transforms;
  }
  const report={start,end,warningCount,warnings,peakDegrees:peak,peakJoint,peakFrame,maxBalanceCorrection:balance};
  if(args.action==='check')return {revision:scene.revision,report};
  const result=await commit({op:'edit',id:o.id,patch:{rig}});
  return {revision:result.revision,directionId:direction.id,report};
}
async function action(args){
  const scene=await studio({action:'open',projectId:args.projectId});
  const r=scene.reference;
  if(args.revision!=null&&args.revision!==scene.revision)throw Error('The scene changed. Reload before editing.');
  async function commit(operation){
    check(args.revision===scene.revision,'Supply the current revision.');
    return studio({action:'update',projectId:scene.id,revision:scene.revision,operations:[operation]});
  }
  if(args.action==='draft'&&args.planId)return require('./studioActions').motionDraft(args);
  if(['body','capture'].includes(args.action)&&(args.backend==='sam'||args.body?.backend==='sam')){
    check(args.mode!=='face','Choose MediaPipe for face capture.');
    return require('./studioActions').motion({...args,body:{smoothing:args.smoothing,crop:args.crop,...args.body}});
  }
  if(args.action==='body')return require('./bodyDirector').draft(scene,args);
  if(args.action==='place')return require('./bodyDirector').place(scene,args);
  if(['direct','check','capture','polish'].includes(args.action))return motion(scene,args,commit);
  if(args.action==='link'){
    const next=await link(args.filePath,args.keep?r:null);
    reference(next);
    return commit({op:'scene',patch:{reference:next}});
  }
  check(r,'Link a performance recording first.');
  if(['frame','sheet','compare'].includes(args.action))return images(scene,args);
  if(args.action==='source'){
    check(await stamp(r.filePath)===r.version,'Relink the changed recording.');
    return {url:pathToFileURL(r.filePath).href};
  }
  let next={...r};
  if(args.action==='unlink')next=null;
  else if(args.action==='sync'){
    for(const k of ['start','inSeconds','mirror'])if(args[k]!=null)next[k]=args[k];
  }else if(args.action==='note'){
    const notes=r.notes.filter(n=>n.id!==args.noteId);
    if(args.noteId)check(notes.length<r.notes.length,'Note not found.');
    if(!args.remove)notes.push({id:args.noteId||randomUUID(),frame:args.frame,end:args.end??args.frame,kind:args.kind||'beat',text:args.text});
    next.notes=notes.sort((a,b)=>a.frame-b.frame);
  }else throw Error('Choose a reference operation.');
  reference(next);
  return commit({op:'scene',patch:{reference:next}});
}
module.exports={action,plan,stamp,link,motion,review:(scene,o,start,end,observe)=>motion(scene,{action:'check',objectId:o.id,frame:start,end},null,observe)};

require('./storageOperations').protect(module.exports, ['action']);
