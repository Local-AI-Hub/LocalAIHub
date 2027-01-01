const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {audioTrack,positions}=require('../shared/editorTimeline.cjs');
const clock=require('../shared/editorClock.cjs');
const options={errorMessage:'Could not read the audio. Choose an accessible local audio file.'};
const input=file=>['-protocol_whitelist','file,pipe','-i',file];
const wav=['-c:a','pcm_f32le','-rf64','auto'];
async function probe(file,audioStream=0){
  if(typeof file!=='string'||!path.isAbsolute(file)||/^[/\\]{2}/.test(file)||!/\.(wav|flac|aiff?|mp3|mp4|mov|aac|ogg|opus|m4a|webm|mkv|wma)$/i.test(file))throw Error(options.errorMessage);
  const data=await runCommand(resolveFfprobePath(),['-v','error','-protocol_whitelist','file,pipe','-select_streams','a:'+audioStream,
    '-show_entries','stream=duration_ts,time_base,channels,sample_rate,duration:format=duration','-of','json',file],options);
  const meta=JSON.parse(data.stdout),s=meta.streams?.[0];
  if(!s?.channels||!Number(s.sample_rate))throw Error(options.errorMessage);
  const rate=Number(s.sample_rate),[n,d]=String(s.time_base).split('/').map(Number);
  const samples=Math.round((s.duration_ts*n/d||Number(s.duration)||Number(meta.format?.duration))*rate);
  if(!Number.isSafeInteger(samples)||samples<=0)throw Error('Could not establish the source duration.');
  return {rate,channels:s.channels,samples};
}
async function plan(t,{clipId,repairRange}){
  const track=t?.tracks.find(tr=>audioTrack(tr.kind)&&tr.clips.some(c=>c.id===clipId));
  if(!track)throw Error('Select a narration, music or effects clip to repair.');
  const {c,at}=positions(track,t).find(p=>p.c.id===clipId);
  const fps=t.settings?.fps||30,source=await probe(c.filePath,c.audioStream);
  const sample=f=>Math.round(f*source.rate/fps);
  let start=0,end=source.samples;
  if(repairRange!=null){
    const {startFrame:a,endFrame:b}=repairRange;
    if(c.loop||!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<=a||b>c.frames)
      throw Error('Choose a nonempty frame range within a non-looping audio clip.');
    start=sample(c.inFrame+a);end=sample(c.inFrame+b);
    if(end>source.samples&&b===c.frames&&end-source.samples<=Math.ceil(source.rate/fps))end=source.samples;
    if(start>=end||end>source.samples)throw Error('The selection extends beyond the available audio.');
  }
  return {c,track,placement:{clipId,inFrame:c.inFrame,frames:c.frames,at,timebase:clock.text(fps),source,
    repairRange,startSample:start,endSample:end},fps};
}
async function exportCopy(t,args,folder,signal){
  const {c,placement:p}=await plan(t,args);
  const filter=p.repairRange?['-af','atrim=start_sample='+p.startSample+':end_sample='+p.endSample+',asetpts=PTS-STARTPTS']:[];
  const file=path.join(folder,'working.wav');
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin',...input(c.filePath),'-map','0:a:'+(c.audioStream??0),...filter,...wav,file],
    {signal,errorMessage:'Could not copy this audio source. Check its format and free space.'});
  const copy=await probe(file);
  if(copy.rate!==p.source.rate||copy.channels!==p.source.channels||p.repairRange&&copy.samples!==p.endSample-p.startSample)
    throw Error('The working copy did not preserve the selected audio format or length.');
  await fs.writeJson(path.join(folder,'placement.json'),p,{spaces:2});
  return p;
}
async function take(t,args,root){
  const {c,track,placement:p,fps}=await plan(t,args);
  if(track.locked)throw Error('Unlock this audio track before switching takes.');
  const file=args.filePath,prior=c.takes||[],switching=prior.some(v=>v.filePath===file);
  if(typeof file!=='string'||file.toLowerCase()===c.filePath.toLowerCase())throw Error('Choose a separate edited export.');
  if(switching&&p.repairRange)throw Error('Switch saved takes using the full source.');
  const selected=prior.find(v=>v.filePath===file)?.audioStream;
  const edited=await probe(file,selected),original=p.source,expected=p.endSample-p.startSample;
  const deltaSeconds=edited.samples/edited.rate-expected/original.rate;
  let issue='';
  if(!switching&&(original.channels!==edited.channels||original.rate!==edited.rate))issue='Export using the original sample rate and channel count.';
  else if(p.repairRange&&edited.samples!==expected)issue='The selection must have exactly '+expected+' samples per channel. Keep its original length.';
  else if(!p.repairRange&&!c.loop&&Math.round(edited.samples*fps/edited.rate)<c.inFrame+c.frames)issue='The take ends before the current trim.';
  else if(!switching&&prior.length>=16)issue='This clip already has 16 alternate takes.';
  const review={placement:p,edited,expected,deltaSeconds,issue,switching};
  if(args.action==='reviewAudioTake')return review;
  if(issue)throw Error(issue);
  let target=file;
  if(!switching){
    const dir=path.join(root,'editor-assets','audio-takes');
    await assertNoReparsePointTraversal(root,dir);
    await fs.ensureDir(dir);
    target=path.join(dir,randomUUID()+'.wav');
    const command=['-v','error','-nostdin',...input(file)];
    if(p.repairRange){
      // Stitch at source sample boundaries. The clip's timeline trim and automation stay untouched.
      command.push(...input(c.filePath),'-filter_complex',
        '[1:a:'+(c.audioStream??0)+']aformat=sample_fmts=fltp,asplit[left][right];[left]atrim=end_sample='+p.startSample+',asetpts=N/SR/TB[l];'+
        '[right]atrim=start_sample='+p.endSample+',asetpts=N/SR/TB[r];'+
        '[0:a:0]aformat=sample_fmts=fltp,asetpts=N/SR/TB[edit];[l][edit][r]concat=n=3:v=0:a=1[out]','-map','[out]');
    }else command.push('-map','0:a:0');
    try{
      await runCommand(resolveFfmpegPath(),[...command,...wav,target],{errorMessage:'Could not save the repaired take. Check audio format and disk space.'});
      const saved=await probe(target);
      if(saved.rate!==original.rate||saved.channels!==original.channels||p.repairRange&&saved.samples!==original.samples)
        throw Error('The repaired take changed the source timing or format.');
    }catch(e){await fs.remove(target);throw e;}
  }
  c.takes=[{filePath:c.filePath,...c.audioStream!=null?{audioStream:c.audioStream}:{}},...prior.filter(x=>x.filePath!==file)];
  c.filePath=target;
  if(selected==null)delete c.audioStream;else c.audioStream=selected;
  return review;
}
module.exports={probe,exportCopy,take};
