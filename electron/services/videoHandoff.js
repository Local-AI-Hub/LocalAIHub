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

const formats={exportRepairCopy:'repair',exportStems:'stems',exportProRes:'422',exportProResAlpha:'4444',exportPngSequence:'png',exportOtio:'otio',exportPortableOtio:'portable',exportMxf:'mxf',exportExrSequence:'exr',exportPolyWave:'poly'};
const masterNote='Layers, effects and captions are flattened into a 10-bit SDR render. Gaps and padding are transparent in PNG and 4444. Opaque sources keep their backgrounds. 422 HQ uses a black matte.';
const exchangeNote='The full timeline uses local file links and the sequence rate. Media is not copied. Only cuts and simple dissolves are transferred as edits. Review the accompanying notes for effects, titles and sound settings to rebuild.';
async function deliver({child,clipId,repairRange,asset,recipe,name,revision,format,root,signal,progress,check}){
  const t=recipe.timeline,d=recipe.delivery||{},fps=t.settings?.fps||30;
  const total=duration(t);
  if(!total)throw Error('Add media before exporting the timeline.');
  const count=Math.max(1,clock.convert((d.endFrame??total)-(d.startFrame??0),fps,d.fps||fps));
  const folder=path.join(root,'Hub-'+format+'-'+randomUUID());
  const tmp=await fs.mkdtemp(path.join(root,'.hub-export-'));
  const exchange=['otio','portable'].includes(format),png=['png','exr'].includes(format);
  const file=exchange?'timeline.otio':png?'frame-000001.'+format:format==='mxf'?'master.mxf':'master.mov';
  const report={},sidecarPaths=[];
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
    if(format==='stems'||format==='poly'){
      progress('Rendering dialogue, music, effects and the pre-limiter mix');
      const probe=await probeVideoFile(asset.filePath);
      await renderSequence(t,asset,probe,tmp,{signal,delivery:d,stems:true});
      note='48 kHz stereo float WAVs after inserts, automation, ducking and bus faders. Sum at unity to match reference.wav before master limiting.';
      const startFrame=d.startFrame??0,endFrame=d.endFrame??total;
      const samples=clock.sample(endFrame,fps)-clock.sample(startFrame,fps);
      const files={};
      for(const key of [...require('../shared/editorSound.cjs').names(t.buses),'reference']){
        const n=key+'.wav';
        const meta=await runCommand(resolveFfprobePath(),['-v','error','-show_entries',
          'stream=duration_ts,time_base,channels,codec_name','-of','json',path.join(tmp,n)],
          {signal,errorMessage:'Could not verify the exported sound files.'});
        const stream=JSON.parse(meta.stdout).streams?.[0];
        if(stream?.time_base!=='1/48000'||stream.channels!==2||stream.codec_name!=='pcm_f32le'||Number(stream.duration_ts)!==samples)
          throw Error('Unexpected stem format or duration. Check the selected range.');
        files[key]=path.join(folder,n);
      }
      if(format==='poly'){
        const pairs=t.busPairs||['dialogue','music','effects'];
        const inputs=pairs.flatMap(k=>['-i',path.join(tmp,k+'.wav')]);
        const joined=pairs.map((_,i)=>'['+i+':a]').join('')+'amerge=inputs='+pairs.length;
        const out=path.join(tmp,'multichannel.wav');
        await runCommand(resolveFfmpegPath(),['-v','error','-nostdin',...inputs,'-filter_complex',joined,'-c:a','pcm_f32le','-rf64','auto',out],{signal,errorMessage:'Could not interleave the selected stereo buses.'});
        const info=await runCommand(resolveFfprobePath(),['-v','error','-show_streams','-of','json',out],{signal});
        const s=JSON.parse(info.stdout).streams[0];
        if(s.channels!==pairs.length*2||+s.duration_ts!==samples)throw Error('Multichannel delivery failed sample verification.');
        files.poly=path.join(folder,'multichannel.wav');
        note+=' Interleaved stereo pairs in order: '+pairs.join(', ')+'. Discrete channels, no surround panning.';
      }
      await fs.writeJson(path.join(tmp,'mix.json'),{note,startFrame,endFrame,timebase:clock.text(fps),samples,buses:t.buses,
        tracks:t.tracks.filter(tr=>!['overlay','title'].includes(tr.kind)).map(tr=>({id:tr.id,name:tr.name||tr.kind,bus:require('../shared/editorSound.cjs').route(tr),mute:!!tr.mute,solo:!!tr.solo}))},{spaces:2});
      await check();
      signal.throwIfAborted();
      await fs.rename(tmp,folder);
      return {revision,folder,filePath:files.poly||files.reference,files,note,samples,startFrame,endFrame};
    }
    if(exchange){
      progress('Writing editable timeline');
      const {timeline,warnings}=await interchange(t,asset,name,signal,child);
      if(format==='portable'){
        const copies=new Map();
        await fs.ensureDir(path.join(tmp,'media'));
        async function collect(node){
          if(node.media_reference?.target_url){
            const src=require('url').fileURLToPath(node.media_reference.target_url);
            if(!copies.has(src)){
              await require('./pathSafetyService').assertNoReparsePointTraversal(path.parse(src).root,src);
              const rel='media/'+copies.size+path.extname(src);
              signal.throwIfAborted();
              await fs.copyFile(src,path.join(tmp,rel));copies.set(src,rel);
            }
            node.media_reference.target_url=copies.get(src);
          }
          for(const c of node.children||[])await collect(c);
        }
        await collect(timeline.tracks);
        // References are relative. Strip editor-only local paths in metadata too.
        function scrub(obj){
          for(const [key,value] of Object.entries(obj)){
            if(value&&typeof value==='object')scrub(value);
            else if(typeof value==='string'&&/^(filePath|sourcePath|proxyPath|audioPath|lutPath)$/.test(key))delete obj[key];
          }
        }
        scrub(timeline);
        note='Relative media copies included. Keep the media folder beside the OTIO file.';
      }
      await fs.writeJson(path.join(tmp,file),timeline,{spaces:2});
      await fs.writeFile(path.join(tmp,'Notes.txt'),[note,...warnings].join('\n'));
      note+=' '+warnings.join(' ');
    }else{
      progress('Rendering '+count+' frames and stereo audio');
      const probe=await probeVideoFile(asset.filePath);
      await renderSequence(t,asset,probe,png?tmp:path.join(tmp,file),{signal,report,delivery:d,master:format});
      if(format==='exr')note='Float RGBA OpenEXR sequence with normalized SDR display values and separate PCM. No scene-linear HDR recovery.';
      if(format==='mxf')note='MXF DNxHR HQX 10-bit SDR with stereo 24-bit PCM.';
      const actual=png?(await fs.readdir(tmp)).filter(n=>/^frame-\d{6}\.(png|exr)$/.test(n)).length:
        format==='mxf'?Number(JSON.parse((await runCommand(resolveFfprobePath(),['-v','error','-select_streams','v:0','-count_frames','-show_entries','stream=nb_read_frames','-of','json',path.join(tmp,file)],{signal})).stdout).streams[0].nb_read_frames):(await probeVideoFile(path.join(tmp,file))).frameCount;
      if(actual!==count)throw Error('The master has an unexpected frame count. Check source lengths and the export range.');
    }
    if(!exchange&&d.burnIn===false)note=note.replace('Layers, effects and captions','Layers and effects')+' Clean picture without captions.';
    if(report.loudness){
      const m=report.loudness;
      note+=' Delivered '+(m.after.lufs??'unmeasurable')+' LUFS, '+(m.after.dBTP??'unmeasurable')+' dBTP. '+m.warning;
      await fs.writeJson(path.join(tmp,'loudness.json'),m,{spaces:2});
    }
    for(const captionSidecar of d.captionSidecar==='both'?['srt','vtt']:d.captionSidecar?[d.captionSidecar]:[]){
      const saved=await require('./editorSidecar').writeTracks(path.join(tmp,png?'frames.png':file),{timeline:t,delivery:{...exchange?{}:d,captionSidecar}});
      sidecar??=saved[0];
      sidecarPaths.push(...saved.map(s=>path.join(folder,path.basename(s))));
    }
    await check();
    signal.throwIfAborted();
    await fs.rename(tmp,folder);
    return {revision,folder,filePath:path.join(folder,file),note,...report,sidecarPaths,
      ...(png?{audioPath:path.join(folder,'audio.wav')} :{}),
      ...(exchange?{notesPath:path.join(folder,'Notes.txt')}:{frameCount:count,fps:d.fps||fps,timebase:clock.text(d.fps||fps)}),
      ...(sidecar?{sidecarPath:path.join(folder,path.basename(sidecar))}:{})};
  }finally{await fs.remove(tmp);}
}
module.exports={formats,deliver,masterNote,exchangeNote};
