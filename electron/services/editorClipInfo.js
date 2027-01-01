const path=require('path');
const fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {pathToFileURL}=require('url');
const {getAppPaths}=require('./configService');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
async function clipInfo({filePath,audioStream=0},paths=getAppPaths){
  if(typeof filePath!=='string'||!path.isAbsolute(filePath)||/^[/\\]{2}/.test(filePath)||!(/\.(png|jpg|jpeg|gif|webp|avif|bmp|tiff?|mxf|mp4|m4v|mkv|webm|avi|mov|wmv|mpe?g|wav|mp3|m4a|aac|ogg|opus|flac|aiff?|wma)$/i).test(filePath))throw Error('Choose a local media clip.');
  const opts={timeoutMs:60000,errorMessage:'Could not read the selected media clip.'};
  const meta=await runCommand(resolveFfprobePath(),['-v','error','-protocol_whitelist','file,pipe','-show_entries','stream=index,codec_name,codec_type,pix_fmt,bits_per_raw_sample,color_space,color_primaries,color_range,color_transfer,width,height,avg_frame_rate,r_frame_rate,nb_frames,start_time,time_base,duration,duration_ts,sample_rate,channels:stream_tags=language,title:stream_side_data=rotation:format=duration','-of','json',filePath],opts);
  const data=JSON.parse(meta.stdout);
  const audio=data.streams.some(s=>s.codec_type==='audio');
  const frames=Math.max(1,Math.round((Number(data.format.duration)||5)*30));
  const peaks=[];
  if(!Number.isInteger(audioStream)||audioStream<0||audioStream>63||audioStream&&audioStream>=data.streams.filter(s=>s.codec_type==='audio').length)throw Error('Choose an available audio stream.');
  if(audio){
    const dir=path.join(paths().tempRoot,'editor-waveforms');
    await fs.ensureDir(dir);
    const out=path.join(dir,randomUUID()+'.pcm');
    try{
      const rate=Math.max(8,Math.min(4000,Math.floor(2400000/(frames/30))));
      await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe','-i',filePath,'-vn','-map','0:a:'+audioStream,'-af','aeval=abs(val(0))','-ar',String(rate),'-ac','1','-f','s16le',out],opts);
      const bytes=await fs.readFile(out);
      const step=Math.max(1,Math.ceil(bytes.length/2/1000));
      for(let start=0;start<bytes.length;start+=step*2){
        let peak=0;
        for(let i=start;i<Math.min(bytes.length,start+step*2);i+=2)peak=Math.max(peak,Math.abs(bytes.readInt16LE(i)));
        peaks.push(peak/32768);
      }
    }finally{await fs.remove(out);}
  }
  const v=data.streams.find(s=>s.codec_type==='video');
  if(v)v.duration=await require('./videoTiming').presentationDuration(filePath,v,data.format?.duration,resolveFfprobePath());
  const rotate=Math.abs(Number(v?.side_data_list?.find(s=>s.rotation!=null)?.rotation)||0)%180===90;
  return {audioStream,variableRate:!!v&&await require('./videoTiming').detect(filePath,v,resolveFfprobePath()),durationSeconds:Number(data.format.duration)||null,nativeFrameRate:v?.avg_frame_rate==="0/0"?v?.r_frame_rate:v?.avg_frame_rate,streams:data.streams,width:rotate?v?.height:v?.width,height:rotate?v?.width:v?.height,url:pathToFileURL(filePath).href,frames,audio,peaks};
}
module.exports={clipInfo};