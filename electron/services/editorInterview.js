const path=require('path');
const fs=require('fs-extra');
const {randomUUID,createHash}=require('crypto');
const {pathToFileURL}=require('url');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const clock=require('../shared/editorClock.cjs');
const {match}=require('./interviewSync');
const {duration,neutral}=require('../shared/editorTimeline.cjs');

function asset(media,id,kind){
  const item=media.find(a=>a.id===id);
  if(!item||item.missing||item.kind!==kind)throw Error('Select available '+kind+' media from the project bin.');
  return item;
}
async function probe(item,fps){
  const out=await runCommand(resolveFfprobePath(),['-v','error','-protocol_whitelist','file,pipe','-show_entries',
    'stream=codec_type,duration,sample_rate,avg_frame_rate,r_frame_rate,nb_frames,start_time:stream_tags=timecode:format=duration:format_tags=timecode,time_reference','-of','json',item.filePath],
    {errorMessage:'Could not read interview source timing.'});
  const data=JSON.parse(out.stdout),stream=data.streams.find(s=>s.codec_type===item.kind);
  if(stream?.codec_type==='video')stream.duration=await require('./videoTiming').presentationDuration(item.filePath,stream,data.format?.duration,resolveFfprobePath());
  const frames=require('../shared/sourceFrames.cjs').streamFrames(stream,Number(data.format?.duration),fps);
  if(!stream||!Number.isSafeInteger(frames)||frames<1)throw Error('Choose media with a readable duration.');
  const tags=data.format?.tags||{};
  const code=stream.tags?.timecode||tags.timecode||data.streams.find(s=>s.tags?.timecode)?.tags.timecode;
  const [n,d]=String(stream.avg_frame_rate).split('/').map(Number);
  return {frames,code,rate:n/d,bwf:tags.time_reference!=null&&stream.sample_rate?Number(tags.time_reference)/Number(stream.sample_rate):null,
    audio:data.streams.some(s=>s.codec_type==='audio')};
}
async function sources(args,media,fps){
  const items=[asset(media,args.cameraA,'video'),asset(media,args.cameraB,'video'),asset(media,args.recorder,'audio')];
  if(items[0].id===items[1].id)throw Error('Select two different camera sources.');
  const meta=await Promise.all(items.map(i=>probe(i,fps)));
  return {items,meta,lengths:meta.map(m=>m.frames)};
}
async function align(args,media,fps,temp){
  const {items,meta,lengths}=await sources(args,media,fps);
  let matches;
  if(args.method==='timecode'){
    const drop=!!(args.codeA||meta[0].code)?.includes(';');
    const day=clock.decode(drop?'24:00:00;00':'24:00:00:00',fps,drop);
    const starts=meta.map((m,i)=>{
      const manual=[args.codeA,args.codeB,args.codeRecorder][i];
      if(!manual&&i===2&&Number.isFinite(m.bwf)){
        if(!drop&&!Number.isInteger(fps))throw Error('Enter a matching non-drop recorder label for this fractional sequence.');
        return Math.round(m.bwf*fps);
      }
      if(!manual&&m.rate&&Math.abs(m.rate-fps)>.0001)throw Error('Enter matching sequence-rate timecodes for mixed frame rates.');
      const label=manual||m.code;
      if(!label)throw Error('No common timecode found. Enter start labels for all three sources or use waveform sync.');
      const start=clock.decode(label,fps,drop);
      if(start>=day)throw Error('Use start labels within a 24-hour day.');
      return start;
    });
    matches=starts.slice(0,2).map(n=>({offset:((n-starts[2]+day*1.5)%day)-day/2,reliable:true,confidence:null}));
  }else if(args.method==='waveform'){
    await fs.ensureDir(temp);
    const dir=await fs.mkdtemp(path.join(temp,'interview-'));
    try{
      const audio=[];
      for(const [i,item] of items.entries()){
        if(!meta[i].audio){audio.push(null);continue;}
        const out=path.join(dir,i+'.raw');
        await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe','-i',item.filePath,
          '-t','300','-map','0:a:0','-ac','1','-ar','8000','-f','s16le',out],
          {timeoutMs:120000,errorMessage:'Could not read scratch audio. Use timecode or manual offsets.'});
        audio.push(await fs.readFile(out));
      }
      matches=audio.slice(0,2).map(a=>match(audio[2],a,fps));
    }finally{await fs.remove(dir);}
  }else if(args.method==='manual'){
    matches=[0,1].map(()=>({offset:0,confidence:null,reliable:false}));
  }else throw Error('Choose waveform, timecode or manual alignment.');
  return {lengths,fps,a:matches[0],b:matches[1],method:args.method};
}

async function alignMany(args,media,fps,temp){
  const ids=args.cameras;
  if(!Array.isArray(ids)||ids.length<2||ids.length>12||new Set(ids).size!==ids.length)throw Error('Choose 2 to 12 different cameras.');
  const items=[asset(media,args.recorder,'audio'),...ids.map(id=>asset(media,id,'video'))];
  const meta=[];
  for(const item of items)meta.push(await probe(item,fps));
  const cameras=[];
  if(args.method==='timecode'){
    const labels=items.map((_,i)=>args.codes?.[i]||meta[i].code);
    const drop=labels.find(Boolean)?.includes(';')||false;
    const day=clock.decode(drop?'24:00:00;00':'24:00:00:00',fps,drop);
    const starts=labels.map((v,i)=>{
      if(!v&&!i&&Number.isFinite(meta[i].bwf)&&(drop||Number.isInteger(fps)))return Math.round(meta[i].bwf*fps);
      if(!v||!args.codes?.[i]&&meta[i].rate&&Math.abs(meta[i].rate-fps)>.0001)throw Error('Provide matching timecodes for recorder and all cameras.');
      const n=clock.decode(v,fps,drop);
      if(n>=day)throw Error('Use timecodes inside one day.');
      return n;
    });
    for(const n of starts.slice(1))cameras.push({offset:Math.round(((n-starts[0]+1.5*day)%day)-day/2),speed:1,reliable:true,driftAccepted:false});
  }else if(args.method==='waveform'){
    await fs.ensureDir(temp);
    const dir=await fs.mkdtemp(path.join(temp,'sync-'));
    try{
      let master;
      for(const [i,item] of items.entries()){
        let bytes;
        if(meta[i].audio){
          const out=path.join(dir,'audio.raw');
          await runCommand(resolveFfmpegPath(),['-v','error','-y','-nostdin','-protocol_whitelist','file,pipe','-i',item.filePath,'-t','300','-map','0:a:0','-ac','1','-ar','8000','-f','s16le',out],{timeoutMs:120000,errorMessage:'Cannot decode sync audio.'});
          bytes=await fs.readFile(out);
        }
        if(!i)master=bytes;
        else cameras.push(require('./interviewSync').drift(master,bytes,fps));
      }
    }finally{await fs.remove(dir);}
  }else throw Error('Use timecode or waveform alignment.');
  const tracks=[];
  if(cameras.every(v=>v.reliable)){
    const lead=Math.max(0,...cameras.map(v=>-v.offset));
    tracks.push({kind:'narration',id:randomUUID(),name:'Continuous recorder',clips:[{id:randomUUID(),filePath:items[0].filePath,at:lead,inFrame:0,frames:meta[0].frames}]});
    for(const [i,v] of cameras.entries()){
      const frames=Math.floor(meta[i+1].frames/v.speed);
      tracks.push({id:randomUUID(),kind:'picture',name:'Camera '+(i+1),audioMute:true,angleCuts:[{frame:0,visible:i===0}],
        clips:[{id:randomUUID(),filePath:items[i+1].filePath,at:lead+v.offset,inFrame:0,frames,...(v.driftAccepted?{speed:v.speed}:{})}]});
    }
  }
  return {cameras,tracks,fps,method:args.method};
}
async function append(t,op,media){
  const picture=t.tracks[0],fps=t.settings?.fps||30;
  if(picture.locked)throw Error('Unlock the picture track before appending the interview.');
  const {items,lengths}=await sources(op,media,fps);
  const {offsetA:a,offsetB:b}=op;
  if(![a,b].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=clock.limit(fps)))throw Error('Enter two signed camera offsets in whole sequence frames.');
  const start=Math.max(0,a,b),frames=Math.min(lengths[0]+a,lengths[1]+b,lengths[2])-start;
  if(frames<1)throw Error('These sources do not overlap at the chosen offsets.');
  const at=duration(t);
  if(at+frames>clock.limit(fps))throw Error('The interview would exceed two hours.');
  const gap=at-picture.clips.reduce((sum,c)=>sum+c.frames,0);
  if(gap>0)picture.clips.push({id:randomUUID(),gap:true,filePath:null,inFrame:0,frames:gap,start:neutral,end:neutral});
  const c={id:randomUUID(),filePath:items[0].filePath,inFrame:start-a,frames,start:neutral,end:neutral,
    multicam:{angle:'A',other:{filePath:items[1].filePath},delta:a-b}};
  picture.clips.push(c);
  let narration=t.tracks.find(tr=>tr.kind==='narration'&&!tr.locked&&!tr.clips.length&&!tr.mute);
  if(!narration){
    narration={kind:'narration',name:'Interview recorder',id:randomUUID(),clips:[]};
    t.tracks.push(narration);
  }
  const master={id:randomUUID(),filePath:items[2].filePath,frames,inFrame:start,at,syncId:c.id,syncOffset:0};
  narration.clips.push(master);
  return [picture.id,c.id,narration.id,master.id];
}
function switchAngle(t,op){
  const tr=t.tracks[0],pos=require('../shared/editorTimeline.cjs').positions(tr).find(({at,c})=>op.frame>=at&&op.frame<at+c.frames);
  if(tr.locked||!Number.isInteger(op.frame)||!pos?.c.multicam||!['A','B'].includes(op.angle))
    throw Error('Choose an interview frame on the unlocked picture track and angle A or B.');
  const c=pos.c;
  if(c.multicam.angle===op.angle)return [];
  const parts=op.frame===pos.at?[c]:require('../shared/editorOperations.cjs').splitClip(tr,pos,op.frame,randomUUID());
  const tail=parts.at(-1),m=tail.multicam;
  parts[parts.length-1]={...tail,filePath:m.other.filePath,inFrame:tail.inFrame+m.delta,
    multicam:{angle:op.angle,other:{filePath:tail.filePath},delta:-m.delta}};
  tr.clips.splice(tr.clips.indexOf(c),1,...parts);
  return [tr.id,...parts.map(p=>p.id)];
}
async function proxy(args,media,root,id){
  const item=asset(media,args.assetId,'video');
  const dir=path.join(root,'source-proxies',id);
  await assertNoReparsePointTraversal(root,dir);
  await fs.ensureDir(dir);
  const stat=await fs.stat(item.filePath);
  const key=createHash('sha256').update(JSON.stringify([item.filePath,stat.size,stat.mtimeMs])).digest('hex');
  const file=path.join(dir,key+'.mp4');
  await assertNoReparsePointTraversal(root,file);
  if(args.action==='removeProxy')await fs.remove(file);
  if(args.action==='buildProxy'&&!await fs.pathExists(file)){
    const temp=path.join(dir,randomUUID()+'.mp4');
    try{
      await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe','-i',item.filePath,
        '-map','0:v:0','-an','-vf',"scale=w='min(960,iw)':h='min(540,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-fps_mode','passthrough','-c:v','libx264','-g','12','-preset','veryfast','-crf','22','-pix_fmt','yuv420p','-movflags','+faststart',temp],
        {errorMessage:'Could not create the source proxy. Check the video and free disk space.'});
      await fs.rename(temp,file);
    }finally{await fs.remove(temp);}
  }
  return {assetId:item.id,url:await fs.pathExists(file)?pathToFileURL(file).href:null};
}
async function checkConform(t){
  const fps=t.settings?.fps||30;
  const needed=new Map();
  const include=(file,n)=>needed.set(file,Math.max(needed.get(file)||0,n));
  for(const c of t.tracks[0].clips){
    if(!c.multicam&&!c.compound)continue;
    include(c.filePath,c.inFrame+c.frames);
    if(c.multicam)include(c.multicam.other.filePath,c.inFrame+c.multicam.delta+c.frames);
  }
  for(const [filePath,frames] of needed){
    if(!await fs.pathExists(filePath))continue;
    const meta=await probe({filePath,kind:'video'},fps);
    if(meta.frames<frames)throw Error('The replacement is too short for the interview or compound trims. Relink the full original.');
  }
}
module.exports={alignMany,align,append,switchAngle,proxy,checkConform};
