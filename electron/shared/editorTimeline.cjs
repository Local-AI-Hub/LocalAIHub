const {MEDIA_COMPOSITION_XFADE_TRANSITIONS,MEDIA_COMPOSITION_UNSTABLE_XFADE_TRANSITIONS}=require('./sceneTransitions.cjs');
const transitions=MEDIA_COMPOSITION_XFADE_TRANSITIONS.filter(v=>!MEDIA_COMPOSITION_UNSTABLE_XFADE_TRANSITIONS.includes(v));
const sound=require('./editorSound.cjs');
const clock=require('./editorClock.cjs');
const fps = 30;
const tracks = ['visual','narration','music'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const neutral = {zoom:1,x:0.5,y:0.5};
const frame = seconds => Math.round(seconds * fps);
const seconds = frames => frames / fps;
function duration(t){
  const visual=t.tracks[0].clips.reduce((n,c)=>n+c.frames,0);
  if(!t.autoLength)return visual;
  return Math.max(visual,0,...t.tracks.slice(1).flatMap(tr=>positions(tr,t).map(({at,c})=>at+c.frames)),
    ...(t.captions?.cues||[]).map(c=>Math.ceil(c.end*(t.settings?.fps||30)-1e-8)));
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
  const cuts=t&&track.kind!=='visual'?new Map(positions(t.tracks[0]).map(({c,at})=>[c.id,at])):null;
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
  if(c.grade?.secondary?.keys&&frames<c.frames)next.grade=require('./regionTrack.cjs').slice(c.grade,0,frames);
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
  const result={...(t.dialogueEdits?{dialogueEdits:require('./dialogue.cjs').history(t.dialogueEdits)}:{}),...(t.color?{color:require('./videoGrade.cjs').color(t.color)}:{}),...(markers.length?{markers}:{}),...(t.buses!=null?{buses:sound.busMix(t.buses)}:{}),...(t.autoLength===true?{autoLength:true}:{}),...(format?{settings:format}:{}),...(t.captions?{captions:require('./editorCaptions.cjs').validate(t.captions)}:{}),id:id(t.id),tracks:t.tracks.map((track,index)=>{
    if((index<3?track.kind!==tracks[index]:!['overlay','title','effects','music','narration'].includes(track.kind))||!Array.isArray(track.clips)||track.clips.length>1024) throw Error('Choose a supported track with up to 1,024 clips.');
    const mix={};
    if(track.bus!=null){
      if(layerTrack(track.kind)||!sound.buses.includes(track.bus))throw Error('Route audio directly to dialogue, music or effects.');
      mix.bus=track.bus;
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
      const visual=index===0,layer=layerTrack(track.kind),title=track.kind==='title';
      if(c.filePath!=null && (typeof c.filePath!=='string'||/^[/\\]{2}/.test(c.filePath)||!(/^[A-Za-z]:[\\/]|^\/(?!\/)/).test(c.filePath)||/[\x00-\x1f]/.test(c.filePath))) throw Error('Choose a local media file for each clip.');
      const ext=(c.filePath||'').split('.').pop().toLowerCase();
      if(c.filePath && !((visual||layer)?/^(png|jpg|jpeg|gif|webp|avif|bmp|tiff?|mp4|m4v|mkv|webm|avi|mov|wmv|mpe?g)$/:/^(wav|mp3|m4a|aac|ogg|opus|flac|aiff?|wma|mp4|mov|webm|mkv)$/).test(ext)) throw Error('Choose a supported media file for this track.');
      if(!visual&&!title&&!c.filePath) throw Error('Choose an audio source.');
      const clip={id:id(c.id),filePath:c.filePath||null,inFrame:integer(c.inFrame,0,2592000),frames:integer(c.frames,1,limit)};
      if(c.compound!=null){
        const {projectId,revision,name}=c.compound;
        if(!visual||c.gap||c.multicam||!c.filePath||c.freeze||c.speed||c.fx?.ramp||typeof name!=='string'||name.length>200)
          throw Error('Use a regular-speed picture placement for a compound.');
        if(!uuid.test(projectId))throw Error('Choose a valid child project.');
        clip.compound={projectId,revision:integer(revision,1,Number.MAX_SAFE_INTEGER),name};
      }
      if(c.multicam!=null){
        const {angle,other,delta}=c.multicam;
        const camera=file=>typeof file==='string'&&/^(?:[A-Za-z]:[\\/]|\/(?!\/))[^\x00-\x1f]+\.(?:mp4|mov|mkv|webm|avi|m4v|wmv|mpg|mpeg)$/i.test(file);
        if(!visual||c.gap||c.speed||c.freeze||c.fx?.ramp||!['A','B'].includes(angle)||!camera(c.filePath)||
          !camera(other?.filePath)||other.filePath.toLowerCase()===c.filePath.toLowerCase())
          throw Error('Use two different regular-speed video sources for interview angles.');
        if(clip.inFrame+integer(delta,-limit,limit)<0)throw Error('This edit starts before the other camera.');
        clip.multicam={angle,other:{filePath:other.filePath},delta};
      }
      if(c.takes!=null){
        if(!audioTrack(track.kind)||!Array.isArray(c.takes)||c.takes.length>16)throw Error('Keep up to 16 alternate takes per audio clip.');
        clip.takes=c.takes.map(({filePath})=>{
          if(typeof filePath!=='string'||!(/^(?:[A-Za-z]:[\\/]|\/(?!\/))[^\x00-\x1f]+\.(?:wav|mp3|m4a|aac|ogg|opus|flac|aiff?|wma|mp4|mov|webm|mkv)$/i.test(filePath)))throw Error('Select a local alternate audio file.');
          return {filePath};
        });
      }
      if(c.sound!=null){
        if(layer||c.gap)throw Error('Choose a clip with audio.');
        clip.sound=sound.sound(c.sound);
      }
      if(c.speed!=null||c.freeze){
        if(!visual||c.gap)throw Error('Choose a picture clip for speed or freeze.');
        if(c.speed!=null)clip.speed=number(c.speed,.25,4,'playback speed');
        if(c.freeze)clip.freeze=true;
      }
      if(c.fx)clip.fx=require('./videoFx.cjs').validate(c.fx,clip,track.kind);
      if(c.grade){
        if(c.gap||(!visual&&track.kind!=='overlay'))throw Error('Choose a picture clip to grade.');
        clip.grade=require('./videoGrade.cjs').grade(c.grade,clip.frames);
      }
      if(c.correction){
        if(!visual&&track.kind!=='overlay')throw Error('Choose a picture for color correction.');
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
        if(visual||c.cutId||!t.tracks[0].clips.some(v=>v.id===c.syncId&&!v.gap))throw Error('Link to an existing visual clip.');
        clip.syncId=c.syncId;clip.syncOffset=integer(c.syncOffset??0,-limit,limit);
      }
      if(title){
        if(c.filePath||typeof c.text!=='string'||!c.text.trim()||c.text.length>2000)throw Error('Enter up to 2,000 characters for the title.');
        if(!/^#[a-f0-9]{6}$/i.test(c.color||'#ffffff'))throw Error('Use a hex title color.');
        clip.text=c.text;clip.color=c.color||'#ffffff';clip.fontSize=number(c.fontSize??.08,.01,.5,'title size');
      }
      if(visual||layer){
        if(c.keys?.length)clip.keys=keyframes(c.keys,clip.frames,track.kind);
      }
      if(visual&&c.transition){
        if(!transitions.includes(c.transition.type))throw Error('Choose a supported transition.');
        clip.transition={type:c.transition.type,frames:integer(c.transition.frames,1,clip.frames)};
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
  for(const tr of result.tracks.slice(1))for(const {c,at} of positions(tr,result))if(c.syncId)c.at=integer(at,0,limit-1);
  if((!result.autoLength&&!duration(result))||duration(result)>limit)throw Error('Keep the visual sequence between one frame and two hours.');
  return result;
}
function atTime(t,position) {
  let offset=0;
  const f=Math.max(0,Math.min(duration(t)-1,position));
  for(const clip of t.tracks[0].clips){if(f<offset+clip.frames)return {clip,offset,local:f-offset};offset+=clip.frames;}
}
module.exports={gainSlice,validate,frame,seconds,tracks,duration,atTime,neutral,fps,positions,keysOf,motionAt,layerTrack,audioTrack,motionDefault,transitions,keepLockedCuts,resizeClip};
