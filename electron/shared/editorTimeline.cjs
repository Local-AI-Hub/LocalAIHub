const {MEDIA_COMPOSITION_XFADE_TRANSITIONS,MEDIA_COMPOSITION_UNSTABLE_XFADE_TRANSITIONS}=require('./sceneTransitions.cjs');
const transitions=MEDIA_COMPOSITION_XFADE_TRANSITIONS.filter(v=>!MEDIA_COMPOSITION_UNSTABLE_XFADE_TRANSITIONS.includes(v));
const pictureTransitions=["fade","wipeleft","wiperight","wipeup","wipedown"];
const sound=require('./editorSound.cjs');
const clock=require('./editorClock.cjs');
const fps = 30;
const tracks = ['visual','narration','music'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const neutral = {zoom:1,x:0.5,y:0.5};
const frame = seconds => Math.round(seconds * fps);
const seconds = frames => frames / fps;
function duration(t){
  let visual=t.tracks[0].clips.reduce((n,c)=>n+c.frames,0);
  for(const tr of t.tracks)if(tr.kind==='picture')for(const c of tr.clips)visual=Math.max(visual,c.at+c.frames);
  if(!t.autoLength)return visual;
  return Math.max(visual,0,...t.tracks.slice(1).flatMap(tr=>positions(tr,t).map(({at,c})=>at+c.frames)),
    ...[t.captions,...(t.subtitleTracks||[])].flatMap(v=>v?.cues||[]).map(c=>Math.ceil(c.end*(t.settings?.fps||30)-1e-8)));
}
function integer(v,min,max) {
  if (!Number.isInteger(v)||v<min||v>max) throw Error('Choose a timeline position or length within two hours.');
  return v;
}
function settings(value){
  const rate=clock.parse(value.fps);
  if(value.dropFrame&&!clock.canDrop(rate))throw Error('Drop-frame requires 30000/1001 or 60000/1001.');
  if(![value.width,value.height].every(n=>Number.isInteger(n)&&n>=2&&n<=4096&&n%2===0))throw Error('Use even sequence dimensions up to 4096 pixels and a supported frame rate.');
  return {width:value.width,height:value.height,fps:rate,...(!Number.isInteger(rate)?{timebase:clock.text(rate)}:{}),...(value.dropFrame?{dropFrame:true}:{}),...(value.fit==='cover'?{fit:'cover'}:{})};
}
const layerTrack=kind=>kind==='overlay'||kind==='title';
const audioTrack=kind=>['narration','music','effects'].includes(kind);
const motionDefault={x:.5,y:.5,scale:1,opacity:1,ease:'linear'};
function number(value,min,max,label){
  if(!Number.isFinite(value)||value<min||value>max)throw Error('Choose '+label+' between '+min+' and '+max+'.');
  return value;
}
function keyframes(values,frames,kind){
  if(!Array.isArray(values)||values.length>32)throw Error('Use up to 32 motion keys on each clip.');
  let previous=-1;
  return values.map(k=>{
    const frame=integer(k.frame,0,frames-1);
    if(frame<=previous)throw Error('Put each motion key on a different frame in ascending order.');
    previous=frame;
    const {x,y,scale,opacity,ease}={...motionDefault,...k};
    if(!['linear','smooth','hold','easeIn','easeOut'].includes(ease))throw Error('Choose a supported keyframe easing.');
    return {frame,x:number(x,0,1,'horizontal position'),y:number(y,0,1,'vertical position'),
      scale:number(scale,kind==='visual'?1:.02,4,'scale'),opacity:number(opacity,0,1,'opacity'),ease};
  });
}
function keysOf(c){
  if(c.keys?.length)return c.keys;
  const start={...motionDefault,...c.start,scale:c.start?.zoom??1,frame:0};
  return c.frames===1?[start]:[start,{...motionDefault,...c.end,scale:c.end?.zoom??1,frame:c.frames-1}];
}
function motionAt(c,frame){
  const keys=keysOf(c);
  const end=keys.findIndex(k=>k.frame>frame);
  if(end<=0)return keys[end===0?0:keys.length-1];
  const a=keys[end-1],b=keys[end],p=(frame-a.frame)/(b.frame-a.frame);
  const weight={hold:0,smooth:p*p*(3-2*p),linear:p,easeIn:p*p,easeOut:p*(2-p)}[a.ease];
  return Object.fromEntries(['x','y','scale','opacity'].map(k=>[k,a[k]+(b[k]-a[k])*weight]));
}
function positions(track,t){
  let offset=0;
  const cuts=t&&track.kind!=='visual'?new Map(t.tracks.filter(tr=>tr.kind==="visual"||tr.kind==="picture").flatMap(tr=>positions(tr)).map(({c,at})=>[c.id,at])):null;
  return track.clips.map(c=>{
    const anchor=c.syncId||c.cutId;
    const at=anchor&&cuts?cuts.get(anchor)+(c.syncId?c.syncOffset||0:c.offset||0):c.at??offset;
    offset=at+c.frames;
    return {c,at};
  });
}
function keepLockedCuts(previous,next){
  for(const locked of previous.tracks.filter(tr=>tr.locked&&tr.clips.some(c=>c.cutId||c.syncId))){
    const after=next?.tracks.find(tr=>tr.id===locked.id);
    if(!after)throw Error('Unlock the linked track before removing it.');
    const times=new Map(positions(after,next).map(({c,at})=>[c.id,at]));
    if(positions(locked,previous).some(({c,at})=>(c.cutId||c.syncId)&&times.get(c.id)!==at))throw Error('Unlock the track before moving its linked media.');
  }
}
function gainAt(keys,frame){
  const i=keys.findIndex(k=>k.frame>=frame);
  if(i===-1)return keys.at(-1).gain;
  if(!i)return keys[0].gain;
  const a=keys[i-1],b=keys[i];return a.gain+(b.gain-a.gain)*(frame-a.frame)/(b.frame-a.frame);
}
function gainSlice(keys,start,end){
  return [{frame:0,gain:gainAt(keys,start)},...keys.filter(k=>k.frame>start&&k.frame<end-1).map(k=>({...k,frame:k.frame-start})),...(end-start>1?[{frame:end-start-1,gain:gainAt(keys,end-1)}]:[])];
}
function resizeClip(c,frames){
  const next={...c,frames};
  if(!Number.isInteger(frames)||frames<1)return next;
  for(const field of ['fadeIn','fadeOut'])if(c[field])next[field]=Math.min(c[field],frames);
  if(c.gainKeys?.some(k=>k.frame>=frames))next.gainKeys=gainSlice(c.gainKeys,0,frames);
  if(c.fx&&frames<c.frames)next.fx=require('./videoFx.cjs').slice(c.fx,0,frames);
  if((c.grade?.secondary?.keys||c.grade?.stack)&&frames<c.frames)next.grade=require('./regionTrack.cjs').slice(c.grade,0,frames);
  if(c.transition)next.transition={...c.transition,frames:Math.min(c.transition.frames,frames)};
  if(c.keys?.some(k=>k.frame>=frames)){
    const last=frames-1;
    next.keys=[...c.keys.filter(k=>k.frame<last),{...motionDefault,...motionAt(c,last),frame:last}];
  }
  return next;
}
function validate(t) {
  const ids=new Set();
  function id(value) {
    if (!uuid.test(value)||ids.has(value)) throw Error('Use unique IDs for the sequence, tracks and clips.');
    ids.add(value);return value;
  }
  if (!Array.isArray(t?.tracks)||t.tracks.length<3||t.tracks.length>64) throw Error('Include visual, narration and music tracks with up to 64 tracks total.');
  const format=t.settings?settings(t.settings):undefined;
  const limit=clock.limit(format?.fps||fps);
  if(t.tracks.reduce((sum,tr)=>sum+(tr.clips?.length||0),0)>4096||JSON.stringify(t).length>8000000)
    throw Error('Keep the timeline within 4,096 clips and 8 million characters of edit data.');
  const markers=(t.markers||[]).map(m=>{
    if(typeof m.name!=='string'||!m.name.trim()||m.name.length>100)throw Error('Enter a marker name of up to 100 characters.');
    return {id:id(m.id),name:m.name.trim(),frame:integer(m.frame,0,limit-1)};
  });
  if(markers.length>512)throw Error('Use up to 512 markers.');
  const anchors=new Set(t.tracks.filter(tr=>tr?.kind==='visual'||tr?.kind==='picture').flatMap(tr=>Array.isArray(tr.clips)?tr.clips.filter(c=>c&&!c.gap).map(c=>c.id):[]));
  const result={...(t.dialogueEdits?{dialogueEdits:require('./dialogue.cjs').history(t.dialogueEdits)}:{}),...(t.color?{color:require('./videoGrade.cjs').color(t.color)}:{}),...(markers.length?{markers}:{}),...(t.buses!=null?{buses:sound.busMix(t.buses)}:{}),...(t.autoLength===true?{autoLength:true}:{}),...(format?{settings:format}:{}),...(t.captions?{captions:require('./editorCaptions.cjs').validate(t.captions)}:{}),id:id(t.id),tracks:t.tracks.map((track,index)=>{
    if((index<3?track.kind!==tracks[index]:!['picture','overlay','title','effects','music','narration'].includes(track.kind))||!Array.isArray(track.clips)||track.clips.length>1024) throw Error('Choose a supported track with up to 1,024 clips.');
    const mix={};
    if(track.kind==='picture'){
      if(track.audioMute)mix.audioMute=true;
      if(track.angleCuts!=null){
        if(!Array.isArray(track.angleCuts)||track.angleCuts.length>256)throw Error('Use up to 256 camera switches per track.');
        let last=-1;
        mix.angleCuts=track.angleCuts.map(k=>{
          if(typeof k?.visible!=='boolean')throw Error('Specify camera visibility.');
          last=integer(k.frame,last+1,limit-1);return {frame:last,visible:k.visible};
        });
      }
    }
    if(track.bus!=null){
      if(layerTrack(track.kind)||!sound.names(t.buses).includes(track.bus))throw Error('Route audio directly to dialogue, music or effects.');
      mix.bus=track.bus;
    }
    if(track.sends!=null){
      if(layerTrack(track.kind)||typeof track.sends!=='object'||Array.isArray(track.sends))throw Error('Choose audio bus sends.');
      mix.sends={};
      for(const [name,gain] of Object.entries(track.sends)){
        if(!sound.names(t.buses).includes(name))throw Error('Choose an existing sound bus.');
        mix.sends[name]=number(gain,0,2,'send level');
      }
    }
    if(track.sound!=null){
      if(layerTrack(track.kind))throw Error('Choose a track with audio.');
      mix.sound=sound.sound(track.sound);
    }
    if(!layerTrack(track.kind)){
      if(track.volume!=null)mix.volume=number(track.volume,0,4,'track volume');
      for(const key of ['mute','solo'])if(track[key])mix[key]=true;
      if(track.kind==='music'&&track.duck)mix.duck=true;
    }
    if(track.name!=null){if(typeof track.name!=='string'||!track.name.trim()||track.name.length>80)throw Error('Use a track name of up to 80 characters.');mix.name=track.name.trim();}
    return {...mix,id:id(track.id),kind:track.kind,locked:!!track.locked,clips:track.clips.map(c=>{
      const visual=index===0,picture=track.kind==="picture",layer=layerTrack(track.kind),title=track.kind==='title';
      if(c.filePath!=null && (typeof c.filePath!=='string'||/^[/\\]{2}/.test(c.filePath)||!(/^[A-Za-z]:[\\/]|^\/(?!\/)/).test(c.filePath)||/[\x00-\x1f]/.test(c.filePath))) throw Error('Choose a local media file for each clip.');
      const ext=(c.filePath||'').split('.').pop().toLowerCase();
      if(c.filePath && !((visual||picture||layer)?/^(png|jpg|jpeg|gif|webp|avif|bmp|tiff?|mxf|mp4|m4v|mkv|webm|avi|mov|wmv|mpe?g)$/:/^(wav|mp3|m4a|aac|ogg|opus|flac|aiff?|wma|mxf|mp4|mov|webm|mkv)$/).test(ext)) throw Error('Choose a supported media file for this track.');
      if(!visual&&!title&&!c.filePath&&!(picture&&c.nestedId)) throw Error(picture||layer?'Choose an image or video source.':'Choose an audio source.');
      const clip={id:id(c.id),filePath:c.filePath||null,inFrame:integer(c.inFrame,0,2592000),frames:integer(c.frames,1,limit)};
      if(c.nestedId!=null){
        if(!uuid.test(c.nestedId)||(!visual&&!picture)||c.gap||c.compound||c.multicam||c.speed||c.freeze||c.fx?.ramp)throw Error('Place a saved child on a regular speed picture track.');
        clip.nestedId=c.nestedId;
      }
      if(c.channels!=null){
        if(layer||c.gap||!Array.isArray(c.channels)||c.channels.length!==2)throw Error('Choose a left and right input channel for an audio source.');
        clip.channels=c.channels.map(v=>integer(v,0,15));
      }
      if(c.audioStream!=null){
        if(layer||c.gap||c.multicam)throw Error('Choose a picture with embedded sound or an audio placement.');
        clip.audioStream=integer(c.audioStream,0,63);
      }
      if(c.timestampConform!=null){
        if(typeof c.timestampConform!=='boolean'||(!visual&&!picture&&track.kind!=='overlay')||c.gap)throw Error('Choose timestamp conform on a video clip.');
        if(c.timestampConform)clip.timestampConform=true;
      }
      if(c.compound!=null){
        const {projectId,revision,name}=c.compound;
        if(!visual||c.gap||c.multicam||!c.filePath||c.freeze||c.speed||c.fx?.ramp||typeof name!=='string'||name.length>200)
          throw Error('Use a regular-speed picture placement for a compound.');
        if(!uuid.test(projectId))throw Error('Choose a valid child project.');
        clip.compound={projectId,revision:integer(revision,1,Number.MAX_SAFE_INTEGER),name};
      }
      if(c.multicam!=null){
        const {angle,other,delta}=c.multicam;
        const camera=file=>typeof file==='string'&&/^(?:[A-Za-z]:[\\/]|\/(?!\/))[^\x00-\x1f]+\.(?:mxf|mp4|mov|mkv|webm|avi|m4v|wmv|mpg|mpeg)$/i.test(file);
        if(!visual||c.gap||c.speed||c.freeze||c.fx?.ramp||!['A','B'].includes(angle)||!camera(c.filePath)||
          !camera(other?.filePath)||other.filePath.toLowerCase()===c.filePath.toLowerCase())
          throw Error('Use two different regular-speed video sources for interview angles.');
        if(clip.inFrame+integer(delta,-limit,limit)<0)throw Error('This edit starts before the other camera.');
        clip.multicam={angle,other:{filePath:other.filePath},delta};
      }
      if(c.takes!=null){
        if(!audioTrack(track.kind)||!Array.isArray(c.takes)||c.takes.length>16)throw Error('Keep up to 16 alternate takes per audio clip.');
        clip.takes=c.takes.map(({filePath,audioStream})=>{
          if(typeof filePath!=='string'||!(/^(?:[A-Za-z]:[\\/]|\/(?!\/))[^\x00-\x1f]+\.(?:wav|mp3|m4a|aac|ogg|opus|flac|aiff?|wma|mxf|mp4|mov|webm|mkv)$/i.test(filePath)))throw Error('Select a local alternate audio file.');
          return {filePath,...audioStream!=null?{audioStream:integer(audioStream,0,63)}:{}};
        });
      }
      if(c.sampleEdit!=null){
        if(!audioTrack(track.kind))throw Error('Use a timed audio track for sample edits.');
        const {delay=0,skip=0,length,keys=[]}=c.sampleEdit;
        if(!Array.isArray(keys)||keys.length>32)throw Error('Use up to 32 sample gain points.');
        let prev=-1;
        clip.sampleEdit={delay:integer(delay,0,48000),skip:integer(skip,0,48000),
          ...(length!=null?{length:integer(length,1,345600000)}:{}),
          keys:keys.map(k=>({sample:prev=integer(k.sample,prev+1,345600000),gain:number(k.gain,0,4,'sample gain')}))};
      }
      if(c.sound!=null){
        if(layer||c.gap)throw Error('Choose a clip with audio.');
        clip.sound=sound.sound(c.sound);
      }
      if(c.speed!=null||c.freeze){
        if(!visual&&!picture||c.gap)throw Error('Choose a picture clip for speed or freeze.');
        if(c.speed!=null)clip.speed=number(c.speed,.25,4,'playback speed');
        if(c.freeze)clip.freeze=true;
      }
      if(c.fx)clip.fx=require('./videoFx.cjs').validate(c.fx,clip,track.kind);
      if(c.grade){
        if(c.gap||(!visual&&!picture&&track.kind!=='overlay'))throw Error('Choose a picture clip to grade.');
        clip.grade=require('./videoGrade.cjs').grade(c.grade,clip.frames);
      }
      if(c.correction){
        if(!visual&&!picture&&track.kind!=='overlay')throw Error('Choose a picture for color correction.');
        clip.correction={brightness:number(c.correction.brightness??0,-1,1,'brightness'),contrast:number(c.correction.contrast??1,0,3,'contrast'),saturation:number(c.correction.saturation??1,0,3,'saturation')};
      }
      if(c.gainKeys?.length){
        if(layer||!Array.isArray(c.gainKeys)||c.gainKeys.length>64)throw Error('Use up to 64 gain keys on an audio-bearing clip.');
        let last=-1;
        clip.gainKeys=c.gainKeys.map(k=>{
          const frame=integer(k.frame,last+1,clip.frames-1);last=frame;
          return {frame,gain:number(k.gain,0,4,'automated gain')};
        });
      }
      if(c.gap){
        if(!visual||c.filePath)throw Error('Gaps belong on the main visual track and have no source.');
        clip.gap=true;
      }
      if(c.syncId){
        if(visual||picture||c.cutId||!anchors.has(c.syncId))throw Error('Link to an existing visual clip.');
        clip.syncId=c.syncId;clip.syncOffset=integer(c.syncOffset??0,-limit,limit);
      }
      if(title){
        if(c.filePath||typeof c.text!=='string'||!c.text.trim()||c.text.length>2000)throw Error('Enter up to 2,000 characters for the title.');
        if(!/^#[a-f0-9]{6}$/i.test(c.color||'#ffffff'))throw Error('Use a hex title color.');
        if(c.design){
          const {font='Arial',box='#000000',opacity=.6,padding=1}=c.design;
          if(!/^[\p{L}\p{N} _-]{1,64}$/u.test(font)||!/^#[a-f0-9]{6}$/i.test(box))throw Error('Choose a title font and box color.');
          clip.design={font,box,opacity:number(opacity,0,1,'box opacity'),padding:number(padding,0,10,'box padding')};
        }
        clip.text=c.text;clip.color=c.color||'#ffffff';clip.fontSize=number(c.fontSize??.08,.01,.5,'title size');
      }
      if(visual||picture||layer){
        if(c.keys?.length)clip.keys=keyframes(c.keys,clip.frames,track.kind);
      }
      if((visual||picture)&&c.transition){
        if(picture&&!pictureTransitions.includes(c.transition.type))throw Error('Choose a dissolve or directional wipe on an independent picture track.');
        if(!transitions.includes(c.transition.type))throw Error('Choose a supported transition.');
        clip.transition={type:c.transition.type,frames:integer(c.transition.frames,1,clip.frames)};
        if(visual&&c.transition.type==='fade'&&c.transition.inOffset)
          clip.transition.inOffset=integer(c.transition.inOffset,1,Math.min(c.transition.frames,clip.frames-1));
      }
      if(!layer){
        for(const k of ['fadeIn','fadeOut'])if(c[k])clip[k]=integer(c[k],1,clip.frames);
        if(c.gain!=null)clip.gain=number(c.gain,0,4,'clip gain');
        if(track.kind==='music'&&c.loop)clip.loop=true;
      }
      if(track.kind==='effects'&&c.cutId){
        if(!t.tracks[0].clips.some(v=>v.id===c.cutId))throw Error('Attach the sound to an existing visual cut or detach it first.');
        clip.cutId=c.cutId;clip.offset=integer(c.offset??0,-limit,limit);
      }
      if(!visual) clip.at=integer(c.at??0,0,limit-1);
      else for(const key of ['start','end']){
        const f=c[key]||neutral;
        if(![f.zoom,f.x,f.y].every(Number.isFinite)||f.zoom<1||f.zoom>4||f.x<0||f.x>1||f.y<0||f.y>1) throw Error('Choose valid camera framing for each clip.');
        clip[key]={zoom:f.zoom,x:f.x,y:f.y};
      }
      return clip;
    })};
  })};
  if(t.busPairs){
    if(!Array.isArray(t.busPairs)||t.busPairs.length<2||t.busPairs.length>8||new Set(t.busPairs).size!==t.busPairs.length||t.busPairs.some(k=>!sound.names(t.buses).includes(k)))throw Error('Choose two to eight distinct stereo buses.');
    result.busPairs=t.busPairs.slice();
  }
  if(t.startTimecode!=null)result.startTimecode=integer(t.startTimecode,0,86400*(format?.fps||30));
  if(t.subtitleTracks){
    if(!Array.isArray(t.subtitleTracks)||t.subtitleTracks.length>12)throw Error('Use up to twelve additional subtitle tracks.');
    result.subtitleTracks=t.subtitleTracks.map(require('./editorCaptions.cjs').validate);
    const all=[result.captions,...result.subtitleTracks].filter(Boolean);
    if(new Set(all.map(v=>v.id)).size!==all.length||all.reduce((n,v)=>n+v.cues.length,0)>10000)throw Error('Use unique subtitle tracks and up to 10,000 total cues.');
  }
  if(t.adjustmentClips){
    if(!Array.isArray(t.adjustmentClips)||t.adjustmentClips.length>12)throw Error('Use up to twelve adjustment clips.');
    result.adjustmentClips=t.adjustmentClips.map(a=>{
      const at=integer(a.at,0,limit-1),frames=integer(a.frames,1,limit-at);
      const grade=require('./videoGrade.cjs').grade(a.grade||{},frames);
      if(grade.lut||grade.secondary?.keys||grade.stack?.some(s=>s.keys||s.planeKeys||s.type==='opacity'||s.matte))throw Error('Use static adjustment grades without LUT files, opacity or tracking.');
      return {id:id(a.id),at,frames,grade,disabled:!!a.disabled};
    });
  }
  if(t.library){
    if(!Array.isArray(t.library)||t.library.length>48)throw Error('Keep up to 48 reusable looks and titles.');
    result.library=t.library.map(v=>{
      if(typeof v.name!=='string'||!v.name.trim()||v.name.length>64)throw Error('Name each saved look or title.');
      if(v.grade){
        const grade=require('./videoGrade.cjs').grade(v.grade,limit);
        if(grade.lut)throw Error('Remove external LUT references before saving a portable grade.');
        return {name:v.name,grade};
      }
      const title=validate({id:t.id,tracks:t.tracks.slice(0,3).map((tr,i)=>({kind:tr.kind,id:tr.id,clips:i?[]:[{id:'00000000-0000-4000-8000-000000000000',gap:true,inFrame:0,frames:1}]})).concat([{id:v.id,kind:'title',clips:[v.title]}])}).tracks[3].clips[0];
      return {name:v.name,id:v.id,title};
    });
  }
  for(const tr of result.tracks.slice(1))for(const {c,at} of positions(tr,result))if(c.syncId)c.at=integer(at,0,limit-1);
  if((!result.autoLength&&!duration(result))||duration(result)>limit)throw Error('Keep the visual sequence between one frame and two hours.');
  return result;
}
function atTime(t,position) {
  let offset=0;
  const f=Math.max(0,Math.min(duration(t)-1,position));
  for(const clip of t.tracks[0].clips){if(f<offset+clip.frames)return {clip,offset,local:f-offset};offset+=clip.frames;}
}
module.exports={pictureTransitions,gainSlice,validate,frame,seconds,tracks,duration,atTime,neutral,fps,positions,keysOf,motionAt,layerTrack,audioTrack,motionDefault,transitions,keepLockedCuts,resizeClip};
