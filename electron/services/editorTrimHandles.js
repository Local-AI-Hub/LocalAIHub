const {runCommand}=require('./commandService');
const {resolveFfprobePath}=require('./mediaCompositionService');

async function checkSourceHandles(before,after,source){
  const old=new Map(before.tracks.flatMap(t=>t.clips).map(c=>[c.id,c]));
  const durations=new Map(),fps=after.settings?.fps||30;
  for(const tr of after.tracks)for(const clip of tr.clips){
    if(clip.gap||clip.loop||tr.kind==='title')continue;
    const prev=old.get(clip.id);
    if(prev&&!clip.fx?.ramp&&!prev.fx?.ramp&&prev.speed===clip.speed&&prev.freeze===clip.freeze&&prev.inFrame===clip.inFrame&&prev.frames===clip.frames&&prev.filePath===clip.filePath)continue;
    const file=clip.filePath||source;
    if(/\.(png|jpe?g|bmp|gif|tiff?|webp|avif)$/i.test(file))continue;
    const audio=['music','effects','narration'].includes(tr.kind),key=(audio?'a:':'v:')+file;
    if(!durations.has(key)){
      const out=await runCommand(resolveFfprobePath(),['-v','error','-protocol_whitelist','file,pipe','-select_streams',audio?'a:0':'v:0','-show_entries','stream=duration:format=duration','-of','json',file],{errorMessage:'Could not verify available source frames.'});
      const data=JSON.parse(out.stdout);
      if(!data.streams?.length)throw Error('The file has no compatible stream for this track.');
      const seconds=Number(data.streams[0].duration)||Number(data.format?.duration);
      if(!(seconds>0))throw Error('Could not determine the available source duration.');
      durations.set(key,Math.ceil(seconds*fps-1e-7));
    }
    if(clip.inFrame+(clip.freeze?1:clip.fx?.ramp?Math.ceil(require("../shared/videoFx.cjs").offset(clip.fx.ramp,clip.frames)-1e-7):Math.ceil(clip.frames*(clip.speed||1)))>durations.get(key))throw Error('The edit needs more source frames than the file contains.');
  }
}
module.exports={checkSourceHandles};

