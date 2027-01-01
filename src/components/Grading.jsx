import React,{useEffect,useRef,useState} from 'react';
import regions from '../../electron/shared/regionTrack.cjs';
import './grading.css';

const colors=['#ff8278','#77eda6','#76baff'];
const clamp=v=>Math.max(-1,Math.min(1,v));
function Slider({name,value,min=-1,max=1,change}){
  return <label className="grade-slider">{name}<input type="range" min={min} max={max} step=".005" value={value}
    onChange={e=>change(+e.target.value)}/><output>{value.toFixed(3)}</output></label>;
}
function Wheel({name,value=[0,0,0],change}){
  const [r,g,b]=value,x=(2*r-g-b)/3,y=(g-b)/Math.sqrt(3);
  function move(e){
    const box=e.currentTarget.getBoundingClientRect();
    const u=2*(e.clientX-box.left)/box.width-1,v=2*(e.clientY-box.top)/box.height-1;
    const radius=Math.max(1,Math.hypot(u,v)),level=(r+g+b)/3;
    change([u,(-u+v*Math.sqrt(3))/2,(-u-v*Math.sqrt(3))/2].map(k=>clamp(level+k/radius)));
  }
  return <section className="grade-wheel">
    <strong>{name}</strong>
    <div className="grade-disc" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);move(e);}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))move(e);}}>
      <i style={{left:50+48*x+'%',top:50+48*y+'%'}}/>
    </div>
    {value.map((v,i)=><Slider key={i} name={'RGB'[i]} value={v} change={n=>change(value.map((old,k)=>i===k?n:old))}/>)}
    <button type="button" onClick={()=>change([0,0,0])}>Reset {name}</button>
  </section>;
}
function Scopes({data}){
  const canvas=useRef();
  useEffect(()=>{
    const ctx=canvas.current.getContext('2d'),n=data.size;
    ctx.fillStyle='#0a1016';ctx.fillRect(0,0,480,480);
    function draw(grid,left,top,w,h,color){
      const peak=Math.log1p(Math.max(...grid));
      ctx.fillStyle=color;
      grid.forEach((v,i)=>{
        if(!v)return;
        ctx.globalAlpha=.32+.68*Math.log1p(v)/peak;
        ctx.fillRect(left+i%n*w/n,top+Math.floor(i/n)*h/n,w/n+.5,h/n+.5);
      });
      ctx.globalAlpha=1;
    }
    ctx.font='16px sans-serif';ctx.fillStyle='#d3e6ed';
    ctx.fillText('Waveform · 100%',5,19);ctx.fillText('Cb / Cr',303,19);ctx.fillText('RGB parade',5,253);
    draw(data.waveform,4,28,261,190,'#9df2df');
    draw(data.vectorscope,282,28,190,190,'#ffd58c');
    data.parade.forEach((g,i)=>draw(g,4+i*158,265,155,205,colors[i]));
    ctx.strokeStyle='#c9edff55';
    for(let k=0;k<=4;k++)for(const [y,h,w] of [[28,190,265],[265,205,475]]){
      ctx.beginPath();ctx.moveTo(4,y+k*h/4);ctx.lineTo(w,y+k*h/4);ctx.stroke();
    }
    ctx.beginPath();ctx.arc(377,123,94,0,2*Math.PI);ctx.moveTo(282,123);ctx.lineTo(472,123);ctx.moveTo(377,28);ctx.lineTo(377,218);ctx.stroke();
  },[data]);
  return <div><canvas aria-label="Picture waveform, vectorscope and RGB parade" ref={canvas} width="480" height="480"/>
    <small>{data.space} · Frame {data.frame} · RGB averages {data.mean.map(v=>(v*100).toFixed(1)+'%').join(' / ')}</small></div>;
}
import FinishingStack from './FinishingStack';
export default function Grading({info,clip,patch,frame,local,timeline,setColor,request}){
  const stream=info?.streams?.find(v=>v.codec_type==='video');
  const g=clip.grade||{},s=g.secondary,space=timeline.color||{working:'709',output:'709'};
  const [busy,setBusy]=useState(''),[message,report]=useState(''),[data,show]=useState(null),[image,setImage]=useState(null);
  const latest=useRef();latest.current=timeline;
  useEffect(()=>{setImage(null);},[local,clip.filePath,clip.inFrame,clip.speed,clip.freeze]);
  function update(fields){patch({grade:{...g,...fields}});}
  function mask(fields){update({secondary:{...s,...fields}});}
  const here=s&&regions.position(s,local),inside=local>=0&&local<clip.frames;
  function insert(keys){
    const next=[...(s.keys||[]).filter(k=>k.frame<keys[0].frame||k.frame>keys.at(-1).frame),...keys].sort((a,b)=>a.frame-b.frame);
    if(next.length>64){report('Keep up to 64 keys. Remove earlier keys or split the clip.');return;}
    mask({keys:next});
  }
  function place(point){
    if(s.keys?.length)insert([{...here,...point,frame:local}]);
    else mask(point);
  }
  async function run(action){
    setBusy(action);report('');
    try{
      const result=await request({action,frame:action==='scopes'?frame:local,clipId:clip.id});
      if(timeline!==latest.current){report('The edit changed. Try again on the latest frame.');return;}
      if(action==='pickLut'){if(result.filePath)update({lut:{filePath:result.filePath,intensity:1}});}
      if(action==='scopes')show({...result,timeline});
      if(action==='source')setImage(result);
      if(action==='track'){
        report(result.stopped?'Tracking stopped at a weak match. Check the last position.':'Tracked through clip frame '+result.keys.at(-1).frame+'.');
        insert(result.keys);
      }
    }catch(e){report(e.message);}finally{setBusy('');}
  }
  const slider=(key,name,min,max)=> <Slider name={name} min={min} max={max} value={s[key]} change={v=>mask({[key]:v})}/>;
  return <details className="video-grade"><summary>Grading and picture scopes</summary><FinishingStack {...{clip,local,update,request}}/>
    <fieldset disabled={!!busy}>
      <button type="button" onClick={()=>run('scopes')}>Measure frame {frame}</button>
      {data&&<>{(data.frame!==frame||data.timeline!==timeline)&&<small>Previous measurement · refresh to update</small>}<Scopes data={data}/></>}
      {stream&&<small>Source · {[stream.pix_fmt,stream.color_primaries,stream.color_transfer,stream.color_space,stream.color_range].filter(Boolean).join(' · ')||'Untagged'}</small>}
      {stream?.color_transfer==='smpte2084'&&g.input!=='pq'&&<small role="alert">This source is tagged PQ. Select Rec.2020 PQ to interpret it as HDR.</small>}
      <label>Clip input <select value={g.input||'709'} onChange={e=>update({input:e.target.value})}>
        <option value="709">Rec.709</option><option value="srgb">sRGB</option><option value="slog3">S-Log3 / S-Gamut3.Cine</option><option value="logc3">Log C3 EI 800 / AWG3</option><option value="vlog">V-Log / V-Gamut</option><option value="linear2020">Linear Rec.2020</option><option value="pq">Rec.2020 PQ</option>
      </select></label>
      <label>Input range <select value={g.range||'auto'} onChange={e=>update({range:e.target.value})}>
        <option value="auto">From media</option><option value="limited">Limited</option><option value="full">Full</option></select></label>
      <label>Sequence working space <select value={space.working} onChange={e=>setColor({working:e.target.value,output:e.target.value})}>
        <option value="709">Rec.709</option><option value="pq">Rec.2020 PQ</option></select></label>
      <label>Sequence output <select value={space.output} onChange={e=>setColor({...space,output:e.target.value})}>
        <option value="709">Rec.709</option>{space.working==='pq'&&<option value="pq">Rec.2020 PQ · ProRes</option>}</select></label>
      {space.working==='pq'&&<small>Preview, PNG and H.264 use an SDR tone map. For PQ ProRes, choose clean picture or automatic with a sidecar.</small>}
      <div className="grade-wheels">{['lift','gamma','gain'].map(key=><Wheel key={key} name={key} value={g[key]} change={v=>update({[key]:v})}/>)}</div>
      <button type="button" onClick={()=>run('pickLut')}>Link 3D LUT (.cube)</button>
      {g.lut&&<><small>{g.lut.filePath}</small><Slider name="LUT mix" min={0} value={g.lut.intensity} change={intensity=>update({lut:{...g.lut,intensity}})}/>
        <button type="button" onClick={()=>update({lut:undefined})}>Remove LUT</button></>}
      <button type="button" onClick={()=>update({secondary:s?undefined:{x:.5,y:.5,rx:.15,ry:.15,feather:.25,exposure:0,saturation:1,tint:[0,0,0]}})}>{s?'Remove secondary':'Add elliptical secondary'}</button>
      {s&&<>
        <fieldset disabled={!inside}>
          <button type="button" onClick={()=>run('source')}>Show source to position mask</button>
          {image?.frame===local&&<div className="grade-mask" onClick={e=>{
            const b=e.currentTarget.getBoundingClientRect();place({x:(e.clientX-b.left)/b.width,y:(e.clientY-b.top)/b.height});
          }}><img src={'data:image/jpeg;base64,'+image.data} alt="Source frame"/><i style={{left:100*(here.x-s.rx)+'%',top:100*(here.y-s.ry)+'%',width:200*s.rx+'%',height:200*s.ry+'%'}}/></div>}
          {['x','y'].map(k=><Slider key={k} name={k.toUpperCase()} min={0} value={here[k]} change={v=>place({[k]:v})}/>)}
          <div><button type="button" onClick={()=>insert([{frame:local,...here}])}>Key position</button>
          <button type="button" disabled={clip.frames-local<2||!!clip.speed||clip.freeze} onClick={()=>run('track')}>Track forward · up to 32 frames</button></div>
          <small>{s.keys?.length||0} positions · Adjust X or Y at the playhead to correct a track.</small>
          {s.keys?.length>0&&<div><button type="button" onClick={()=>mask({keys:s.keys.filter(k=>k.frame!==local)})}>Remove current key</button>
          <button type="button" onClick={()=>mask({...here,keys:undefined})}>Hold here and clear keys</button></div>}
        </fieldset>
        {slider('rx','Radius X',.005,1)}{slider('ry','Radius Y',.005,1)}{slider('feather','Feather',0,1)}
        <label><input type="checkbox" checked={!!s.invert} onChange={e=>mask({invert:e.target.checked})}/> Correct outside</label>
        {slider('exposure','Level',-3,3)}{slider('saturation','Saturation',0,3)}
        <Wheel name="tint" value={s.tint} change={tint=>mask({tint})}/>
      </>}
      <button type="button" onClick={()=>patch({grade:undefined})}>Clear clip grade</button>
      {timeline.color&&<button type="button" onClick={()=>setColor(undefined)}>Reset sequence color</button>}
    </fieldset>
    {busy&&<small role="status">Processing {busy}…</small>}{message&&<p role="status">{message}</p>}
  </details>;
}
