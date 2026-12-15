const fs=require('fs-extra');
const path=require('path');
const {randomUUID,createHash}=require('crypto');
const {pathToFileURL}=require('url');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
const {runCommand}=require('./commandService');
const captions=require('../shared/editorCaptions.cjs');
const {find}=require('../shared/dialogue.cjs');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function signature(file){
  const s=await fs.stat(file);
  return hash([file,s.size,s.mtimeMs,s.ctimeMs,s.ino]);
}
async function analyze(asset,d,tmp,signal,resolveTool){
  const threshold=d.threshold??0.3;
  if(!Number.isFinite(threshold)||threshold<=0||threshold>1)throw Error('Choose a cut threshold above zero and up to one.');
  const input=['-protocol_whitelist','file,pipe','-i',asset.filePath];
  const options={signal,errorMessage:'Could not index this video. Check the source and free disk space.'};
  const meta=JSON.parse((await runCommand(resolveFfprobePath(),['-v','error',...input,'-show_entries',
    'stream=codec_type,duration,avg_frame_rate:format=duration','-of','json'],options)).stdout);
  const video=meta.streams.find(s=>s.codec_type==='video'),audio=meta.streams.some(s=>s.codec_type==='audio');
  const duration=Number(video?.duration)||Number(meta.format.duration);
  if(!video||!(duration>0&&duration<=7200))throw Error('Choose a readable video up to two hours long.');
  // Select and photograph the very same decoded frame. No keyframe seeking.
  const filter="setpts=PTS-STARTPTS,settb=AVTB,scale=192:108:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p,select='eq(n,0)+gte(scene,"+threshold+")',showinfo=checksum=0";
  const times=[];
  let tail='';
  await runCommand(resolveFfmpegPath(),['-nostdin','-hide_banner','-nostats',...input,'-map','0:v:0','-vf',filter,
    '-fps_mode','vfr','-frames:v','2001','-q:v','5',path.join(tmp,'%05d.jpg')],{
    ...options,outputTailLimit:4096,onStderr(chunk){
      const lines=(tail+chunk).split(/\r?\n/);tail=lines.pop();
      for(const line of lines){
        const m=line.match(/Parsed_showinfo.*\bn:\s*\d+.*pts:\s*(-?\d+)\s/);
        if(m)times.push(Number(m[1])/1000000);
      }
    }});
  if(!times.length||times.some((v,i)=>!Number.isFinite(v)||v>=duration||(i&&v<=times[i-1])))
    throw Error('Could not determine shot times for this video.');
  if(times.length>2000)throw Error('More than 2,000 shots detected. Raise the cut threshold.');
  const shots=[];
  for(const [i,start] of times.entries()){
    signal.throwIfAborted();
    const jpeg=await fs.readFile(path.join(tmp,String(i+1).padStart(5,'0')+'.jpg'),'base64');
    shots.push({start,end:times[i+1]??duration,jpeg});
  }
  let cues=[];
  if(d.transcript){
    cues=captions.importTrack(d.transcript,randomUUID).cues;
  }else if(d.whisper&&audio){
    const tool=await resolveTool('whisper');
    if(!tool)throw Error('Install Whisper or index without speech recognition.');
    const result=await require('./whisperService').transcribeWithWhisper(tool,
      {audioPath:asset.filePath,model:d.model,allowSilence:true,signal,whisperOptions:{word_timestamps:true}});
    if(result.segments?.length)cues=captions.importTrack(result,randomUUID).cues;
  }
  return {shots,cues,audio,threshold,duration,rate:video.avg_frame_rate};
}
function create(){
  const jobs=new Map();
  return async function footage(doc,args,{projectsRoot:root,tempRoot},resolveTool){
    const d=args.footage||{},key=args.projectId;
    if(d.mode==='cancel'){
      const job=jobs.get(key);
      job?.abort();return {canceled:!!job};
    }
    if(!doc.timelineRecipe)throw Error('Open a video timeline to log footage.');
    const videos=(await require('./editorAssets').inspect(doc)).filter(a=>a.kind==='video'&&!a.missing);
    const asset=videos.find(a=>a.id===args.assetId);
    if(!asset&&d.mode!=='search')throw Error('Choose an available video in the media bin.');
    const dir=path.join(root,'editor-assets','footage');
    await assertNoReparsePointTraversal(root,dir);
    const cache=a=>path.join(dir,hash([key,a.id])+'.json');
    const read=async a=>{
      await assertNoReparsePointTraversal(root,cache(a));
      const log=await fs.readJson(cache(a),{throws:false}).catch(()=>null);
      if(!log||log.signature!==await signature(a.filePath))return null;
      // Never use frame numbers from a sheet opened at another sequence rate.
      return {...log,token:hash([log.token,fps])};
    };
    const fps=doc.sequence.settings?.fps||30;
    const range=({start,end})=>({start,end,inFrame:Math.round(start*fps),endFrame:Math.round(end*fps)});
    const offset=Number.isSafeInteger(d.offset)&&d.offset>0?d.offset:0;
    if(d.mode==='search'){
      if(!String(d.query||'').trim())throw Error('Enter a phrase to search.');
      const hits=[];
      for(const a of videos){
        const log=await read(a);
        if(!log)continue;
        for(const hit of find(log.cues,d.query)){
          const index=log.shots.findIndex(s=>s.start<=hit.start&&s.end>hit.start);
          if(index>=0)hits.push({assetId:a.id,index,text:hit.text,...range(hit),shot:range(log.shots[index]),token:log.token});
        }
      }
      return {total:hits.length,hits:hits.slice(offset,offset+24)};
    }
    let log;
    if(d.mode==='index'){
      if(jobs.has(key))throw Error('Finish or cancel the current footage scan first.');
      const controller=new AbortController(),signal=controller.signal;
      jobs.set(key,controller);
      let tmp;
      try{
        const before=await signature(asset.filePath);
        await fs.ensureDir(dir);
        tmp=await fs.mkdtemp(path.join(dir,'scan-'));
        log={signature:before,token:randomUUID(),...await analyze(asset,d,tmp,signal,resolveTool)};
        await fs.writeJson(path.join(tmp,'index.json'),log);
        if(before!==await signature(asset.filePath))throw Error('The source changed during indexing. Scan again.');
        await assertNoReparsePointTraversal(root,cache(asset));
        signal.throwIfAborted();
        await fs.rename(path.join(tmp,'index.json'),cache(asset));
        log.token=hash([log.token,fps]);
      }catch(e){if(signal.aborted)throw Error('Footage indexing canceled.');throw e;}
      finally{jobs.delete(key);if(tmp)await fs.remove(tmp);}
    }else log=await read(asset);
    if(!log||d.token&&d.token!==log.token)throw Error('This footage has not been indexed or has changed. Scan it again.');
    if(['insert','preview'].includes(d.mode)){
      const {inFrame,endFrame}=d;
      if(d.token!==log.token||!Number.isInteger(inFrame)||!Number.isInteger(endFrame)||inFrame<0||endFrame<=inFrame||endFrame>Math.round(log.duration*fps))
        throw Error('Choose a valid source interval from the current contact sheet.');
      if(d.mode==='preview'){
        if(jobs.has(key))throw Error('Wait for the current footage job to finish.');
        const controller=new AbortController();
        jobs.set(key,controller);
        const folder=path.join(tempRoot,'footage-previews'),target=path.join(folder,randomUUID()+'.mp4');
        try{
          await assertNoReparsePointTraversal(tempRoot,folder);
          await fs.ensureDir(folder);
          const seconds=Math.min(30,(endFrame-inFrame)/fps);
          await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-ss',String(inFrame/fps),
            '-protocol_whitelist','file,pipe','-i',asset.filePath,'-t',String(seconds),'-map','0:v:0','-map','0:a:0?',
            '-vf','scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2','-pix_fmt','yuv420p',
            '-c:v','libx264','-preset','veryfast','-c:a','aac',target],
            {signal:controller.signal,errorMessage:'Could not preview this footage.'});
          const files=await Promise.all((await fs.readdir(folder)).filter(n=>/^[a-f0-9-]{36}\.mp4$/.test(n))
            .map(async n=>({n,time:(await fs.stat(path.join(folder,n))).mtimeMs})));
          for(const f of files.sort((a,b)=>b.time-a.time).slice(16))await fs.unlink(path.join(folder,f.n)).catch(()=>{});
          return {url:pathToFileURL(target).href,filePath:target,seconds};
        }catch(e){await fs.remove(target);throw e;}
        finally{jobs.delete(key);}
      }
      return {operation:{kind:'placeAsset',assetId:asset.id,trackId:doc.sequence.tracks[0].id,inFrame,frames:endFrame-inFrame}};
    }
    if(!['index','sheet'].includes(d.mode))throw Error('Choose a footage logging action.');
    return {assetId:asset.id,token:log.token,url:pathToFileURL(asset.filePath).href,fps,rate:log.rate,duration:log.duration,
      audio:log.audio,cues:log.cues.length,total:log.shots.length,threshold:log.threshold,
      shots:log.shots.slice(offset,offset+12).map((s,i)=>({...range(s),index:offset+i,
        thumbnail:'data:image/jpeg;base64,'+s.jpeg}))};
  };
}
module.exports={create};

