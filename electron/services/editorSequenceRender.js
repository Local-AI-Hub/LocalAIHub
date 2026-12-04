const {runCommand}=require('./commandService');
const {resolveFfmpegPath,probeVideoFile}=require('./mediaCompositionService');
const path=require('path');
const fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {duration,atTime}=require('../shared/editorTimeline.cjs');
const image=/\.(png|jpe?g|bmp|webp|gif|tiff?|avif)$/i;

const {expression,joinVisuals,addLayers}=require('./editorSequenceLayers');
const {mixTimeline,gainFilters,audible}=require('./editorSequenceMix');
async function renderSequence(t,source,probe,out,options={}) {
  const dir=await fs.mkdtemp(path.join(path.dirname(out),'sequence-'));
  try{return await compose(t,source,probe,out,options,dir);}
  finally{await fs.remove(dir);}
}
async function compose(t,source,probe,out,{signal,time,proxy=false,proxySize=640,delivery,range,meter},dir) {
  const fps=t.settings?.fps||30;
  const preview=time!==undefined;
  const total=duration(t),visualFrames=t.tracks[0].clips.reduce((sum,c)=>sum+c.frames,0);
  if(!total)throw Error('Import media before rendering the sequence.');
  if(total>visualFrames){
    const background={background:true,frames:total-visualFrames,inFrame:0,start:{zoom:1,x:.5,y:.5},end:{zoom:1,x:.5,y:.5}};
    t={...t,tracks:[{...t.tracks[0],clips:[...t.tracks[0].clips,background]},...t.tracks.slice(1)]};
  }
  const selected=preview && atTime(t,Math.round(time*fps));
  const visuals=t.tracks[0].clips;
  const layered=t.tracks.some(tr=>['overlay','title'].includes(tr.kind)&&tr.clips.length)||visuals.some(c=>c.transition);
  const quick=preview&&!layered;
  const clips=quick?[selected.clip]:visuals;
  let [w,h]=probe.rotated?[probe.height,probe.width]:[probe.width,probe.height];
  if(t.settings)({width:w,height:h}=t.settings);
  // Compose at the delivery pixel density before drawing layers and captions.
  // Keep the sequence aspect ratio and letterbox only in the final output.
  const exportScale=delivery?.width && !preview && !proxy ? Math.min(delivery.width/w,delivery.height/h) : null;
  const scale=exportScale??(t.settings&&!proxy?1:Math.min(1,(proxy?proxySize:1280)/Math.max(w,h)));
  [w,h]=[w,h].map(x=>Math.max(2,2*Math.round(x*scale/2)));
  const args=['-hide_banner','-loglevel','error','-nostdin','-filter_complex_threads','2'];
  const filters=[],audio=[];
  let index=0;
  const input=(file,offset,frames,still=false,loop=false)=>{
    args.push('-protocol_whitelist','file,pipe','-threads','2');
    if(loop)args.push("-stream_loop","-1");
    if(still)args.push('-loop','1','-framerate',String(fps));
    if(offset && !still)args.push('-ss',String(offset/fps));
    args.push('-t',String(frames/fps),'-i',file);
    return index++;
  };
  const generated=(filter,frames)=>{
    args.push('-f','lavfi','-t',String(frames/fps),'-i',filter);
    return index++;
  };
  for(const [position,clip] of clips.entries()){
    const file=clip.filePath||source.filePath;
    const still=clip.background||clip.gap||image.test(file);
    const meta=still?{}:file===source.filePath?probe:await probeVideoFile(file);
    const n=clip.frames;
    if(!still && clip.inFrame>=Math.ceil(meta.durationSeconds*fps))throw Error('Trim the clip to start inside its source.');
    const videoFrames=n+(clips[position+1]?.transition?.frames||0);
    const i=clip.background||clip.gap?generated('color=c=black:s='+w+'x'+h+':r='+fps,videoFrames):input(file,clip.inFrame,clip.freeze?Math.max(2,fps):Math.ceil(videoFrames*(clip.speed||1)),still);
    const fit=t.settings?.fit==='cover'?'increase,crop='+w+':'+h:'decrease,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2';
    const motion="zoompan=z='"+expression(clip,'scale','on')+"':x='(iw-iw/zoom)*("+expression(clip,'x','on')+")':y='(ih-ih/zoom)*("+expression(clip,'y','on')+")':d=1:s="+w+"x"+h+":fps="+fps;
    // Sample the frame active at each output instant, starting at the in-frame.
    // Reset PTS on the sequence clock after sampling at the source rate.
    let timing='fps='+fps;
    if(clip.freeze)timing='trim=end_frame=1,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration='+videoFrames/fps+','+timing;
    else if(clip.speed)timing+=',fps=fps='+fps+'/'+clip.speed+':round=up,settb=1/'+fps+',setpts=N';
    let chain='['+i+':v]'+timing+',scale='+w+':'+h+':force_original_aspect_ratio='+fit+',setsar=1,tpad=stop_mode=clone:stop_duration='+videoFrames/fps+',trim=end_frame='+videoFrames+','+motion+',format=yuv420p';
    if(clip.correction)chain+=',eq=brightness='+clip.correction.brightness+':contrast='+clip.correction.contrast+':saturation='+clip.correction.saturation;
    if(clip.keys?.some(k=>k.opacity!==1)){
      const opacity=expression(clip,'opacity','N');
      chain+=",geq=lum='16+(lum(X,Y)-16)*("+opacity+")':cb='128+(cb(X,Y)-128)*("+opacity+")':cr='128+(cr(X,Y)-128)*("+opacity+")':interpolation=nearest";
    }
    filters.push(chain+(quick?",select='eq(n,"+selected.local+")'":"")+'[v'+i+']');
    if(!preview){
      const tr=t.tracks[0];
      const base=meta.audioPresent&&!clip.freeze&&audible(t,tr)?'['+i+':a:0]aresample=48000,aformat=channel_layouts=stereo,'+(clip.speed?'atempo='+Math.sqrt(clip.speed)+',atempo='+Math.sqrt(clip.speed)+',':'')+'apad':'anullsrc=r=48000:cl=stereo';
      filters.push(base+',atrim=duration='+n/fps+',asetpts=PTS-STARTPTS,'+gainFilters(clip,tr,fps)+'[a'+i+']');
      audio.push('[a'+i+']');
    }
  }
  let stream=joinVisuals(clips,filters,fps);
  stream=await addLayers(t,stream,{filters,input,generated,w,h,fps,dir,image});
  if(preview&&!quick){
    filters.push('['+stream+"]select='eq(n,"+(selected.offset+selected.local)+")'[still]");
    stream='still';
  }
  if(!preview){
    filters.push(audio.join('')+'concat=n='+audio.length+':v=0:a=1[base]');
    mixTimeline(t,input,filters,fps,!!meter);
  }
  args.push('-filter_complex',filters.join(';'),'-map','['+stream+']');
  if(preview)args.push('-frames:v','1','-threads','1');
  else args.push('-map','[a]','-c:v','libx264','-threads','2','-preset',proxy?'ultrafast':'veryfast','-crf',proxy?'28':'20','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart');
  const name='captions-'+randomUUID()+'.ass';
  try {
    if(t.captions?.cues.length){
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
      args[idx]+=';'+label+'settb=1/'+fps+',setpts=N,ass='+name+'[captioned]';
      args[args.indexOf('-map')+1]='[captioned]';
    }
    if(range||delivery && !preview && !proxy){
      delivery=range||delivery;
      const graph=args.indexOf('-filter_complex')+1,map=args.indexOf('-map')+1;
      const start=delivery.startFrame??0,end=delivery.endFrame??duration(t);
      const video=['trim=start_frame='+start+':end_frame='+end,'setpts=PTS-STARTPTS'];
      if(delivery.width)video.push('scale='+delivery.width+':'+delivery.height+':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos','pad='+delivery.width+':'+delivery.height+':(ow-iw)/2:(oh-ih)/2','setsar=1');
      if(delivery.fps && delivery.fps!==fps){
        const frames=Math.max(1,Math.round((end-start)*delivery.fps/fps));
        video.push('tpad=stop_mode=clone:stop_duration=1','fps='+delivery.fps,'trim=end_frame='+frames);
      }
      args[graph]+=';'+args[map]+video.join(',')+'[delivered];[a]atrim=start='+start/fps+':end='+end/fps+',asetpts=PTS-STARTPTS[deliveredAudio]';
      args[map]='[delivered]';
      args[args.indexOf('[a]')]='[deliveredAudio]';
    }
    if(meter){
      const graph=args.indexOf('-filter_complex')+1;
      args[graph]+=';[deliveredAudio]asplit[encodedAudio][postMeter];[preMeter]atrim=start='+range.startFrame/fps+':end='+range.endFrame/fps+',asetpts=PTS-STARTPTS[preRange]';
      args[args.indexOf('[deliveredAudio]')]='[encodedAudio]';
    }
    const graphIndex=args.indexOf('-filter_complex');
    await fs.writeFile(path.join(dir,'filters.txt'),args[graphIndex+1]);
    args.splice(graphIndex,2,'-filter_complex_script','filters.txt');
    const outputs=[out];
    if(meter)for(const [label,file] of [['postMeter',meter.post],['preRange',meter.pre]])outputs.push('-map','['+label+']','-ar','48000','-ac','2','-f','f32le',file);
    await runCommand(resolveFfmpegPath(),[...args,...outputs],{cwd:dir,signal,errorMessage:'Could not render the timeline. Check the clip sources and trim points.'});
  }finally{await fs.remove(path.join(dir,name));}
  return selected?(selected.offset+selected.local)/fps:0;
}
module.exports={renderSequence};