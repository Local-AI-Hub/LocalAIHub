const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const clock=require('../shared/editorClock.cjs');
const {duration}=require('../shared/editorTimeline.cjs');
const {renderSequence}=require('./editorSequenceRender');
const {runCommand}=require('./commandService');
const {probeVideoFile,resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
const {writeSidecar}=require('./editorSidecar');
const {interchange}=require('./editorOtio');

const formats={exportRepairCopy:'repair',exportStems:'stems',exportProRes:'422',exportProResAlpha:'4444',exportPngSequence:'png',exportOtio:'otio'};
const masterNote='Layers, effects and captions are flattened into a 10-bit SDR render. Gaps and padding are transparent in PNG and 4444. Opaque sources keep their backgrounds. 422 HQ uses a black matte.';
const exchangeNote='The full timeline uses local file links and the sequence rate. Media is not copied. Only cuts and simple dissolves are transferred as edits. Review the accompanying notes for effects, titles and sound settings to rebuild.';
async function deliver({clipId,repairRange,asset,recipe,name,revision,format,root,signal,progress,check}){
  const t=recipe.timeline,d=recipe.delivery||{},fps=t.settings?.fps||30;
  const total=duration(t);
  if(!total)throw Error('Add media before exporting the timeline.');
  const count=Math.max(1,clock.convert((d.endFrame??total)-(d.startFrame??0),fps,d.fps||fps));
  const folder=path.join(root,'Hub-'+format+'-'+randomUUID());
  const tmp=await fs.mkdtemp(path.join(root,'.hub-export-'));
  const exchange=format==='otio',png=format==='png';
  const file=exchange?'timeline.otio':png?'frame-000001.png':'master.mov';
  let note=exchange?exchangeNote:masterNote,sidecar;
  try{
    if(!exchange&&t.color?.output==='pq')note=png?
      'The PNG sequence is tone-mapped to SDR. Use ProRes for PQ output.':
      'Flattened 10-bit Rec.2020 PQ master with limited range. Captions use a sidecar only. No mastering display or content light metadata.';
    signal.throwIfAborted();
    if(format==='repair'){
      progress('Preparing a lossless waveform repair copy');
      const placement=await require('./audioRepair').exportCopy(t,{clipId,repairRange},tmp,signal);
      await check();
      signal.throwIfAborted();
      await fs.rename(tmp,folder);
      return {revision,placement,folder,filePath:path.join(folder,'working.wav'),
        note:'Edit working.wav and export a separate WAV at the same rate and channel count. Keep the start and selection length unchanged.'};
    }
    if(format==='stems'){
      progress('Rendering dialogue, music, effects and the pre-limiter mix');
      const probe=await probeVideoFile(asset.filePath);
      await renderSequence(t,asset,probe,tmp,{signal,delivery:d,stems:true});
      note='48 kHz stereo float WAVs after inserts, automation, ducking and bus faders. Sum at unity to match reference.wav before master limiting.';
      const startFrame=d.startFrame??0,endFrame=d.endFrame??total;
      const samples=clock.sample(endFrame,fps)-clock.sample(startFrame,fps);
      const files={};
      for(const key of [...require('../shared/editorSound.cjs').buses,'reference']){
        const n=key+'.wav';
        const meta=await runCommand(resolveFfprobePath(),['-v','error','-show_entries',
          'stream=duration_ts,time_base,channels,codec_name','-of','json',path.join(tmp,n)],
          {signal,errorMessage:'Could not verify the exported sound files.'});
        const stream=JSON.parse(meta.stdout).streams?.[0];
        if(stream?.time_base!=='1/48000'||stream.channels!==2||stream.codec_name!=='pcm_f32le'||Number(stream.duration_ts)!==samples)
          throw Error('Unexpected stem format or duration. Check the selected range.');
        files[key]=path.join(folder,n);
      }
      await fs.writeJson(path.join(tmp,'mix.json'),{note,startFrame,endFrame,timebase:clock.text(fps),samples,buses:t.buses,
        tracks:t.tracks.filter(tr=>!['overlay','title'].includes(tr.kind)).map(tr=>({id:tr.id,name:tr.name||tr.kind,bus:require('../shared/editorSound.cjs').route(tr),mute:!!tr.mute,solo:!!tr.solo}))},{spaces:2});
      await check();
      signal.throwIfAborted();
      await fs.rename(tmp,folder);
      return {revision,folder,filePath:files.reference,files,note,samples,startFrame,endFrame};
    }
    if(exchange){
      progress('Writing editable timeline');
      const {timeline,warnings}=await interchange(t,asset,name,signal);
      await fs.writeJson(path.join(tmp,file),timeline,{spaces:2});
      await fs.writeFile(path.join(tmp,'Notes.txt'),[note,...warnings].join('\n'));
      note+=' '+warnings.join(' ');
    }else{
      progress('Rendering '+count+' frames and stereo audio');
      const probe=await probeVideoFile(asset.filePath);
      await renderSequence(t,asset,probe,png?tmp:path.join(tmp,file),{signal,delivery:d,master:format});
      const actual=png?(await fs.readdir(tmp)).filter(n=>/^frame-\d{6}\.png$/.test(n)).length:
        (await probeVideoFile(path.join(tmp,file))).frameCount;
      if(actual!==count)throw Error('The master has an unexpected frame count. Check source lengths and the export range.');
    }
    if(d.captionSidecar)sidecar=await writeSidecar(path.join(tmp,png?'frames.png':file),
      exchange?{timeline:t,delivery:{captionSidecar:d.captionSidecar}}:recipe);
    await check();
    signal.throwIfAborted();
    await fs.rename(tmp,folder);
    return {revision,folder,filePath:path.join(folder,file),note,
      ...(png?{audioPath:path.join(folder,'audio.wav')} :{}),
      ...(exchange?{notesPath:path.join(folder,'Notes.txt')}:{frameCount:count,fps:d.fps||fps,timebase:clock.text(d.fps||fps)}),
      ...(sidecar?{sidecarPath:path.join(folder,path.basename(sidecar))}:{})};
  }finally{await fs.remove(tmp);}
}
module.exports={formats,deliver,masterNote,exchangeNote};
