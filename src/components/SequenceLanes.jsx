import React,{useEffect,useRef,useState} from 'react';

// Bound simultaneous media elements even when a long sequence is zoomed out.
const filmQueue=new Set();
let activeFilms=0;
function pumpFilms(){
  while(activeFilms<3&&filmQueue.size){
    const job=filmQueue.values().next().value;
    filmQueue.delete(job);activeFilms++;job();
  }
}
// Decode trimmed video frames one at a time, only for clips visible in the timeline.
export function Filmstrip({url,image,clip,fps}){
  const box=useRef(null),[frames,setFrames]=useState([]);
  useEffect(()=>{
    setFrames([]);
    if(!url||image)return;
    let closed=false,video,timeout;
    const observer=new IntersectionObserver(entries=>{
      if(closed||!entries.some(e=>e.isIntersecting))return;
      observer.disconnect();
      filmQueue.add(begin);
      pumpFilms();
    });
    function release(){
      if(!video)return;
      clearTimeout(timeout);
      video.onloadeddata=video.onseeked=video.onerror=null;
      video.removeAttribute('src');video.load();video=null;
      activeFilms--;pumpFilms();
    }
    function begin(){
      video=document.createElement('video');
      video.muted=true;video.preload='metadata';
      const canvas=document.createElement('canvas');canvas.width=96;canvas.height=54;
      const samples=[];
      function sample(){
        try{
          const ctx=canvas.getContext('2d');
          ctx.drawImage(video,0,0,96,54);samples.push(canvas.toDataURL('image/jpeg',.65));
          if(samples.length===3){setFrames(samples);release();}else next();
        }catch{release();}
      }
      timeout=setTimeout(release,15000);video.onerror=release;
      function next(){
        if(closed)return;
        const t=Math.max(0,Math.min(video.duration-.001,(clip.inFrame+(clip.frames-1)*samples.length/2)/fps));
        if(!Number.isFinite(t))return release();
        if(Math.abs(video.currentTime-t)<.0001)sample();else video.currentTime=t;
      }
      video.onloadeddata=()=>{video.onloadeddata=null;next();};
      video.onseeked=nextSample;
      function nextSample(){if(!closed)sample();}
      video.src=url;
    }
    observer.observe(box.current);
    return ()=>{closed=true;observer.disconnect();filmQueue.delete(begin);release();};
  },[url,image,clip.inFrame,clip.frames,fps]);
  return <span className="filmstrip" ref={box} aria-hidden="true">{image&&url
    ?<span style={{backgroundImage:'url('+JSON.stringify(url)+')'}}/>
    :frames.map((src,i)=><img key={i} alt="" src={src}/>)}</span>;
}

export function Waveform({info,clip,fps}){
  if(!info?.peaks?.length)return null;
  const peaks=info.peaks,span=info.frames*fps/30;
  const bins=100;
  const heights=Array.from({length:bins},(_,i)=>{
    let peak=0;
    for(let j=0;j<4;j++){
      let frame=clip.inFrame+(i+j/4)*clip.frames/bins;
      if(clip.loop)frame%=span;
      peak=Math.max(peak,peaks[Math.floor(frame/span*peaks.length)]||0);
    }
    return Math.sqrt(peak)*14;
  });
  const points=heights.map((h,i)=>i+','+(16-h)).concat(heights.map((h,i)=>(bins-1-i)+','+(16+heights[bins-1-i]))).join(' ');
  return <svg className="clip-wave" viewBox="0 0 99 32" preserveAspectRatio="none" aria-hidden="true"><polygon fill="currentColor" points={points}/></svg>;
}

export function trackLanes(entries){
  const ends=[];
  return entries.map(entry=>{
    let lane=ends.findIndex(end=>end<=entry.at);
    if(lane<0)lane=ends.length;
    ends[lane]=entry.at+entry.c.frames;
    return {...entry,lane};
  });
}

export const elapsedTime=(frame,fps)=>Number((frame/fps).toFixed(3))+" s";

export function Ruler({total,fps,zoom,frame,seek}){
  const ref=useRef(null),[width,setWidth]=useState(800);
  useEffect(()=>{
    const obs=new ResizeObserver(([e])=>setWidth(e.contentRect.width));
    obs.observe(ref.current);return ()=>obs.disconnect();
  },[]);
  const minStep=total*96/Math.max(96,width),step=[1,2,5,10,Math.round(fps),...[2,5,10,15,30,60,120,300,600].map(s=>Math.round(s*fps))].find(n=>n>=minStep)||Math.round(600*fps);
  function scrub(e){const b=e.currentTarget.getBoundingClientRect();seek((e.clientX-b.left)*total/b.width);}
  return <div className="sequence-ruler" ref={ref} role="slider" tabIndex="0" aria-label="Playhead" aria-valuemin="0" aria-valuemax={total-1} aria-valuenow={frame}
    aria-valuetext={elapsedTime(frame,fps)} onKeyDown={e=>{const n={ArrowLeft:frame-1,ArrowRight:frame+1,Home:0,End:total-1}[e.key];if(n!=null){e.preventDefault();seek(n);}}}
    onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);scrub(e);}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))scrub(e);}}>
    {Array.from({length:Math.ceil(total/step)},(_,i)=><span key={i} style={{left:100*i*step/total+'%'}}>{elapsedTime(i*step,fps)}</span>)}
  </div>;
}
