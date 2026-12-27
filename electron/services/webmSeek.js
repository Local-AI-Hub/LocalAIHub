const fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');

async function probe(file,count=false){
  const {stdout}=await runCommand(resolveFfprobePath(),['-v','error','-protocol_whitelist','file,pipe',
    ...(count?['-count_packets']:[]),'-show_entries','format=duration:stream=codec_type,codec_name,nb_read_packets','-of','json',file],
    {timeoutMs:120000,errorMessage:'Could not check the recording.'});
  return JSON.parse(stdout);
}

// Only called after MediaRecorder closes a clean, non-canceled recording.
// Stage alongside the original so replacement is a single same-volume rename.
async function indexWebm(file){
  const temp=file+'.'+randomUUID()+'.tmp';
  try{
    const info=await probe(file);
    if(Number(info.format?.duration)>0)return false;
    const original=await probe(file,true);
    const ff=args=>runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-xerror','-protocol_whitelist','file,pipe',...args],
      {timeoutMs:180000,errorMessage:'Could not index the recording.'});
    await ff(['-i',file,'-map','0','-c','copy','-f','webm',temp]);
    const result=await probe(temp,true),seconds=Number(result.format?.duration);
    const fingerprint=data=>data.streams.map(s=>[s.codec_type,s.codec_name,s.nb_read_packets]);
    if(!(seconds>0)||!original.streams.length||original.streams.some(s=>!(+s.nb_read_packets>0))||
      JSON.stringify(fingerprint(original))!==JSON.stringify(fingerprint(result)))return false;
    const video=result.streams.some(s=>s.codec_type==='video');
    const {stdout}=await ff(['-ss',String(seconds/2),'-i',temp,'-map',video?'0:v:0':'0:a:0','-frames:'+ (video?'v':'a'),'1','-f','framemd5','-']);
    if(!/^0,\s/m.test(stdout))return false;
    await fs.rename(temp,file);
    return true;
  }finally{await fs.remove(temp).catch(()=>{});}
}
module.exports={indexWebm};
