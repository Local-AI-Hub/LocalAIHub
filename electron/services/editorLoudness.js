const {runCommand}=require('./commandService');
const {resolveFfmpegPath}=require('./mediaCompositionService');

// Work from the exact trimmed float mix. Video packets are copied on every pass.
async function finish(input,out,d,master,samples,signal){
  const {target,peak,mode}=d.loudness;
  const run=(file,args)=>runCommand(resolveFfmpegPath(),['-nostdin','-hide_banner','-nostats','-y','-i',file,...args],
    {signal,outputTailLimit:8192,errorMessage:'Could not finish the audio. Check available disk space and the selected range.'});
  const settings='loudnorm=I='+target+':TP='+peak+':LRA=11:print_format=json';
  async function measure(file){
    const {stderr}=await run(file,['-map','0:a:0','-af',settings,'-f','null','-']);
    const raw=stderr.match(/\{[^{}]*"input_i"[^{}]*\}/)?.[0];
    if(!raw)throw Error('The loudness meter returned no measurements.');
    const m=JSON.parse(raw);
    const value=x=>Number.isFinite(+x)?+x:null;
    return {lufs:value(m.input_i),dBTP:value(m.input_tp),lra:value(m.input_lra),threshold:value(m.input_thresh),offset:value(m.target_offset)};
  }
  const before=await measure(input);
  const normalize=mode==='normalize';
  if(normalize&&Object.values(before).includes(null))throw Error('Cannot normalize silence or an unmeasurably short or quiet mix. Choose a longer audible range or turn off normalization.');
  const dynamic=normalize&&before.dBTP+target-before.lufs>peak;
  const filter=!normalize?'anull':dynamic?settings+':measured_I='+before.lufs+':measured_TP='+before.dBTP+
    ':measured_LRA='+before.lra+':measured_thresh='+before.threshold+':offset='+before.offset+':linear=false':
    'volume='+(target-before.lufs)+'dB';
  let trim=0;
  for(let attempt=0;attempt<4;attempt++){
    await run(input,[...(['png','exr'].includes(master)?[]:['-map','0:v:0','-c:v','copy']),'-map','0:a:0',
      '-af',filter+',aresample=48000,volume='+trim+'dB,apad,atrim=end_sample='+samples,
      ...(master?['-c:a','pcm_s24le']:['-c:a','aac',...(normalize||d.audioKbps?['-b:a',(d.audioKbps||192)+'k']:[]),'-movflags','+faststart']),out]);
    const after=await measure(out);
    if(normalize&&(after.dBTP==null||after.lufs==null))throw Error('The encoded mix has no measurable loudness.');
    if(!normalize||after.dBTP<=peak)return {mode,target,peak,before,after,dynamic,trim,samples,
      warning:normalize&&Math.abs(after.lufs-target)>.5?'Loudness differs from target. The true peak ceiling takes priority.':''};
    trim-=after.dBTP-peak+.15;
  }
  throw Error('The encoded audio exceeded the requested true peak. Lower the loudness target.');
}
module.exports={finish};
