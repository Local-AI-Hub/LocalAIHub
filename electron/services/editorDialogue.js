const fs=require('fs-extra');
const path=require('path');
const {randomUUID:id}=require('crypto');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath}=require('./mediaCompositionService');
const timeline=require('../shared/editorTimeline.cjs');
const captions=require('../shared/editorCaptions.cjs');
const {find,shift}=require('../shared/dialogue.cjs');
const {probe,exportCopy}=require('./audioRepair');

function context(t,clipId){
  const track=t.tracks.find(tr=>tr.kind==='narration'&&tr.clips.some(c=>c.id===clipId));
  if(!track)throw Error('Select a narration clip for dialogue editing.');
  const fps=t.settings?.fps||30,positions=timeline.positions(track,t);
  const {c,at}=positions.find(p=>p.c.id===clipId);
  const first=at/fps,last=(at+c.frames)/fps;
  const cues=(t.captions?.cues||[]).filter(q=>q.start>=first-.000001&&q.end<=last+.000001);
  return {c,at,first,last,fps,cues,positions,track};
}
const input=file=>['-protocol_whitelist','file,pipe','-i',file];
async function render(c,file,target,rate,channels,left,right,fades,takeSamples,tempo){
  const command=['-v','error','-nostdin',...input(c.filePath)];
  const graph=[],parts=[];
  const format='aresample='+rate+',aformat=sample_fmts=fltp:channel_layouts='+(channels===1?'mono':'stereo');
  if(left){
    graph.push('[0:a:'+(c.audioStream??0)+']'+format+',atrim=end_sample='+left+',asetpts=N/SR/TB[a]');
    parts.push('[a]');
  }
  if(file){
    command.push(...input(file));
    graph.push('[1:a:0]'+format+(tempo===1?'':',atempo='+tempo)+',apad,atrim=end_sample='+takeSamples+',asetpts=N/SR/TB[b]');
    parts.push('[b]');
  }
  if(right!=null){
    graph.push('[0:a:'+(c.audioStream??0)+']'+format+',atrim=start_sample='+right+',asetpts=N/SR/TB[c]');
    parts.push('[c]');
  }
  let head=parts.shift();
  for(const [i,next] of parts.entries()){
    const fade=fades[i],out='[mix'+i+']';
    graph.push(head+next+(fade?'acrossfade=ns='+fade:'concat=n=2:v=0:a=1')+out);
    head=out;
  }
  await runCommand(resolveFfmpegPath(),[...command,'-filter_complex',graph.join(';'),'-map',head,
    '-c:a','pcm_f32le','-rf64','auto',target],{errorMessage:'Could not join the dialogue. Check the recording and free disk space.'});
}
async function task(recipe,args,paths,resolveTool,adapters={}){
  const t=recipe.timeline,d=args.dialogue||{},mode=d.mode;
  if(!t)throw Error('Open a video timeline first.');
  const {c,at,first,last,fps,cues,positions,track}=context(t,args.clipId);
  if(mode==='search')return {matches:find(cues,String(d.query||'')),decisions:(t.dialogueEdits||[]).filter(e=>e.clipId===c.id)};
  if(c.loop)throw Error('Turn off looping before editing dialogue.');
  if(track.locked)throw Error('Unlock the narration track first.');
  const root=paths.projectsRoot,dir=path.join(root,'editor-assets','dialogue');
  await assertNoReparsePointTraversal(root,dir);
  await fs.ensureDir(dir);
  const transcribe=async file=>{
    const tool=await resolveTool('whisper');
    if(!tool)throw Error('Install Whisper or import timed captions instead.');
    const result=await (adapters.transcribe||require('./whisperService').transcribeWithWhisper)(tool,
      {audioPath:file,model:d.model,whisperOptions:{word_timestamps:true}});
    return captions.importTrack(result,id).cues;
  };
  if(mode==='transcribe'){
    const tmp=await fs.mkdtemp(path.join(dir,'speech-'));
    try{
      await exportCopy(t,{clipId:c.id,repairRange:{startFrame:0,endFrame:c.frames}},tmp);
      const lines=await transcribe(path.join(tmp,'working.wav'));
      const keep=(t.captions?.cues||[]).filter(q=>q.end<=first||q.start>=last);
      if(keep.length+cues.length!==(t.captions?.cues.length||0))throw Error('Split any captions spanning the clip boundary before transcribing.');
      const incoming=lines.map(q=>shift(q,first)).filter(q=>q.start<last).map(q=>({...q,end:Math.min(q.end,last),
        words:q.words.filter(w=>w.start<last).map(w=>({...w,end:Math.min(last,w.end)}))}));
      if(!incoming.length)throw Error('No speech was detected within this clip.');
      t.captions=captions.validate({id:t.captions?.id||id(),style:t.captions?.style,cues:[...keep,...incoming]});
      return {commit:true};
    }finally{await fs.remove(tmp);}
  }
  const cue=cues.find(q=>q.id===d.cueId);
  if(!cue)throw Error('Choose a caption entirely inside this narration clip.');
  const text=String(d.text??cue.text).trim();
  if(mode==='generate'){
    if(d.consent!==true||!args.filePath)throw Error('Confirm permission to use the selected reference voice.');
    if(!text||text.length>4000)throw Error('Enter a line of up to 4,000 characters.');
    await probe(args.filePath);
    const tool=await resolveTool('chatterbox-tts');
    if(!tool)throw Error('Install Chatterbox or use a recording instead.');
    const work=await fs.mkdtemp(path.join(dir,'line-'));
    const out=await (adapters.generate||require('./localAudioService').generateAudioWithLocalAudioTool)(tool,{
      runDirectories:{artifactsDir:work},prompt:text,referenceAudioPath:args.filePath,allowCpuFallback:true,
      referenceVoiceConsentAcknowledged:true,nodeLabel:'Dialogue line'});
    return {filePath:out.destinationPath};
  }
  if(!['review','apply'].includes(mode)||!['remove','replace'].includes(d.operation))throw Error('Choose a dialogue edit and review or apply it.');
  const replace=d.operation==='replace',file=replace?args.filePath:null;
  if(replace&&(!file||!text||text.length>4000))throw Error('Choose a replacement recording and enter its caption.');
  if(positions.some(p=>p.c!==c&&p.at<at+c.frames&&p.at+p.c.frames>at))throw Error('Move overlapping narration to another track before editing.');
  const original=await probe(c.filePath,c.audioStream),rate=original.rate;
  if(original.channels>2)throw Error('Select a mono or stereo narration clip.');
  const from=d.from??0,to=d.to??cue.words.length,partial=d.from!=null||d.to!=null;
  if(partial&&(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<=from||to>cue.words.length))throw Error('Choose a valid range of timed words.');
  const start=partial?cue.words[from].start:cue.start,end=partial?cue.words[to-1].end:cue.end;
  if(start<first-.000001||end>last+.000001||end<=start)throw Error('Check the selected word times.');
  const left=Math.max(0,Math.round((start-first+c.inFrame/fps)*rate));
  const right=Math.min(original.samples,Math.round((end-first+c.inFrame/fps)*rate));
  if(right<=left)throw Error('The selection is outside the audio source.');
  const edited=file?await probe(file):null;
  const rawLength=edited?Math.round(edited.samples*rate/edited.rate):0;
  const ms=d.crossfadeMs??10;
  if(!Number.isFinite(ms)||ms<0||ms>500)throw Error('Use a crossfade of 0 to 500 milliseconds.');
  // Only crossfade audible joins. Keep unused source handles intact for later trims.
  const hasLeft=left>0&&start>first+.000001,hasRight=right<original.samples&&end<last-.000001;
  const fade=Math.round(ms*rate/1000);
  const fadeIn=hasLeft&&(replace||hasRight)?fade:0,fadeOut=replace&&hasRight?fade:0;
  const timing=d.timing??'ripple';
  const fit=timing==='fit';
  if(!['fit','ripple'].includes(timing)||fit&&!replace)throw Error('Choose ripple for cuts or fit for a replacement.');
  if(edited?.channels>2)throw Error('Use a mono or stereo replacement recording.');
  const length=fit?right-left+fadeIn+fadeOut:rawLength;
  const tempo=fit?rawLength/length:1;
  if(tempo<.5||tempo>2)throw Error('Choose a closer take for slot fit (0.5 to 2 times speed) or review a ripple edit.');
  const fades=replace?[...(left?[fadeIn]:[]),...(right<original.samples?[fadeOut]:[])]:[fadeIn];
  if(fadeIn>Math.min(left,Math.round((start-first)*rate))||
     (replace?fadeOut:fadeIn)>Math.min(original.samples-right,Math.round((last-end)*rate))||
     (replace&&length<fadeIn+fadeOut))throw Error('Shorten the crossfade to fit the audible clip.');
  const delta=(length-(right-left)-fadeIn-fadeOut)/rate;
  const frames=Math.round(c.frames+delta*fps),move=frames-c.frames;
  if(frames<1||last-first+delta<=0)throw Error('Keep at least one frame of speech or remove the clip instead.');
  const decision={clipId:c.id,timing,tempo,operation:d.operation,start,end,delta,crossfadeMs:fadeIn||fadeOut?ms:0,
    before:partial?cue.words.slice(from,to).map(w=>w.word.trim()).join(' '):cue.text,after:replace?text:''};
  const review={...decision,timing,tempo,recordingSeconds:rawLength/rate,markersUnchanged:true,otherTracksUnchanged:true,frames,moveFrames:move,sourceSeconds:end-start,replacementSeconds:length/rate,
    pictureUnchanged:true,extendsPicture:at+frames>t.tracks[0].clips.reduce((n,v)=>n+v.frames,0)};
  const all=t.captions.cues.filter(q=>q.id!==cue.id);
  if(all.some(q=>q.start<end&&q.end>start))throw Error('Resolve overlapping captions before editing this line.');
  const before=all.filter(q=>q.end<=start),after=all.filter(q=>q.start>=end)
    .map(q=>shift(q,q.start>=last?move/fps:delta));
  const later=[];
  const fragment=(dest,words,offset)=>{
    if(words.length)dest.push(shift({id:id(),start:words[0].start,end:words.at(-1).end,
      text:words.map(w=>w.word.trim()).join(' '),words},offset));
  };
  if(partial){fragment(before,cue.words.slice(0,from),0);fragment(after,cue.words.slice(to),delta);}
  // Divide overlaps at the fade midpoint so touching lines remain individually editable.
  const limit=(q,a,b)=>{
    const start=Math.max(a,q.start),end=Math.min(b,q.end);
    if(end<=start)throw Error('Shorten the crossfade so each caption stays visible.');
    return {...q,start,end,words:q.words.filter(w=>w.end>start&&w.start<end)
      .map(w=>({...w,start:Math.max(w.start,start),end:Math.min(w.end,end)}))};
  };
  const lineStart=start-fadeIn/rate,lineEnd=lineStart+length/rate;
  const a=fit?start:(start+lineStart)/2,b=fit?end:replace?(lineEnd+end+delta)/2:a;
  later.push(...before.map(q=>q.end>a?limit(q,0,a):q),...after.map(q=>q.start<b?limit(q,b,Infinity):q));
  if(replace){
    if(d.retimeWithWhisper&&mode==='apply'){
      const spoken=await transcribe(file);
      for(const q of spoken){
        const scale=v=>({...v,start:v.start/tempo,end:v.end/tempo});
        const moved=shift({...scale(q),words:q.words.map(scale)},lineStart);
        if(moved.start<b&&moved.end>a)later.push(limit(moved,a,b));
      }
      if(later.length===before.length+after.length)throw Error('No speech detected in the replacement. Enter the caption manually.');
    }else later.push({id:cue.id,text,start:a,end:b,words:[]});
  }
  // The audio edit is sample based, but the visible clip ends on a frame.
  const clipEnd=(at+frames)/fps;
  const downstream=new Set(all.filter(q=>q.start>=last).map(q=>q.id));
  t.captions=captions.validate({...t.captions,cues:later.map(q=>
    !downstream.has(q.id)&&q.end>clipEnd?limit(q,0,clipEnd):q)});
  const oldCues=new Map(cues.concat(all).map(q=>[q.id,q]));
  const changes=[];
  for(const q of t.captions.cues){
    const old=oldCues.get(q.id);
    oldCues.delete(q.id);
    if(!old||old.start!==q.start||old.end!==q.end||old.text!==q.text)
      changes.push({id:q.id,from:old?[old.start,old.end]:null,to:[q.start,q.end]});
  }
  for(const q of oldCues.values())changes.push({id:q.id,from:[q.start,q.end],to:null});
  review.cueCount=changes.length;review.cueChanges=changes.slice(0,100);
  review.narrationChanges=positions.filter(p=>move&&p.at>=at+c.frames).map(p=>({id:p.c.id,from:p.at,to:p.at+move}));
  review.whisperOnApply=!!(replace&&d.retimeWithWhisper);
  for(const p of positions)if(move&&p.at>=at+c.frames){
    p.c.at+=move;
    if(p.c.syncId)p.c.syncOffset=(p.c.syncOffset||0)+move;
  }
  if(c.gainKeys&&!fit){
    const a=Math.round((start-first)*fps),b=Math.round((end-first)*fps);
    const keys=c.gainKeys.filter(k=>k.frame<a||k.frame>=b).map(k=>({...k,frame:k.frame>=b?k.frame+move:k.frame}));
    c.gainKeys=Array.from(new Map(keys.filter(k=>k.frame>=0&&k.frame<frames).map(k=>[k.frame,k])).values()).sort((a,b)=>a.frame-b.frame);
  }
  c.frames=frames;
  for(const k of ['fadeIn','fadeOut'])if(c[k])c[k]=Math.min(frames,c[k]);
  delete c.takes;
  t.dialogueEdits=[...(t.dialogueEdits||[]),decision];
  const duration=timeline.duration(timeline.validate(t));
  if(recipe.delivery?.endFrame>duration){
    recipe.delivery.endFrame=duration;
    recipe.delivery.startFrame=Math.min(recipe.delivery.startFrame||0,duration-1);
  }
  review.delivery=recipe.delivery;
  if(mode==='review')return review;
  const target=path.join(dir,id()+'.wav');
  try{
    await render(c,file,target,rate,original.channels,left,right===original.samples?null:right,fades,length,tempo);
    c.filePath=target;delete c.audioStream;
    return {commit:true,target};
  }catch(e){await fs.remove(target);throw e;}
}
module.exports={task};
