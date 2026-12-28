const clock=require('../shared/editorClock.cjs');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,probeVideoFile}=require('./mediaCompositionService');
const path=require('path');
const fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {duration,atTime}=require('../shared/editorTimeline.cjs');
const image=/\.(png|jpe?g|bmp|webp|gif|tiff?|avif)$/i;

const {expression,joinVisuals,addLayers}=require('./editorSequenceLayers');
const {gradeChain,matrix}=require('./gradeTransform');
const high=require('./editorMaster');
const {mixTimeline,gainFilters,audible}=require('./editorSequenceMix');
async function renderSequence(t,source,probe,out,options={}) {
  const dir=await fs.mkdtemp(path.join(path.dirname(out),'sequence-'));
  try{
    const d=options.delivery;
    if(d?.endFrame!=null&&options.time===undefined&&!options.proxy&&duration(t)>60*(t.settings?.fps||30)){
      const window=require('./editorRange').windowFor(t,d.startFrame,d.endFrame);
      // A cut with motion may extend past the requested end. The render's
      // final trim still uses the exact inclusive/exclusive delivery bounds.
      return await compose(window.sequence,source,probe,out,{...options,delivery:{...d,...window.range}},dir);
    }
    return await compose(t,source,probe,out,options,dir);
  }
  catch(e){
    if(e.code==='ENAMETOOLONG')throw Error('Too many long media paths for one render. Shorten paths or consolidate timed layers.');
    if(e.code==='ENOSPC')throw Error('Free space for the output and temporary timeline segments.');
    throw e;
  }finally{await fs.remove(dir);}
}
async function compose(t,source,probe,out,{signal,time,proxy=false,proxySize=640,delivery,range,meter,master,scope=false,stems=false,part},dir) {
  if(master)delivery??={};
  const effects=t.tracks.some(tr=>tr.clips.some(c=>c.fx));
  const managed=part?.managed||effects||!!t.color||t.tracks.some(tr=>tr.clips.some(c=>c.grade));
  const precise=part?.precise||master||managed||scope;
  const working=t.color?.working||'709';
  const pq=t.color?.output==='pq'&&(master==='422'||master==='4444'||scope);
  if(pq&&!scope&&t.captions?.cues.length&&!delivery?.captionSidecar)throw Error('Choose SRT or WebVTT for PQ masters with captions, or switch to Rec.709 for burned captions.');
  const transparent=part?part.transparent:master&&master!=='422';
  const fps=t.settings?.fps||30;
  const preview=time!==undefined;
  const total=duration(t),visualFrames=t.tracks[0].clips.reduce((sum,c)=>sum+c.frames,0);
  if(!total)throw Error('Import media before rendering the sequence.');
  if(total>visualFrames){
    const background={background:true,frames:total-visualFrames,inFrame:0,start:{zoom:1,x:.5,y:.5},end:{zoom:1,x:.5,y:.5}};
    t={...t,tracks:[{...t.tracks[0],clips:[...t.tracks[0].clips,background]},...t.tracks.slice(1)]};
  }
  const rate=clock.text(fps),tb=clock.base(fps);
  const selected=preview && atTime(t,Math.round(time*fps));
  const visuals=t.tracks[0].clips;
  const layered=t.tracks.some(tr=>['overlay','title'].includes(tr.kind)&&tr.clips.length)||visuals.some(c=>c.transition);
  const quick=preview&&!layered;
  let clips=quick?[selected.clip]:visuals;
  let [w,h]=probe.rotated?[probe.height,probe.width]:[probe.width,probe.height];
  if(t.settings)({width:w,height:h}=t.settings);
  // Compose at the delivery pixel density before drawing layers and captions.
  // Keep the sequence aspect ratio and letterbox only in the final output.
  const exportScale=delivery?.width && !preview && !proxy ? Math.min(delivery.width/w,delivery.height/h) : null;
  const scale=scope?Math.min(1,640/Math.max(w,h)):exportScale??(t.settings&&!proxy?1:Math.min(1,(proxy?proxySize:1280)/Math.max(w,h)));
  [w,h]=[w,h].map(x=>Math.max(2,2*Math.round(x*scale/2)));
  if(scope)Object.assign(scope,{width:w,height:h,pq:!!pq});
  const sourceProbes=part?.sourceProbes||new Map([[source.filePath,probe]]);
  const probeClip=async file=>{
    signal?.throwIfAborted();
    if(!sourceProbes.has(file))sourceProbes.set(file,await probeVideoFile(file,signal));
    return sourceProbes.get(file);
  };
  const pictureAudible=audible(t,t.tracks[0]);
  const usesSound=c=>pictureAudible&&!c.multicam&&!c.fx?.ramp&&!c.freeze;
  // Keep decoder queues and Windows command lines bounded. Cut only between
  // transition chains. Each segment retains alpha, precision and pre-mix audio.
  let staged=false;
  if(!part){
    const ram=Math.max(1,require('os').freemem()/1024**3);
    const budget=Math.max(8,Math.min(48,Math.floor(ram*1024**3/(Math.max(1280*720,w*h)*48))));
    const secondary=t.tracks.slice(1).flatMap(tr=>tr.clips);
    const pictures=t.tracks.filter(tr=>['overlay','title'].includes(tr.kind)).reduce((n,tr)=>n+tr.clips.length,0);
    if(pictures>budget||secondary.length>128||secondary.reduce((s,c)=>s+120+(c.filePath?.length||0),0)>22000)
      throw Error('This render has too many simultaneous inputs. Consolidate timed layers or render a shorter range.');
    const batches=[];
    let batch=[],cost=0;
    for(const c of clips){
      const file=c.filePath||source.filePath;
      // Parts always contain picture and PCM, even for previews and stems.
      // Count the extra path only for clips with usable source audio.
      const separate=!c.gap&&!c.background&&!image.test(file)&&usesSound(c)&&(await probeClip(file)).audioPresent;
      const add=(180+file.length)*(separate?2:1);
      if(batch.length&&!c.transition&&(batch.length>=budget||cost+add>12000)){
        batches.push(batch);batch=[];cost=0;
      }
      batch.push(c);cost+=add;
      if(batch.length>2*budget||cost>27000)throw Error('Break the long chain of transitions with a cut before exporting.');
    }
    batches.push(batch);
    if(batches.length>1||cost+secondary.reduce((s,c)=>s+120+(c.filePath?.length||0),0)>27500){
      let origin=0;
      const manifest=['ffconcat version 1.0'];
      for(const [i,group] of batches.entries()){
        signal?.throwIfAborted();
        const name='part-'+i+'.nut';
        const tr={...t.tracks[0],mute:!audible(t,t.tracks[0]),clips:group};
        await compose({settings:{...t.settings,width:w,height:h,fps},color:t.color,tracks:[tr]},source,probe,path.join(dir,name),
          {signal,part:{origin,managed,precise,transparent,sourceProbes,monitor:preview||proxy}},dir);
        manifest.push('file '+name);
        origin+=group.reduce((n,c)=>n+c.frames,0);
      }
      await fs.writeFile(path.join(dir,'parts.ffconcat'),manifest.join('\n')+'\n');
      clips=[{frames:origin}];staged=true;
    }
  }
  const args=['-hide_banner','-loglevel','error','-nostdin','-filter_complex_threads','2'];
  const filters=[],audio=[];
  let index=0,audioFrame=part?.origin||0;
  const input=(file,offset,frames,still=false,loop=false,audioOnly=false)=>{
    args.push('-protocol_whitelist','file,pipe','-threads','2');
    if(audioOnly)args.push('-vn');
    if(loop)args.push("-stream_loop","-1");
    if(still)args.push('-loop','1','-framerate',rate);
    if(offset && !still)args.push('-ss',String(offset/fps));
    args.push('-t',String(frames/fps),'-i',file);
    return index++;
  };
  const generated=(filter,frames)=>{
    args.push('-f','lavfi','-t',String(frames/fps),'-i',filter);
    return index++;
  };
  for(const [position,clip] of clips.entries()){
    if(staged){
      const parts=disable=>{
        args.push('-protocol_whitelist','file','-threads','2',disable,'-f','concat','-i','parts.ffconcat');
        return index++;
      };
      if(!stems)filters.push('['+parts('-an')+':v]settb='+tb+',setpts=N[v0]');
      if(!preview){filters.push('['+parts('-vn')+':a]asetpts=N/SR/TB[a0]');audio.push('[a0]');}
      continue;
    }
    const file=clip.filePath||source.filePath;
    const still=clip.background||clip.gap||image.test(file);
    const meta=still?{}:await probeClip(file);
    const n=clip.frames,ramp=clip.fx?.ramp;
    const limit=still?Infinity:require('../shared/sourceFrames.cjs').sourceFrames(meta,fps);
    if((clip.multicam||clip.compound)&&clip.inFrame+n>limit)
      throw Error('The original is too short for this interview or compound trim. Relink the complete source.');
    if(ramp&&still)throw Error('Use a video source for speed curves.');
    if(ramp?.flow&&(working==='pq'||['pq','slog3'].includes(clip.grade?.input)||meta.width<32||meta.height<32))
      throw Error('Motion interpolation needs SDR footage at least 32 pixels on each side. Select frame sampling instead.');
    const needed=ramp&&require('../shared/videoFx.cjs').offset(ramp,n);
    if(ramp&&clip.inFrame+Math.ceil(needed-1e-7)>limit)throw Error('The speed curve needs more source frames. Shorten the clip or lower the speed.');
    if(!still && clip.inFrame>=limit)throw Error('Trim the clip to start inside its source.');
    const videoFrames=n+(clips[position+1]?.transition?.frames||0);
    const i=clip.background||clip.gap?generated('color=c=black'+(transparent?'@0':'')+':s='+w+'x'+h+':r='+rate+(precise?',format='+high.format:''),videoFrames):input(file,clip.inFrame,ramp?Math.ceil(needed)+3:clip.freeze?Math.max(2,fps):Math.ceil(videoFrames*(clip.speed||1)),still);
    if(!stems){
      const cover=t.settings?.fit==='cover';
      const fit=(cover?'increase':'decrease')+(precise?',format='+high.format:'')+
        (cover?',crop='+w+':'+h:',pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2'+(transparent?':color=black@0':''));
      const motion="zoompan=z='"+expression(clip,'scale','on')+"':x='(iw-iw/zoom)*("+expression(clip,'x','on')+")':y='(ih-ih/zoom)*("+expression(clip,'y','on')+")':d=1:s="+w+"x"+h+":fps="+rate;
      // Sample the frame active at each output instant, starting at the in-frame.
      // Reset PTS on the sequence clock after sampling at the source rate.
      let timing='fps='+rate;
      if(ramp)timing=require('./editorFx').retime(ramp,fps,n);
      else if(clip.freeze)timing='trim=end_frame=1,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration='+videoFrames/fps+','+timing;
      else if(clip.speed)timing+=',fps=fps='+rate+'/'+clip.speed+':round=up,settb='+tb+',setpts=N';
      if(managed&&!clip.gap&&!clip.background)timing+=','+await gradeChain(clip.grade,working,dir,clip.fx,part?.monitor||preview||proxy)+require('./editorFx').warp(clip.fx);
      // Flatten straight alpha before zoompan drops it and before scaling mixes edge colors.
      if(!precise&&still&&!clip.gap&&!clip.background&&!/\.jpe?g$/i.test(file))
        timing+=',format=gbrap,premultiply=inplace=1:planes=7,format=gbrp';
      let chain='['+i+':v]'+timing+',scale='+w+':'+h+':force_original_aspect_ratio='+fit+
        ',setsar=1,tpad=stop_mode=clone:stop_duration='+videoFrames/fps+',trim=end_frame='+videoFrames+
        (precise?',settb='+tb+',setpts=N'+high.transform(clip,true):','+motion+',format=yuv420p');
      if(!precise&&clip.correction)chain+=',eq=brightness='+clip.correction.brightness+':contrast='+clip.correction.contrast+':saturation='+clip.correction.saturation;
      if(!precise&&clip.keys?.some(k=>k.opacity!==1)){
        const opacity=expression(clip,'opacity','N');
        chain+=",geq=lum='16+(lum(X,Y)-16)*("+opacity+")':cb='128+(cb(X,Y)-128)*("+opacity+")':cr='128+(cr(X,Y)-128)*("+opacity+")':interpolation=nearest";
      }
      filters.push(chain+(quick?",select='eq(n,"+selected.local+")'":"")+'[v'+position+']');
    }
    if(!preview){
      const tr=t.tracks[0];
      // A bounded picture reader can hit EOF while the mixer is still
      // requesting packets. Give sound its own seek and decode lifetime.
      // Dissolve handles belong to the picture only. Stems already read
      // just audio, so they can reuse the original input.
      const useSource=meta.audioPresent&&usesSound(clip);
      const sound=useSource&&!stems?input(file,clip.inFrame,Math.ceil(n*(clip.speed||1)),false,false,true):i;
      const base=useSource?'['+sound+':a:0]aresample=48000,aformat=channel_layouts=stereo,'+(clip.speed?'atempo='+Math.sqrt(clip.speed)+',atempo='+Math.sqrt(clip.speed)+',':'')+'apad':'anullsrc=r=48000:cl=stereo';
      // Round absolute boundaries, never individual clip lengths.
      const samples=clock.sample(audioFrame+n,fps)-clock.sample(audioFrame,fps);
      audioFrame+=n;
      filters.push(base+',atrim=end_sample='+samples+',asetpts=PTS-STARTPTS,'+gainFilters(clip,tr,fps)+'[a'+i+']');
      audio.push('[a'+i+']');
    }
  }
  if(stems){
    filters.push(audio.join('')+'concat=n='+audio.length+':v=0:a=1[base]');
    mixTimeline(t,input,filters,fps,false,true);
    const start=clock.sample(delivery?.startFrame??0,fps),end=clock.sample(delivery?.endFrame??total,fps);
    args.push('-filter_complex_script','sound.txt');
    for(const name of [...require('../shared/editorSound.cjs').buses,'reference']){
      const label=name==='reference'?name:'stem'+name;
      filters.push('['+label+']atrim=start_sample='+start+':end_sample='+end+',asetpts=N/SR/TB['+name+'Out]');
      args.push('-map','['+name+'Out]','-c:a','pcm_f32le','-rf64','auto',path.join(out,name+'.wav'));
    }
    await fs.writeFile(path.join(dir,'sound.txt'),filters.join(';'));
    await runCommand(resolveFfmpegPath(),args,{cwd:dir,signal,errorMessage:'Could not render sound stems. Check audio sources and available space.'});
    return;
  }
  let stream=joinVisuals(clips,filters,fps);
  if(!quick&&clips.length>1){
    filters.push('['+stream+']settb='+tb+',setpts=N[onClock]');
    stream='onClock';
  }
  if(part){
    filters.push(audio.join('')+'concat=n='+audio.length+':v=0:a=1[pcm]');
    await fs.writeFile(path.join(dir,'part.txt'),filters.join(';'));
    await runCommand(resolveFfmpegPath(),[...args,'-filter_complex_script','part.txt','-map','['+stream+']','-map','[pcm]',
      '-c:v','ffv1','-threads','2','-pix_fmt',precise?high.format:'yuv420p','-r',rate,'-c:a','pcm_f32le',out],
      {cwd:dir,signal,errorMessage:'Could not stage a long sequence. Check the media sources and free disk space.'});
    return;
  }
  stream=await addLayers(t,stream,{filters,input,generated,w,h,fps,dir,image,high:precise&&high,working,managed,monitor:preview||proxy});
  if(precise&&!transparent){
    // Composite straight alpha once, while all four planes are present.
    // Scaling, captions and delivery must never sample a discarded alpha plane.
    filters.push('['+stream+']format='+high.format+",geq=lum='64+(lum(X,Y)-64)*alpha(X,Y)/1023':cb='512+(cb(X,Y)-512)*alpha(X,Y)/1023':cr='512+(cr(X,Y)-512)*alpha(X,Y)/1023':a=1023:interpolation=nearest,format=yuv444p10le[opaqueFx]");
    stream='opaqueFx';
  }
  if(working==='pq'&&!pq){
    filters.push('['+stream+']'+await gradeChain({input:'pq',range:'limited'},'709',dir)+'[sdr]');
    stream='sdr';
  }
  if(preview&&!quick){
    filters.push('['+stream+"]select='eq(n,"+(selected.offset+selected.local)+")'[still]");
    stream='still';
  }
  if(!preview){
    filters.push(audio.join('')+'concat=n='+audio.length+':v=0:a=1[base]');
    mixTimeline(t,input,filters,fps,!!meter);
  }
  args.push('-filter_complex',filters.join(';'),'-map','['+stream+']');
  if(scope)args.push('-frames:v','1','-threads','1','-f','rawvideo','-pix_fmt','rgb48le');
  else if(preview)args.push('-frames:v','1','-threads','1');
  else if(master)args.push(...high.encode(master));
  else args.push('-map','[a]','-c:v','libx264','-threads','2','-preset',proxy?'ultrafast':'veryfast','-crf',proxy?'28':'20','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart');
  const name='captions-'+randomUUID()+'.ass';
  try {
    if(t.captions?.cues.length&&!pq){
      const {style,cues}=t.captions;
      const color='&H00'+style.color.slice(5,7)+style.color.slice(3,5)+style.color.slice(1,3);
      const align={top:8,middle:5,bottom:2}[style.position];
      const stamp=n=>{
        // ASS uses centiseconds. Place each boundary strictly between the
        // preceding frame and the first included (or excluded) frame.
        const frame=Math.ceil(n*fps-1e-8);
        const cs=Math.max(0,Math.round((frame-.5)*100/fps));
        return Math.floor(cs/360000)+':'+String(Math.floor(cs/6000)%60).padStart(2,'0')+':'+String(Math.floor(cs/100)%60).padStart(2,'0')+'.'+String(cs%100).padStart(2,'0');
      };
      const frameTime=selected?(selected.offset+selected.local)/fps:0;
      const events=cues.filter(c=>!preview||(c.start<=frameTime+1e-9&&frameTime<c.end-1e-9)).map(c=>{
        const literal=c.text.replace(/\\/g,'\u005c\u200b').replace(/[{]/g,'\\{').replace(/[}]/g,'\\}').replace(/\r?\n/g,'\\N');
        return 'Dialogue: 0,'+(preview?'0:00:00.00':stamp(c.start))+','+(preview?'0:10:00.00':stamp(c.end))+',Default,,0,0,0,,'+literal;
      });
      const header=['[Script Info]','ScriptType: v4.00+','PlayResX: '+w,'PlayResY: '+h,'[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        'Style: Default,'+[style.font,h*style.size/100,color,color,'&H00000000','&H80000000',0,0,0,0,100,100,0,0,1,Math.max(1,h/500),0,align,8,8,Math.round(h*.05),1].join(','),
        '[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'];
      await fs.writeFile(path.join(dir,name),header.concat(events).join('\n'),'utf8');
      const idx=args.indexOf('-filter_complex')+1;
      const label='['+stream+']';
      args[idx]+=';'+label+'settb='+tb+',setpts=N,ass='+name+(transparent?':alpha=1':'')+'[captioned]';
      args[args.indexOf('-map')+1]='[captioned]';
    }
    if(range||delivery && !preview && !proxy){
      delivery=range||delivery;
      const graph=args.indexOf('-filter_complex')+1,map=args.indexOf('-map')+1;
      const start=delivery.startFrame??0,end=delivery.endFrame??duration(t);
      const video=['trim=start_frame='+start+':end_frame='+end,'setpts=PTS-STARTPTS'];
      if(delivery.width)video.push('scale='+delivery.width+':'+delivery.height+':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos','pad='+delivery.width+':'+delivery.height+':(ow-iw)/2:(oh-ih)/2'+(transparent?':color=black@0':''),'setsar=1');
      if(delivery.fps && delivery.fps!==fps){
        const frames=Math.max(1,clock.convert(end-start,fps,delivery.fps));
        video.push('tpad=stop_mode=clone:stop_duration=1','fps='+clock.text(delivery.fps),'trim=end_frame='+frames);
      }
      if(master==='422')video.push('format=yuv422p10le');
      args[graph]+=';'+args[map]+video.join(',')+'[delivered];[a]atrim=start_sample='+clock.sample(start,fps)+':end_sample='+clock.sample(end,fps)+',asetpts=PTS-STARTPTS[deliveredAudio]';
      args[map]='[delivered]';
      if(master!=='png')args[args.indexOf('[a]')]='[deliveredAudio]';
    }
    if(meter){
      const graph=args.indexOf('-filter_complex')+1;
      args[graph]+=';[deliveredAudio]asplit[encodedAudio][postMeter];[preMeter]atrim=start_sample='+clock.sample(range.startFrame,fps)+':end_sample='+clock.sample(range.endFrame,fps)+',asetpts=PTS-STARTPTS[preRange]';
      args[args.indexOf('[deliveredAudio]')]='[encodedAudio]';
    }
    if(managed&&!preview&&master!=='png'){
      args.push('-color_primaries',pq?'bt2020':'bt709','-color_trc',pq?'smpte2084':'bt709',
        '-colorspace',pq?'bt2020nc':'bt709','-color_range','tv');
    }
    if(scope||managed&&(preview||master==='png')){
      const graph=args.indexOf('-filter_complex')+1,map=args.indexOf('-map')+1;
      args[graph]+=';'+args[map]+'scale=in_color_matrix='+matrix(pq?'pq':'709')+':in_range=limited:out_range=full,format='+
        (scope?'rgb48le':master==='png'?'rgba64be':'rgb24')+'[display]';
      args[map]='[display]';
    }
    const graphIndex=args.indexOf('-filter_complex');
    await fs.writeFile(path.join(dir,'filters.txt'),args[graphIndex+1]);
    args.splice(graphIndex,2,'-filter_complex_script','filters.txt');
    if(!preview)args.push('-r',clock.text(!proxy&&!range&&delivery?.fps||fps));
    const outputs=master==='png'?[out.replaceAll('%','%%')+'/frame-%06d.png','-map','[deliveredAudio]','-c:a','pcm_s24le','-ar','48000',path.join(out,'audio.wav')]:[out];
    if(meter)for(const [label,file] of [['postMeter',meter.post],['preRange',meter.pre]])outputs.push('-map','['+label+']','-ar','48000','-ac','2','-f','f32le',file);
    await runCommand(resolveFfmpegPath(),[...args,...outputs],{cwd:dir,signal,errorMessage:'Could not render the timeline. Check the clip sources and trim points.'});
  }finally{await fs.remove(path.join(dir,name));}
  return selected?(selected.offset+selected.local)/fps:0;
}
module.exports={renderSequence};
