const {promisify}=require('util');
const exec=promisify(require('child_process').execFile);
const limit=4096;
const round=n=>Math.round(n*1e6)/1e6;
const positive=n=>Number.isFinite(n)&&n>0;
function videoDuration(stream,format){
  const tag=stream?.tags?.DURATION?.match(/^(\d+):(\d+):([\d.]+)$/);
  const span=Number(stream?.duration);
  const start=Number(stream?.start_time)||0;
  const end=positive(span)?span+start:tag?3600*Number(tag[1])+60*Number(tag[2])+Number(tag[3]):Number(format?.duration);
  return Math.min(end,positive(Number(format?.duration))?Number(format.duration):Infinity);
}
function interval(stream,packets,complete,format){
  const pts=packets.filter(p=>p.stream_index===stream.index&&+p.size>0&&Number.isFinite(+p.pts_time)).sort((a,b)=>a.pts_time-b.pts_time);
  if(!pts.length)throw Error('Missing timestamps');
  const first=+pts[0].pts_time,last=+pts.at(-1).pts_time;
  const deltas=pts.slice(1).map((p,i)=>round(p.pts_time-pts[i].pts_time));
  const sorted=deltas.filter(x=>x>0).sort((a,b)=>a-b);
  const typical=sorted[Math.floor(sorted.length/2)];
  const tail=+pts.at(-1).duration_time||typical;
  const end=complete&&positive(tail)?round(last+tail):videoDuration(stream,format);
  if(!positive(end-first))throw Error('Invalid stream length');
  const result={timeBase:stream.time_base,firstPts:first,lastPts:complete?last:null,endSeconds:end,
    durationSeconds:round(end-first),samplePackets:pts.length,complete};
  if(stream.codec_type==='video'){
    if(!positive(typical))throw Error('Missing video frames');
    Object.assign(result,{measuredFps:round((pts.length-1)/(last-first)),
      duplicatePts:deltas.filter(x=>x===0).length,
      estimatedMissing:deltas.reduce((n,x)=>n+Math.max(0,Math.round(x/typical)-1),0),
      longestGapSeconds:sorted.at(-1)});
  }
  return result;
}
async function probe(file,meta={},resolve=require('./mediaCompositionService').resolveFfprobePath){
  const {stdout,stderr}=await exec(resolve(),['-v','error','-threads','1','-protocol_whitelist','file',
    '-format_whitelist','matroska,webm,wav,mov','-read_intervals','%+#'+limit,
    '-show_entries','format=duration,start_time:stream=index,codec_type,start_time,duration,time_base:stream_tags=DURATION:packet=stream_index,pts_time,duration_time,size',
    '-of','json',file],{timeout:8000,windowsHide:true,maxBuffer:3*1024*1024});
  const {streams,format,packets}=JSON.parse(stdout);
  let durationSeconds=Number(format?.duration);
  if(stderr.trim()||!packets?.length)throw Error('Invalid recording');
  const timing={source:'ffprobe',warnings:[]};
  for(const s of streams)if(['video','audio'].includes(s.codec_type)){
    timing[s.codec_type]=interval(s,packets,packets.length<limit,format);
  }
  const {video,audio,warnings}=timing;
  if((!video&&!audio)||(meta.codecs?.video&&!video)||(meta.codecs?.audio&&!audio))throw Error('Missing stream');
  const end=Math.max(video?.endSeconds||0,audio?.endSeconds||0);
  if(packets.length<limit&&positive(end)){
    if(!positive(durationSeconds))durationSeconds=end;
    if(durationSeconds-end>Math.max(.5,Math.abs(Number(format?.start_time)||0)+.1))throw Error('Incomplete stream');
  }
  if(!positive(durationSeconds))throw Error('Unknown duration');
  if(video){
    if(video.estimatedMissing)warnings.push('Frame timing gaps suggest missing video frames.');
    if(video.duplicatePts)warnings.push('Some video frames have duplicate timestamps.');
    if(video.longestGapSeconds>.5)warnings.push('A long frame gap may look like a freeze.');
    if(audio&&audio.endSeconds-video.endSeconds>.1)warnings.push('Audio continues after the last video frame.');
    if(!video.complete)warnings.push('Frame timing is sampled from the beginning of this long take.');
  }
  return {durationSeconds,timing,...(video?{measuredFps:video.measuredFps,videoEndSeconds:video.endSeconds}:{})};
}
async function finalized(recording,stopped,status,dependencies={}){
  const elapsed=(stopped.getTime()-Date.parse(recording.metadata.startedAt))/1000;
  const base={durationSeconds:null,wallDurationSeconds:Number.isFinite(elapsed)?Math.max(0,elapsed):null};
  if(status!=='completed')return base;
  try{
    const result=await (dependencies.probeRecording||probe)(recording.outputPath,recording.metadata,dependencies.resolveFfprobePath);
    if(!positive(result.durationSeconds))throw Error();
    const log=recording.stderr||'';
    for(const key of ['dup','drop']){
      const count=Number([...log.matchAll(new RegExp('\\b'+key+'=\\s*(\\d+)','g'))].at(-1)?.[1]);
      if(count&&result.timing?.video){
        result.timing.video[key==='dup'?'encoderDuplicates':'encoderDrops']=count;
        result.timing.warnings.push(count+(key==='dup'?' repeated frames reported by the encoder.':' dropped frames reported by the encoder.'));
      }
    }
    return {...base,...result};
  }catch{
    return {...base,status:'interrupted',errorSummary:'The saved media could not be verified. The original was kept. Check playback before using this take.'};
  }
}
module.exports={probe,finalized,videoDuration};
