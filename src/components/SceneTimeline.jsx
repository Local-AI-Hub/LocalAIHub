import sourceClock from '../../electron/shared/sourceFrames.cjs';
import IntegerField from './IntegerField';
import {Inserts,Routing,BusMixer,RepairTake} from './SoundPost';
import ProductionControls from './ProductionControls';
import Interview from './Interview';
import clock from '../../electron/shared/editorClock.cjs';
import VideoEffects from './VideoEffects';
import Grading from './Grading';
import {MarkerControls,TimingControls} from './StudioControls';
import {CameraSync,Audition,PictureEdit,ClipPrecision} from './SequencePrecision';
import {assetDrag} from './EditorMediaBin';
import operations from '../../electron/shared/editorOperations.cjs';
import {DeliveryControls} from './EditorDelivery';
import React,{useEffect,useRef,useState} from 'react';

import timeline from '../../electron/shared/editorTimeline.cjs';



import {Filmstrip,Waveform,Ruler,elapsedTime,trackLanes} from './SequenceLanes';
import TimelineClipControls,{TransitionFields} from './TimelineClipControls';
import Dialogue from './Dialogue';
import CaptionTrack from './CaptionTrack';

const still=/\.(png|jpe?g|bmp|webp|gif|tiff?|avif)$/i;

const base=file=>file?.split(/[\\/]/).pop();

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));

function aspectSize({width,height},ratio){
  const edge=Math.max(width,height);
  return ratio>=1?{width:edge,height:2*Math.round(edge/ratio/2)}:{width:2*Math.round(edge*ratio/2),height:edge};
}
export default function SceneTimeline({recipe,setRecipe,project,prepareProxy,prepareFrame,precision,grading,interview,repairCopy,prepareRange}){

  const t=recipe.timeline,fps=t.settings?.fps||30,length=timeline.duration(t),total=Math.max(1,length);

  const positions=track=>timeline.positions(track,t);
  const [selection,setSelection]=useState(t.tracks[0].clips[0]?.id);
  const [panel,setPanel]=useState('Selection');
  const [inspect,changeInspect]=useState('clip'),[cueId,setCueId]=useState('');
  const [quality,setQuality]=useState(0),[playing,setPlaying]=useState(false);
  const [height,setHeight]=useState(()=>clamp(Number(localStorage.getItem('hub-timeline-height'))||40,22,70));
  const workspace=useRef(null),scrollArea=useRef(null);
  function setInspect(value){setPanel('Selection');changeInspect(value);}
  function select(id){setSelection(id);setInspect('clip');}
  function selectCue(id){setCueId(id);setInspect('captions');}
  function resize(percent){const n=clamp(percent,22,70);setHeight(n);localStorage.setItem('hub-timeline-height',String(n));}

  const [cursor,setCursor]=useState(0),[zoom,setZoom]=useState(1),[snap,setSnap]=useState(true);

  const [meta,setMeta]=useState({}),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);

  const [sources,setSources]=useState({});
  const [proxy,setProxy]=useState(null);

  const cache=useRef(new Map()),screen=useRef(),proxyPlayer=useRef(),latest=useRef(t);

  latest.current=t;

  const f=clamp(cursor,0,total-1);

  const active=timeline.atTime(t,f);

  const track=t.tracks.find(tr=>tr.clips.some(c=>c.id===selection))||t.tracks[0];

  const selected=positions(track).find(v=>v.c.id===selection);

  const clip=selected?.c;

  const source=c=>c.gap||c.nestedId||c.text!=null?null:c.filePath||project.asset.filePath;

  const file=active?source(active.clip):null,url=sources[file]||meta[file]?.url||(file===project.asset.filePath?project.fileUrl:'');

  const burnIn=recipe.delivery?.burnIn!==false;
  const proxyUrl=proxy?.timeline===t&&proxy.burnIn===burnIn&&proxy.quality===quality?proxy.url:'';

  useEffect(()=>{
    if(!playing||!proxyUrl)return;
    let animation;
    function tick(){
      const video=proxyPlayer.current;
      if(!video||video.paused)return;
      const next=clamp((proxy.start||0)+Math.floor(video.currentTime*fps),0,(proxy.end||total)-1);
      setCursor(next);
      const scroll=scrollArea.current;
      if(scroll&&zoom>1){
        const header=scroll.querySelector('.track-heading').offsetWidth;
        const x=header+(scroll.scrollWidth-header)*next/total;
        if(x>scroll.scrollLeft+scroll.clientWidth-3||x<scroll.scrollLeft+header)scroll.scrollLeft=x-header;
      }
      animation=requestAnimationFrame(tick);
    }
    tick();return ()=>cancelAnimationFrame(animation);
  },[playing,proxyUrl,total,fps,zoom]);
  async function info(path,audioStream=0){
    const key=audioStream?path+'|stream'+audioStream:path;

    if(!cache.current.has(key)){

      const pending=window.localAIHub.editorProjects.clipInfo({filePath:path,audioStream}).then(res=>{

        if(!res.ok)throw Error(res.message);

        setMeta(m=>({...m,[key]:res.data}));return res.data;

      }).catch(e=>{cache.current.delete(key);throw e;});

      cache.current.set(key,pending);

    }

    return cache.current.get(key);

  }

  useEffect(()=>{

    // Waveform extraction can decode the full soundtrack. Bound simultaneous
    // imports and let a new edit drop obsolete queued work.
    let live=true;
    const paths=new Set([project.asset.filePath,...t.tracks.flatMap(tr=>tr.clips.map(source)).filter(Boolean)]);
    const tasks=[...paths].map(p=>[p,0]);
    for(const tr of t.tracks)for(const c of tr.clips)if(!c.nestedId&&c.audioStream)tasks.push([source(c),c.audioStream]);
    const queue=tasks.values();
    async function load(){
      while(live){
        const entry=queue.next();
        if(entry.done)return;
        try{await info(...entry.value);}catch(e){if(live)setMessage(e.message);}
      }
    }
    for(let i=0;i<Math.min(3,paths.size);i++)load();
    return ()=>{live=false;};

  },[t,project.asset.filePath]);

  function seek(pos){
    if(busy)cancelPreview();

    const n=clamp(Math.round(pos),0,total-1);setCursor(n);

    if(proxyPlayer.current){
      proxyPlayer.current.pause();
      if(proxy?.end){preparation.current?.abort();setProxy(null);setBusy(false);}
      else proxyPlayer.current.currentTime=n/fps;
    }

  }

  function syncVideo(){

    if(screen.current&&active)screen.current.currentTime=(active.clip.inFrame+(active.clip.freeze?0:active.local*(active.clip.speed||1)))/fps;

  }

  useEffect(()=>{syncVideo();},[file,f,t]);

  function replaceTimeline(next,ratio=1){
    let delivery=recipe.delivery;
    if(delivery?.endFrame!=null&&!timeline.duration(next))delivery=undefined;
    if(delivery?.endFrame!=null){
      const length=timeline.duration(next);
      const startFrame=Math.min(length-1,Math.round(delivery.startFrame*ratio));
      const endFrame=Math.min(length,Math.max(startFrame+1,Math.round(delivery.endFrame*ratio)));
      delivery={...delivery,startFrame,endFrame};
    }
    setRecipe({...recipe,timeline:next,delivery});
  }

  function commit(tracks,autoLength=t.autoLength){

    try{const next=timeline.validate({...t,autoLength,tracks});timeline.keepLockedCuts(t,next);replaceTimeline(next);setMessage('');}

    catch(e){setMessage(e.message);}

  }

  function modify(tr,clips){

    if(tr.locked)return;

    commit(t.tracks.map(x=>x.id===tr.id?{...x,clips}:x));

  }

  function patch(change){

    if(clip)modify(track,track.clips.map(c=>c.id===clip.id?{...(change.frames!=null?timeline.resizeClip(c,change.frames):c),...change}:c));

  }

  async function add(tr,replace=false,paths,position=f){

    try{

      if(tr.locked)return;
      if(tr.kind==='title'){
        if(paths)throw Error('Use the title track controls to add text.');
        const c={id:crypto.randomUUID(),filePath:null,inFrame:0,at:f,frames:Math.min(Math.round(fps*2),t.autoLength?clock.limit(fps)-f:total-f),text:'Title',color:'#ffffff',fontSize:.08};
        modify(tr,[...tr.clips,c]);select(c.id);return;
      }
      const visualFile=['visual','picture','overlay'].includes(tr.kind);
      if(!paths){
        const picked=await window.localAIHub.pickPipelineFile({kind:visualFile?'file':'audio'});
        if(!picked.ok)throw Error(picked.message);
        if(!picked.data?.filePath)return;
        paths=[picked.data.filePath];
      }
      const added=[];
      let at=tr.kind==='visual'?tr.clips.reduce((sum,c)=>sum+c.frames,0):position;
      for(const filePath of paths){
        const m=await info(filePath);
        if(visualFile?!m.width:!m.audio)throw Error(visualFile?'Choose an image or video.':'Choose a file with audio.');
        const stream=m.streams?.find(s=>s.codec_type===(visualFile?'video':'audio'));
        const frames=sourceClock.streamFrames(stream,m.durationSeconds||m.frames/30,fps);
        if(latest.current!==t)throw Error('The timeline changed during import. Import the files again.');
        if(replace){patch({filePath,inFrame:0,frames:Math.min(clip.frames,frames)});return;}
        const n=Math.min(clock.limit(fps)-at,frames);
        if(n<1)throw Error('The sequence is at its duration limit.');
        added.push({id:crypto.randomUUID(),filePath,inFrame:0,frames:n,...(tr.kind==='visual'?{start:timeline.neutral,end:timeline.neutral}:{at})});
        at+=n;
      }
      commit(t.tracks.map(track=>track.id===tr.id?{...tr,clips:[...tr.clips,...added]}:track),true);select(added[0].id);
    }catch(e){setMessage(e.message);}

  }

  const preparation=useRef();
  function cancelPreview(){
    preparation.current?.abort();
    preparation.current=null;setBusy(false);
  }
  useEffect(()=>{
    setBusy(false);setPlaying(false);
    return ()=>preparation.current?.abort();
  },[t,quality,burnIn]);
  const queued=useRef();
  async function windowAt(start,job){
    const end=Math.min(total,start+Math.round(fps*6));
    const fields={startFrame:start,endFrame:end,size:quality||'auto',progressive:true,playerToken:crypto.randomUUID()};
    const cancel=()=>prepareRange({...fields,stopPlayer:true}).catch(()=>{});
    job.signal.addEventListener('abort',cancel,{once:true});
    let res;
    try{res=await prepareRange(fields);}
    finally{job.signal.removeEventListener('abort',cancel);}
    if(job.signal.aborted||latest.current!==t)return;
    return {timeline:t,burnIn,url:res.url,quality,size:res.size,segments:res.segments,start,end,job};
  }
  function showWindow(win){
    if(!win||win.job.signal.aborted)return;
    setCursor(win.start);setProxy(win);
    queued.current=win.end<total?windowAt(win.end,win.job).catch(e=>({error:e.message})):null;
  }
  async function advance(){
    setPlaying(false);
    if(!proxy.end||!queued.current||proxy.job.signal.aborted)return;
    setBusy(true);
    const next=await queued.current;
    if(proxy.job.signal.aborted)return;
    setBusy(false);
    if(next?.error)setMessage(next.error);else showWindow(next);
  }
  async function play(){
    if(busy){cancelPreview();return;}


    const player=proxyUrl && proxyPlayer.current;
    if(player && !player.paused){player.pause();return;}
    if(player&&proxy.end&&!player.ended){await player.play();return;}
    preparation.current?.abort();
    // Revalidate linked files on every playback request, even at the same revision.
    const job=new AbortController();
    preparation.current=job;
    setMessage('');setBusy(true);

    try{

      if(total>fps*12){
        showWindow(await windowAt(f>=total-1?0:f,job));return;
      }
      const res=await prepareProxy(quality||'auto',job.signal);

      if(job.signal.aborted || latest.current!==t)return;
      if(player && proxyUrl===res.url){
        if(f>=total-1)player.currentTime=0;
        await player.play();
      }else setProxy({timeline:t,burnIn,url:res.url,quality,size:res.size,segments:res.segments});

    }catch(e){if(!job.signal.aborted)setMessage(e.message);}
    finally{if(!job.signal.aborted)setBusy(false);}

  }

  function split(){

    const cutFrame=snapped(f,true);

    precision({kind:'splitClip',id:clip.id,frame:cutFrame});

  }

  function remove(){

    precision({kind:'rippleDelete',id:clip.id});

  }

  function duplicate(){

    const c={...clip,id:crypto.randomUUID(),...(clip.cutId?{offset:(clip.offset||0)+clip.frames}:{}),...(clip.syncId?{syncOffset:clip.syncOffset+clip.frames}:{}),...(track.kind==='visual'?{}:{at:selected.at+clip.frames})};

    modify(track,track.clips.flatMap(x=>x.id===clip.id?[x,c]:[x]));select(c.id);

  }

  function reorder(by){

    const next=structuredClone(recipe),index=track.clips.findIndex(x=>x.id===clip.id)+by;
    if(index<0||index>=track.clips.length)return;
    operations.apply(next,{kind:'moveClip',id:clip.id,index});
    commit(next.timeline.tracks);

  }

  function snapped(n,cut=false){

    return snap?operations.snapFrame(t,n,selection,cut?undefined:f):n;

  }

  const pose=active?timeline.motionAt(active.clip,active.local):timeline.motionDefault,cam={...pose,zoom:pose.scale};
  const composited=!!(active?.clip.nestedId||t.adjustmentClips?.length||t.subtitleTracks?.length)||!!(active?.clip.timestampConform||meta[file]?.variableRate)||!!(burnIn&&t.captions?.cues.length&&prepareFrame)||!!t.color||t.tracks.some(tr=>(tr.kind==='picture'||timeline.layerTrack(tr.kind))&&tr.clips.length)||t.tracks[0].clips.some(c=>c.transition||c.fx||c.grade||c.correction||c.freeze||c.speed);
  const [frameImage,setFrameImage]=useState(null);
  const renderQueue=useRef({busy:false,next:null}),frameFn=useRef(prepareFrame);
  frameFn.current=prepareFrame;
  useEffect(()=>{
    if(!composited||proxyUrl||!frameFn.current)return;
    let valid=true;
    const q=renderQueue.current;
    async function drain(){
      if(q.busy)return;
      q.busy=true;
      try{while(q.next){const request=q.next;q.next=null;await request();}}finally{q.busy=false;}
    }
    const timer=setTimeout(()=>{q.next=async()=>{
      if(!valid)return;
      try{const result=await frameFn.current(f/fps);if(valid)setFrameImage({url:'data:image/jpeg;base64,'+result.preview.data,t,f,burnIn});}
      catch(e){if(valid)setMessage(e.message);}
    };drain();},120);
    return ()=>{valid=false;clearTimeout(timer);};
  },[t,f,composited,proxyUrl,fps,burnIn]);
  const patchTrack=(tr,fields)=>commit(t.tracks.map(x=>x.id===tr.id?{...x,...fields}:x));

  const controls='ghost-button';

  const primary=meta[project.asset.filePath];

  const aspect=t.settings?t.settings.width/t.settings.height:primary?.width&&primary?.height?primary.width/primary.height:16/9;

  function sequenceSettings(settings){

    try{

      const ratio=settings.fps/fps, convert=n=>clock.convert(n,fps,settings.fps);

      if(ratio!==1&&t.tracks.some(tr=>tr.clips.some(c=>c.nestedId)))throw Error('Live children need the same timebase. Remove their placements before changing frame rate.');
      if(ratio!==1&&t.tracks.some(tr=>tr.locked))throw Error('Unlock tracks before changing sequence frame rate.');

      const tracks=ratio===1?t.tracks:t.tracks.map(tr=>({...tr,angleCuts:tr.angleCuts?.map(k=>({...k,frame:convert(k.frame)})),clips:positions(tr).map(({at,c})=>({...c,inFrame:convert(c.inFrame),frames:Math.max(1,convert(at+c.frames)-convert(at)),...(c.at!=null?{at:Math.max(0,convert(c.at))}:{}),...(c.cutId?{offset:convert(c.offset||0)}:{}),...(c.syncId?{syncOffset:convert(c.syncOffset)}:{}),
        ...(c.multicam?{multicam:{...c.multicam,delta:convert(c.inFrame+c.multicam.delta)-convert(c.inFrame)}}:{}),
        ...(c.transition?{transition:{...c.transition,frames:Math.max(1,convert(c.transition.frames))}}:{}),
        ...(c.fadeIn?{fadeIn:convert(c.fadeIn)}:{}),...(c.fadeOut?{fadeOut:convert(c.fadeOut)}:{}),
        ...(c.fx?{fx:Object.fromEntries(Object.entries(c.fx).map(([kind,value])=>[kind,value?.keys?{...value,keys:Array.from(new Map(value.keys.map(k=>{
          const frame=Math.min(Math.max(0,convert(at+c.frames)-convert(at)-(kind==='ramp'?0:1)),convert(k.frame));return [frame,{...k,frame}];
        })).values())}:value]))}:{}),
        ...(c.grade?.secondary?.keys||c.grade?.stack?{grade:{...c.grade,
          stack:c.grade.stack?.map(stage=>{
            const out={...stage};
            for(const k of ['keys','planeKeys'])if(stage[k])out[k]=Array.from(new Map(stage[k].map(key=>{
              const frame=Math.min(Math.max(0,convert(at+c.frames)-convert(at)-1),convert(key.frame));
              return [frame,{...key,frame}];
            })).values());
            return out;
          }),secondary:c.grade.secondary?.keys?{...c.grade.secondary,
          keys:Array.from(new Map(c.grade.secondary.keys.map(k=>{const frame=Math.min(Math.max(0,convert(at+c.frames)-convert(at)-1),convert(k.frame));return [frame,{...k,frame}];})).values())}:c.grade.secondary}}:{}),
        ...(c.gainKeys?{gainKeys:Array.from(new Map(c.gainKeys.map(k=>{const frame=Math.min(Math.max(0,convert(at+c.frames)-convert(at)-1),convert(k.frame));return [frame,{...k,frame}];})).values())}:{}),
        ...(c.keys?{keys:Array.from(new Map(c.keys.map(k=>{const frame=Math.min(Math.max(0,convert(at+c.frames)-convert(at)-1),convert(k.frame));return [frame,{...k,frame}];})).values())}:{})}))}));

      replaceTimeline(timeline.validate({...t,settings,tracks,adjustmentClips:t.adjustmentClips?.map(a=>({...a,at:convert(a.at),frames:Math.max(1,convert(a.at+a.frames)-convert(a.at))})),markers:t.markers?.map(m=>({...m,frame:convert(m.frame)}))}),ratio);setCursor(convert(f));setMessage('');

    }catch(e){setMessage(e.message);}

  }

  const format=t.settings||{width:Math.max(2,Math.round((primary?.width||1280)/2)*2),height:Math.max(2,Math.round((primary?.height||720)/2)*2),fps};

  function drop(e,tr){

    e.preventDefault();

    if(tr.locked){setMessage('Unlock this track before importing or moving clips.');return;}
    const asset=project.media?.find(a=>a.id===e.dataTransfer.getData(assetDrag));
    if(asset||e.dataTransfer.files.length){
      const b=e.currentTarget.getBoundingClientRect();
      const at=clamp(Math.round((e.clientX-b.left)*length/b.width),0,length);
      add(tr,false,asset?[asset.filePath]:Array.from(e.dataTransfer.files,file=>file.path),at);return;
    }
    const id=e.dataTransfer.getData('text/plain'),from=tr.clips.findIndex(c=>c.id===id);

    if(from<0){
      if(tr.kind==='picture'&&t.tracks.some(x=>x.kind==='picture'&&x.clips.some(c=>c.id===id))){
        const b=e.currentTarget.getBoundingClientRect();
        const frame=clamp(Math.round((e.clientX-b.left)*total/b.width),0,total-1);
        precision({kind:'moveClip',id,trackId:tr.id,frame,snap});
      }
      return;
    }
    if(tr.clips[from].syncId){setMessage('Move the visual anchor or unlink this clip first.');return;}

    const box=e.currentTarget.getBoundingClientRect();

    const at=clamp(Math.round((e.clientX-box.left)*total/box.width),0,total-1);

    if(tr.kind==='visual'){

      const to=positions(tr).findIndex(x=>at<x.at+x.c.frames),list=[...tr.clips];

      list.splice(to,0,list.splice(from,1)[0]);modify(tr,list);

    }else modify(tr,tr.clips.map(c=>{
      if(c.id!==id)return c;
      const pos=clamp(snapped(at),0,total-1);
      return c.cutId?{...c,offset:pos-timeline.positions(t.tracks[0]).find(v=>v.c.id===c.cutId).at}:{...c,at:pos};
    }));

    select(id);

  }

  const captionProps={track:t.captions,frame:f,fps,total,seek,report:setMessage,selected:cueId,select:selectCue,
    change:captions=>setRecipe({...recipe,timeline:{...t,captions}})};
  const splitAt=snapped(f,true);
  const canSplit=inspect==='clip'&&clip&&!track.locked&&splitAt>selected.at&&splitAt<selected.at+clip.frames;
  function moveCut(tr,index,at){
    if(tr.locked||index<1)return;
    const previous=tr.clips[index-1],position=positions(tr)[index].at;
    try{
      const resized=timeline.resizeClip(previous,Math.max(1,previous.frames+at-position));
      modify(tr,tr.clips.map(c=>c.id===previous.id?resized:c));
    }catch(e){setMessage(e.message);}
  }
  function cutHandle(e,tr,index,at){
    e.stopPropagation();e.preventDefault();
    const handle=e.currentTarget,b=handle.parentElement.getBoundingClientRect(),x=e.clientX;
    handle.setPointerCapture(e.pointerId);
    setSelection(tr.clips[index].id);setInspect('transition');seek(at);
    handle.onpointermove=event=>{handle.style.transform='translateX('+(event.clientX-x)+'px)';};
    const clear=()=>{handle.onpointermove=null;handle.onpointerup=null;handle.onpointercancel=null;handle.style.transform='';};
    handle.onpointercancel=clear;
    handle.onpointerup=event=>{clear();const delta=Math.round((event.clientX-x)*total/b.width);
      if(delta){
        const target=at+delta;
        const edges=[...(t.captions?.cues||[]).flatMap(c=>[Math.ceil(c.start*fps-1e-8),Math.ceil(c.end*fps-1e-8)]),
          ...t.tracks.filter(other=>other.id!==tr.id).flatMap(other=>positions(other).filter(({c})=>!c.cutId).flatMap(({at,c})=>[at,at+c.frames]))];
        const nearest=edges.reduce((best,n)=>Math.abs(n-target)<Math.abs(best-target)?n:best,Infinity);
        moveCut(tr,index,snap&&Math.abs(nearest-target)<=3?nearest:target);
      }};
  }
  const linked=t.tracks.filter(tr=>tr.kind==='effects').flatMap(tr=>tr.clips.filter(c=>c.cutId&&c.cutId===clip?.id));
  const label=(c,tr,i)=>{const name=base(source(c))||'';
    return c.nestedId?'Live · '+(tr.name||c.nestedId.slice(0,8)):c.gap?'Gap':c.text||(/(?:[a-f0-9]{8}-[a-f0-9]{4}-|^editor-)/i.test(name)?tr.kind+' '+(i+1):name);};
  return <div ref={workspace} className="editor-docks video-workspace text-sm" style={{'--timeline-height':height+'%'}}><section className="editor-sequence" aria-label="Sequence workspace">
    <div className="editor-monitor" onDragOver={e=>{if(e.dataTransfer.types.includes('Files')||e.dataTransfer.types.includes(assetDrag))e.preventDefault();}}
      onDrop={e=>{const asset=project.media?.find(a=>a.id===e.dataTransfer.getData(assetDrag));if(!asset&&!e.dataTransfer.files.length)return;e.preventDefault();const visual=t.tracks[0];
        if(visual.locked){setMessage('Unlock the visual track before importing files.');return;}
        add(visual,false,asset?[asset.filePath]:Array.from(e.dataTransfer.files,file=>file.path));}}>
    {(busy||composited&&!proxyUrl&&(frameImage?.burnIn!==burnIn||frameImage?.t!==t||frameImage?.f!==f))&&<small role="status" className="preview-state">
      {busy?(proxyUrl?'Showing previous preview. ':'')+'Preparing '+(quality?quality+' px':'adaptive')+' playback… ':''}{composited&&!proxyUrl&&(frameImage?.burnIn!==burnIn||frameImage?.t!==t||frameImage?.f!==f)?frameImage?'Previous frame shown':'Base footage shown':''}
    </small>}
    {!length&&<button className="empty-sequence-import" disabled={t.tracks[0].locked} onClick={()=>add(t.tracks[0])}>Import image or video</button>}

    <div className="relative mx-auto overflow-hidden bg-black" style={{containerType:"size",aspectRatio:aspect,width:'min(100%, '+100*aspect+'cqh)'}}>

      {proxyUrl?<video key={proxy.start??-1} ref={proxyPlayer} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={advance} src={proxyUrl} className="h-full w-full object-contain" onLoadedMetadata={e=>{const v=e.currentTarget;v.currentTime=proxy.end?0:(f===total-1?0:f)/fps;v.play().catch(e=>setMessage(e.message));}}

        onTimeUpdate={e=>setCursor(clamp((proxy.start||0)+Math.floor(e.currentTarget.currentTime*fps),0,(proxy.end||total)-1))}/>:

        composited&&frameImage?<img className="h-full w-full object-contain" src={frameImage.url} alt="Composited timeline frame"/>:url&&(still.test(file)?<img src={url} alt="Timeline frame" className="h-full w-full object-contain" style={{objectFit:t.settings?.fit==='cover'?'cover':'contain',opacity:cam.opacity,transform:'scale('+cam.zoom+')',transformOrigin:cam.x*100+'% '+cam.y*100+'%'}}/>:

          <video key={url} ref={screen} src={url} muted onLoadedMetadata={syncVideo} className="h-full w-full object-contain" style={{objectFit:t.settings?.fit==='cover'?'cover':'contain',opacity:cam.opacity,transform:'scale('+cam.zoom+')',transformOrigin:cam.x*100+'% '+cam.y*100+'%'}}/>)}

      {burnIn&&!proxyUrl&&!composited&&t.captions?.cues.filter(c=>c.start<=f/fps&&c.end>f/fps).map(c=>{

        const style=t.captions.style;

        return <div key={c.id} className="pointer-events-none absolute inset-x-2 whitespace-pre-wrap text-center" style={{top:style.position==='top'?'5%':style.position==='middle'?'50%':undefined,bottom:style.position==='bottom'?'5%':undefined,transform:style.position==='middle'?'translateY(-50%)':undefined,fontFamily:style.font,color:style.color,fontSize:style.size+'cqh',textShadow:'0 1px 2px black'}}>{c.text}</div>;

      })}

    </div>

    </div><div className="editor-transport flex flex-wrap items-center gap-2">

      <button title="Previous frame" aria-label="Previous frame" onClick={()=>seek(f-1)}>&#x23EE;</button>
      <button disabled={!length} className="play-control" onClick={()=>play().catch(e=>setMessage(e.message))}>{busy?'Cancel preview':playing&&proxyUrl?'Pause':'Play'}</button>
      <button title="Next frame" aria-label="Next frame" onClick={()=>seek(f+1)}>&#x23ED;</button>
      <output title={'Frame '+f+' at '+clock.text(fps)+' fps · '+elapsedTime(f,fps)+' / '+elapsedTime(length,fps)}>{clock.format(f,fps,t.settings?.dropFrame)} / {clock.format(length,fps,t.settings?.dropFrame)}</output>
      <form className="flex gap-1" onSubmit={e=>{
        e.preventDefault();
        try{
          const target=clock.decode(e.currentTarget.elements.tc.value.trim(),fps,!!t.settings?.dropFrame);
          if(target>=length)throw Error('Choose a timecode inside the sequence.');
          seek(target);setMessage('');
        }catch(error){setMessage(error.message);}
      }}>
        <input aria-label="Go to timecode" className="store-input w-32" name="tc" placeholder={t.settings?.dropFrame?'HH:MM:SS;FF':'HH:MM:SS:FF'} maxLength={11}/>
        <button type="submit">Go</button>
      </form>
      <Audition frame={f} length={length} fps={fps} quality={quality||640} revision={project.revision} pause={()=>proxyPlayer.current?.pause()} prepare={prepareRange} report={setMessage}/>
      <label>Preview <select aria-label="Preview quality" value={quality} onChange={e=>{proxyPlayer.current?.pause();setQuality(+e.target.value);}}>
        <option value="0">Auto (memory and effects)</option>{[360,640,720,960].map(n=><option key={n} value={n}>{n} px</option>)}</select></label>
      {proxyUrl&&<small>{proxy.end?("Frames "+proxy.start+"–"+(proxy.end-1)+" · "):""}{proxy.size} px limit {proxy.segments&&(' · '+proxy.segments.hits+' segments reused, '+proxy.segments.rendered+' rendered')}</small>}
    </div></section>
    <section className="sequence-timeline" aria-label="Timeline">
      <div className="timeline-divider" role="separator" aria-label="Timeline height" aria-orientation="horizontal" aria-valuemin="22" aria-valuemax="70" aria-valuenow={Math.round(height)} tabIndex="0"
        onKeyDown={e=>{if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();resize(height+(e.key==='ArrowUp'?2:-2));}}}
        onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){const box=workspace.current.getBoundingClientRect();resize(100*(box.bottom-e.clientY)/box.height);}}}/>
      <div className="timeline-tools"><strong>Timeline</strong>
        <button disabled={!canSplit} onClick={split}>Split at playhead</button>
        <MarkerControls markers={t.markers||[]} frame={f} seek={seek} apply={precision}/>
        <CameraSync t={t} frame={f} apply={precision}/>
        <PictureEdit t={t} project={project} frame={f} apply={precision} locked={t.tracks[0].locked}/>
        <select aria-label="Add track"  value="" onChange={e=>{if(e.target.value)precision({kind:'addTrack',trackKind:e.target.value});}}>
          <option value="">Add track…</option>{['picture','overlay','title','effects','narration','music'].map(k=><option key={k}>{k}</option>)}</select>
        <label><input type="checkbox" checked={snap} onChange={e=>setSnap(e.target.checked)}/> Snap</label>
        <label>Zoom <input aria-label="Timeline zoom" type="range" min="1" max="10" value={zoom} onChange={e=>setZoom(+e.target.value)}/></label>
      </div>
      <div className="timeline-scroll" ref={scrollArea}><div className="sequence-grid" style={{width:'calc('+zoom*100+'% - '+(zoom-1)+' * var(--track-head))'}}>
        <div className="track-heading ruler-heading">Tracks</div><Ruler total={total} fps={fps} zoom={zoom} frame={f} seek={seek}/>
        {t.tracks.map(tr=>{
          const entries=trackLanes(positions(tr)),lanes=entries.reduce((n,v)=>Math.max(n,v.lane+1),1);
          return <React.Fragment key={tr.id}><div className="track-heading" data-locked={tr.locked}>
            <div><button className="track-name" aria-label={'Inspect '+tr.kind+' track'} onClick={()=>{setSelection(tr.id);setInspect('track');}}>{tr.name||tr.kind}</button>
              <button title={'Add '+tr.kind+' clip'} aria-label={'Add '+tr.kind+' clip'} disabled={tr.locked} onClick={()=>add(tr)}>+</button></div>
            <div><button aria-label={(tr.locked?'Unlock ':'Lock ')+tr.kind} aria-pressed={tr.locked} onClick={()=>patchTrack(tr,{locked:!tr.locked})}>{tr.locked?'Locked':'Lock'}</button>
              {!timeline.layerTrack(tr.kind)&&['mute','solo'].map(k=><button key={k} title={k+' '+tr.kind} aria-label={k+' '+tr.kind} disabled={tr.locked} aria-pressed={!!tr[k]} onClick={()=>patchTrack(tr,{[k]:!tr[k]})}>{k==='mute'?'M':'S'}</button>)}</div>
          </div><div className="sequence-lane" data-locked={tr.locked} style={{height:lanes*48}} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,tr)}
            onClick={e=>{if(e.target===e.currentTarget){const b=e.currentTarget.getBoundingClientRect();seek((e.clientX-b.left)*total/b.width);}}}>
            {!entries.length&&tr.kind!=='title'&&<button className="import-lane" disabled={tr.locked} onClick={()=>add(tr)}>{tr.kind==='visual'?'Import or drop images and video':'Import or drop '+tr.kind+' files'}</button>}
            {entries.map(({c,at,lane},i)=>{
              const path=source(c),visual=['visual','picture','overlay'].includes(tr.kind);
              return <React.Fragment key={c.id}><button className={'sequence-clip kind-'+tr.kind} aria-pressed={inspect==='clip'&&selection===c.id}
                title={c.text||base(path)} draggable={!tr.locked} onDragStart={e=>{e.dataTransfer.setData('text/plain',c.id);select(c.id);}}
                onClick={()=>{select(c.id);seek(at);}} style={{left:100*at/total+'%',width:100*c.frames/total+'%',top:48*lane+2}}>
                {visual&&!c.gap&&!c.nestedId&&<Filmstrip url={sources[path]||meta[path]?.url||(path===project.asset.filePath?project.fileUrl:'')} image={still.test(path)} clip={c} fps={fps}/>}
                {(timeline.audioTrack(tr.kind)||tr.kind==="picture"&&!tr.audioMute&&meta[path]?.audio)&&<Waveform info={meta[c.audioStream?path+'|stream'+c.audioStream:path]} clip={c} fps={fps}/>}
                <span className="sequence-clip-name">{label(c,tr,i)}</span></button>
                {tr.kind==='visual'&&i>0&&<button className="transition-handle" aria-label={'Inspect cut into '+label(c,tr,i)} title={c.transition?.type||'Cut'} style={{left:100*at/total+'%'}}
                  onPointerDown={e=>{if(!tr.locked)cutHandle(e,tr,i,at);}} onClick={()=>{setSelection(c.id);setInspect('transition');}}>{c.transition?'FX':'Cut'}</button>}
                </React.Fragment>;
            })}
          </div></React.Fragment>;
        })}
        <div className="track-heading"><button className="track-name" onClick={()=>setInspect('captions')}>Captions</button></div><CaptionTrack {...captionProps} mode="lane"/>
        <div className="sequence-playhead" style={{left:'calc('+100*f/total+'% + '+(1-f/total)+' * var(--track-head))'}}/>
      </div></div>
    </section>
    <aside className="editor-properties video-inspector" aria-label="Properties"><nav className="inspector-tabs" aria-label="Video properties">{['Selection','Sequence','Export'].map(k=><button key={k} aria-pressed={panel===k} onClick={()=>setPanel(k)}>{k}</button>)}</nav>
    {panel==='Selection'&&<><h2>{inspect==='captions'?'Captions':inspect==='transition'?'Transition':inspect==='track'?'Track':clip?track.kind+' clip':'Select a clip or track'}</h2>
    {inspect==='captions'&&<CaptionTrack {...captionProps} mode="inspector"/>}
    {inspect==='track'&&(()=>{const tr=t.tracks.find(x=>x.id===selection);return tr&&<fieldset disabled={tr.locked}><legend>{tr.kind}{tr.locked?' · locked':''}</legend>
      <label>Track name<input key={tr.id+tr.name} defaultValue={tr.name||tr.kind} maxLength={80} onBlur={e=>{if(e.target.value!==(tr.name||tr.kind))precision({kind:'renameTrack',trackId:tr.id,name:e.target.value});}}/></label>
      {t.tracks.indexOf(tr)>=3&&<><button disabled={t.tracks.indexOf(tr)===3} onClick={()=>precision({kind:'reorderTrack',trackId:tr.id,index:t.tracks.indexOf(tr)-1})}>Move track up</button><button disabled={t.tracks.at(-1)===tr} onClick={()=>precision({kind:'reorderTrack',trackId:tr.id,index:t.tracks.indexOf(tr)+1})}>Move track down</button><button disabled={!!tr.clips.length} onClick={()=>precision({kind:'removeTrack',trackId:tr.id})}>Remove empty track</button></>}
      {!timeline.layerTrack(tr.kind)&&<label>Track volume <input type="range" min="0" max="4" step=".01" value={tr.volume??1} onChange={e=>patchTrack(tr,{volume:+e.target.value})}/></label>}
      {!timeline.layerTrack(tr.kind)&&<Routing buses={t.buses} track={tr} patch={fields=>patchTrack(tr,fields)}/>}
      {tr.kind==='music'&&<label><input type="checkbox" checked={!!tr.duck} onChange={e=>patchTrack(tr,{duck:e.target.checked})}/> Duck under narration</label>}</fieldset>;})()}
    {inspect==='transition'&&clip&&<><fieldset disabled={track.locked}><TransitionFields clip={clip} patch={patch}/>
      <label>Cut at frame <input type="number" className="store-input" key={clip.id+':'+selected.at} defaultValue={selected.at} onBlur={e=>{if(e.target.value&&Number.isInteger(+e.target.value))moveCut(track,track.clips.indexOf(clip),+e.target.value);}}/></label></fieldset>
      {linked.map(c=><button key={c.id} onClick={()=>select(c.id)}>Attached sound · {base(source(c))}</button>)}</>}
    {inspect==='clip'&&track.locked&&clip&&<p className="locked-selection">This track is locked. <button onClick={()=>patchTrack(track,{locked:false})}>Unlock track</button></p>}
    {inspect==='clip'&&clip&&<fieldset disabled={track.locked} className="flex flex-wrap items-center gap-2">

      {!clip.gap&&!clip.nestedId&&!clip.multicam&&['visual','picture','overlay'].includes(track.kind)&&!still.test(source(clip))&&<label><input type="checkbox" checked={!!clip.timestampConform} onChange={e=>patch({timestampConform:e.target.checked})}/> Force timestamp conform (automatic for detected VFR)</label>}
      {!clip.gap&&!clip.multicam&&(track.kind==='visual'||track.kind==='picture'||timeline.audioTrack(track.kind))&&meta[source(clip)]?.audio&&<label>Audio stream<select value={clip.audioStream??''} onChange={e=>patch({audioStream:e.target.value===''?undefined:+e.target.value})}>
        <option value="">Default (first)</option>{meta[source(clip)].streams.filter(s=>s.codec_type==='audio').map((s,i)=><option key={i} value={i}>{i+1} · {s.codec_name} · {s.channels} ch {s.tags?.language}</option>)}</select></label>}
      {!clip.gap&&['visual','picture','overlay'].includes(track.kind)&&<Grading info={meta[source(clip)]} key={clip.id} clip={clip} patch={patch} frame={f} local={f-selected.at} timeline={t} setColor={color=>replaceTimeline({...t,color})} request={grading}/>}
      {!clip.gap&&['visual','picture','overlay'].includes(track.kind)&&<VideoEffects key={'fx'+clip.id} t={t} clip={clip} visual={track.kind==='visual'} picture={track.kind==='picture'} patch={patch} local={f-selected.at} request={grading}/>}
      {!clip.gap&&!timeline.layerTrack(track.kind)&&<Inserts value={clip.sound} patch={patch}/>}
      {track.kind==='narration'&&repairCopy&&<Dialogue key={[clip.id,clip.filePath,clip.frames,clip.inFrame,selected.at,fps].join('|')}
        clip={clip} t={t} fps={fps} at={selected.at} info={info} request={repairCopy} seek={seek} prepareRange={prepareRange}/>}
      {timeline.audioTrack(track.kind)&&<RepairTake key={[clip.id,clip.filePath,clip.inFrame,clip.frames,fps].join('|')} clip={clip} source={meta[clip.filePath]} copy={repairCopy} info={info} fps={fps}/>}
      <TimingControls clip={clip} track={track} info={meta[source(clip)]} frame={f-selected.at} apply={precision}/>
       {track.kind==='picture'&&<>
        <label>Ripple length (frames)<IntegerField value={clip.frames} min={1} onCommit={frames=>precision({kind:'trimClip',id:clip.id,frames,ripple:true})}/></label>
        <label>Transition in<select value={clip.transition?.type||''} onChange={e=>patch({transition:e.target.value?{type:e.target.value,frames:clip.transition?.frames||Math.min(10,clip.frames)}:undefined})}>
          <option value="">Cut</option>{timeline.pictureTransitions.map(type=><option key={type} value={type}>{type==='fade'?'Dissolve':type.replace('wipe','Wipe ')}</option>)}
        </select></label>
        {clip.transition&&<label>Transition frames<IntegerField min={1} max={clip.frames} value={clip.transition.frames} onCommit={frames=>patch({transition:{...clip.transition,frames}})}/></label>}
        <label><input type="checkbox" checked={!!track.audioMute} onChange={e=>patchTrack(track,{audioMute:e.target.checked})}/>Mute embedded audio only</label>
        {t.tracks.filter(x=>x.kind==='picture').length>1&&<>
          <button onClick={()=>precision({kind:'switchCamera',trackId:track.id,frame:f})}>Cut to this camera at playhead</button>
          <button onClick={()=>precision({kind:'switchCamera',trackId:track.id,frame:f,clear:true})}>Clear camera cut here</button>
          <small>All independent pictures switch together. Audio continues. Active from frames {track.angleCuts?.filter(k=>k.visible).map(k=>k.frame).join(', ')}</small>
        </>}
      </>}
      <ClipPrecision t={t} track={track} clip={clip} label={label} apply={precision}/>
      <label>Source in (frames) <IntegerField key={clip.id} className="store-input w-24" value={clip.inFrame} min={0} max={clock.limit(fps)} onInvalid={setMessage} onCommit={n=>track.kind==='picture'?precision({kind:'trimClip',id:clip.id,inFrame:n}):patch({inFrame:n})}/></label>

      <label>Length (frames) <IntegerField key={clip.id} className="store-input w-24" value={clip.frames} min={1} max={clock.limit(fps)} onInvalid={setMessage} onCommit={n=>{const frames=Math.max(1,snapped(selected.at+n)-selected.at);if(track.kind==='picture')precision({kind:'trimClip',id:clip.id,frames});else patch({frames});}}/></label>

      {track.kind!=='visual'&&!clip.cutId&&!clip.syncId&&<label>Start frame <IntegerField key={clip.id} className="store-input w-24" value={clip.at} min={0} max={clock.limit(fps)} onInvalid={setMessage} onCommit={n=>patch({at:snapped(n)})}/></label>}



      <button className={controls} onClick={duplicate}>Duplicate</button>

      <button className={controls} disabled={!t.autoLength&&track.kind==='visual'&&track.clips.length===1} onClick={remove}>Ripple delete</button>

      {track.kind==='visual'&&<><button className={controls} onClick={()=>reorder(-1)}>Earlier</button><button className={controls} onClick={()=>reorder(1)}>Later</button>

        {['start','end'].map(k=><details key={k}><summary>{k==='start'?'Start camera':'End camera'}</summary>

          {['zoom','x','y'].map(field=><label key={field}>{field} <input type="number" className="store-input w-20" min={field==='zoom'?1:0} max={field==='zoom'?4:1} step=".01" value={clip[k][field]} onChange={e=>patch({[k]:{...clip[k],[field]:+e.target.value}})}/></label>)}</details>)}</>}

      {track.kind==='visual'&&selected.at>0&&<label>Ripple cut to frame <input className="store-input w-24" key={clip.id+'-'+selected.at} type="number" defaultValue={selected.at} onBlur={e=>{
        const delta=Number(e.target.value)-selected.at;
        if(!delta)return;
        const previous=track.clips[track.clips.indexOf(clip)-1];
        modify(track,track.clips.map(c=>c===previous?timeline.resizeClip(c,c.frames+delta):c));
      }}/></label>}
      <TimelineClipControls t={t} track={track} clip={clip} local={f-selected.at} patch={patch} seek={seek} at={selected.at}/>
      {clip.multicam&&<button onClick={()=>setPanel('Sequence')}>Switch interview angle</button>}
      {clip.nestedId&&<p>Live sequence {clip.nestedId}</p>}
      {clip.compound&&<p>Compound · {clip.compound.name} · revision {clip.compound.revision}</p>}
      {!clip.nestedId&&!clip.compound&&!clip.multicam&&track.kind!=='title'&&<button className={controls} onClick={()=>add(track,true)}>Replace source</button>}

    </fieldset>}

    </>}
    {panel==='Export'&&<DeliveryControls recipe={recipe} setRecipe={setRecipe} total={length}/>}
    {interview&&<Interview projectId={project.id} media={project.media||[]} request={interview} apply={precision} fps={fps} frame={f} active={active}
      visible={panel==='Sequence'} seek={setCursor} end={length} proxies={sources} setProxies={setSources} meta={meta} info={info}/>}
    {panel==='Sequence'&&<ProductionControls t={t} frame={f} project={project} clip={clip} track={track} change={replaceTimeline} interview={interview} grading={grading} precision={precision}/>}
    {panel==='Sequence'&&<BusMixer value={t.buses} onChange={buses=>replaceTimeline({...t,buses})}/>}
    {panel==='Sequence'&&<details open><summary>Sequence settings</summary><div className="flex flex-wrap items-center gap-3">

      {['width','height'].map(k=><label key={k}>{k} (px) <input type="number" className="store-input w-24" key={format[k]} defaultValue={format[k]} min="2" max="4096" step="2" onBlur={e=>{if(+e.target.value!==format[k])sequenceSettings({...format,[k]:+e.target.value});}}/></label>)}

      <label>Aspect ratio <select value="" onChange={e=>sequenceSettings({...format,...aspectSize(format,Number(e.target.value))})}><option value="">{format.width} × {format.height}</option>{[[16,9],[9,16],[4,3],[1,1]].map(([w,h])=><option key={w+'/'+h} value={w/h}>{w}:{h}</option>)}</select></label>

      <label>Framing <select value={format.fit||'contain'} onChange={e=>sequenceSettings({...format,fit:e.target.value})}><option value="contain">Fit entire image</option><option value="cover">Fill and crop</option></select></label>
      <label>Frame rate <select value={fps} onChange={e=>sequenceSettings({...format,fps:+e.target.value,dropFrame:format.dropFrame&&clock.canDrop(+e.target.value)})}>{clock.rates.map(n=><option key={n} value={n}>{clock.text(n)}</option>)}</select></label>
      {clock.canDrop(fps)&&<label><input type="checkbox" checked={!!format.dropFrame} onChange={e=>replaceTimeline({...t,settings:{...format,dropFrame:e.target.checked}})}/> Drop-frame timecode</label>}

    </div></details>}

    </aside>
    {message&&<p className="editor-notice" role="alert">{message}</p>}

  </div>;

}