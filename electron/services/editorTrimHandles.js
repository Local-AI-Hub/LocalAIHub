const {runCommand}=require('./commandService');
const {sourceFrames,consumed}=require('../shared/sourceFrames.cjs');
const {resolveFfprobePath,probeVideoFile}=require('./mediaCompositionService');

async function checkSourceHandles(before,after,source,existingOnly=false){
  const old=new Map(before.tracks.flatMap(t=>t.clips).map(c=>[c.id,c]));
  const durations=new Map(),fps=after.settings?.fps||30;
  for(const tr of after.tracks)for(const clip of tr.clips){
    if(clip.nestedId||clip.gap||clip.loop||tr.kind==='title')continue;
    const prev=old.get(clip.id);
    if(existingOnly&&!prev)continue;
    if(prev&&(before.settings?.fps||30)===fps&&JSON.stringify(prev.fx?.ramp)===JSON.stringify(clip.fx?.ramp)&&prev.audioStream===clip.audioStream&&prev.speed===clip.speed&&prev.freeze===clip.freeze&&prev.inFrame===clip.inFrame&&prev.frames===clip.frames&&prev.filePath===clip.filePath)continue;
    const file=clip.filePath||source;
    if(/\.(png|jpe?g|bmp|gif|tiff?|webp|avif)$/i.test(file))continue;
    const audio=['music','effects','narration'].includes(tr.kind),key=(audio?'a:'+(clip.audioStream??0)+':':'v:')+file;
    if(!durations.has(key)){
      if(!audio)durations.set(key,sourceFrames(await probeVideoFile(file),fps));
      else {
      const out=await runCommand(resolveFfprobePath(),['-v','error','-protocol_whitelist','file,pipe','-select_streams',audio?'a:'+(clip.audioStream??0):'v:0','-show_entries','stream=duration:format=duration','-of','json',file],{errorMessage:'Could not verify available source frames.'});
      const data=JSON.parse(out.stdout);
      if(!data.streams?.length)throw Error('The file has no compatible stream for this track.');
      const seconds=Number(data.streams[0].duration)||Number(data.format?.duration);
      if(!(seconds>0))throw Error('Could not determine the available source duration.');
      durations.set(key,sourceFrames({durationSeconds:seconds},fps));
      }
    }
    if(clip.inFrame+consumed(clip)>durations.get(key))throw Error('The edit needs more source frames than the file contains.');
  }
}
module.exports={checkSourceHandles};

