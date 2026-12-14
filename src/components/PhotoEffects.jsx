import React,{useEffect,useRef,useState} from 'react';
import CutoutPanel,{loadMatte} from './PhotoCutout';
import processing from '../../electron/shared/layerEffects.cjs';

export function EffectImage({href,effects,...props}){
  const [plane,setPlane]=useState(null);
  const [decoded,setDecoded]=useState(null),[preview,setPreview]=useState(null),[error,setError]=useState('');
  const active=!!(effects?.mask||effects?.levels||effects?.curve||effects?.channels||effects?.adjustments);
  useEffect(()=>{
    let live=true;
    setDecoded(null);setPlane(null);setPreview(null);setError('');
    if(active)window.localAIHub.editorProjects.photoThumbnail({url:href}).then(async res=>{
      if(!res.ok)throw Error(res.message);
      const img=new Image();img.src=res.data;await img.decode();
      const matte=effects?.mask?.shape==='matte'?await loadMatte(effects.mask.filePath,img.width,img.height):null;
      if(live){setPlane(matte);setDecoded(img);}
    }).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[href,active,effects?.mask?.filePath]);
  useEffect(()=>{
    if(!active||!decoded||(effects?.mask?.shape==='matte'&&plane?.filePath!==effects.mask.filePath))return;
    const canvas=document.createElement('canvas');
    canvas.width=decoded.width;canvas.height=decoded.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(decoded,0,0);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    processing.processBand(pixels.data,canvas.width,canvas.height,0,plane?{...effects,mask:{...effects.mask,plane}}:effects);
    ctx.putImageData(pixels,0,0);setPreview(canvas.toDataURL());
  },[decoded,plane,JSON.stringify(effects)]);
  if(error)return <text x={props.x||0} y={(props.y||0)+18} fill="white">{error}</text>;
  return <image {...props} href={active?preview:href}/>;
}
export default function PhotoEffects({recipe,setRecipe,layer,sourceUrl,cutout}){
  const fx=(layer?layer.effects:recipe.sourceEffects)||{};
  const [mode,setMode]=useState('rectangle'),[radius,setRadius]=useState(.08),[gesture,setGesture]=useState([]);
  const active=useRef(null),sel=recipe.selection||{shape:'all'};
  const url=layer?'file:///'+layer.filePath.replace(/\\/g,'/').split('/').map((s,i)=>i?encodeURIComponent(s):s).join('/'):sourceUrl;
  function setFx(change){setRecipe(r=>layer?{...r,strokes:r.strokes.map(s=>s.id===layer.id?{...s,effects:{...s.effects,...change}}:s)}:{...r,sourceEffects:{...r.sourceEffects,...change}});}
  const setSelection=s=>setRecipe(r=>({...r,selection:s,selectionLayerId:layer?.id}));
  function point(e){const b=e.currentTarget.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-b.left)/b.width)),Math.max(0,Math.min(1,(e.clientY-b.top)/b.height))];}
  function done(e){
    if(!active.current)return;
    const pts=active.current.concat([point(e)]);active.current=null;setGesture([]);
    if(mode==='paint'||mode==='erase'){const mask=fx.mask||{shape:'all'};setFx({mask:{...mask,paint:[...(mask.paint||[]),{mode,radius,points:pts}]}});}
    else if(mode==='freehand'){if(pts.length>=3)setSelection({shape:mode,points:pts});}
    else setSelection({shape:mode,points:[pts[0],pts.at(-1)]});
  }
  const slider=(label,value,min,max,set)=><label className="photo-slider" key={label}><span>{label}</span><output>{Number(value.toFixed(2))}</output><input type="range" min={min} max={max} step=".01" value={value} onChange={e=>set(+e.target.value)}/></label>;
  const levels={black:0,white:1,gamma:1,...fx.levels};
  const outline=gesture.length?gesture:sel.points||[];
  const shape=gesture.length?mode:sel.shape,first=outline[0],last=outline.at(-1);
  return <><CutoutPanel {...{recipe,setRecipe,layer,url,fx,cutout}}/><details className="photo-effects"><summary>{layer?'Image layer':'Source'} mask and tone</summary><fieldset disabled={layer?.locked}>
    <label>Selection or mask brush<select value={mode} onChange={e=>{const m=e.target.value;setMode(m);if(m==='color')setSelection({shape:'color',color:'#ffffff',tolerance:.1});}}>
      {['rectangle','ellipse','freehand','color','paint','erase'].map(m=><option key={m}>{m}</option>)}</select></label>
    <div className="mask-pad" onPointerDown={e=>{if(layer?.locked||mode==='color')return;e.currentTarget.setPointerCapture(e.pointerId);active.current=[point(e)];setGesture(active.current);}}
      onPointerMove={e=>{if(!active.current)return;const p=point(e);active.current=['rectangle','ellipse'].includes(mode)?[active.current[0],p]:[...(active.current.length<254?active.current:active.current.filter((_,i)=>i%2===0)),p];setGesture(active.current);}}
      onPointerCancel={()=>{active.current=null;setGesture([]);}} onPointerUp={done}>
      <img src={url} alt="Draw on the source to select or edit its layer mask" draggable={false}/>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" stroke="cyan" strokeWidth="1">
      {first&&(['rectangle','ellipse'].includes(shape)?(shape==='rectangle'?<rect x={Math.min(first[0],last[0])*100} y={Math.min(first[1],last[1])*100} width={Math.abs(last[0]-first[0])*100} height={Math.abs(last[1]-first[1])*100}/>:<ellipse cx={(first[0]+last[0])*50} cy={(first[1]+last[1])*50} rx={Math.abs(first[0]-last[0])*50} ry={Math.abs(first[1]-last[1])*50}/>):<polyline points={outline.map(([x,y])=>x*100+','+y*100).join(' ')}/>)}</svg></div>
    {sel.shape==='color'&&<><label>Selection color<input type="color" value={sel.color} onChange={e=>setSelection({...sel,color:e.target.value})}/></label>{slider('Color tolerance',sel.tolerance??.1,0,1,tolerance=>setSelection({...sel,tolerance}))}</>}
    {['paint','erase'].includes(mode)?slider('Brush radius',radius,.01,.5,setRadius):<>{sel.shape!=='matte'&&slider('Selection feather',sel.feather||0,0,.5,feather=>setSelection({...sel,feather}))}<label><input type="checkbox" checked={!!sel.invert} onChange={e=>setSelection({...sel,invert:e.target.checked})}/> Invert selection</label></>}
    <div className="photo-actions"><button onClick={()=>setFx({mask:sel})}>Apply selection as mask</button><button disabled={!fx.mask} onClick={()=>setFx({mask:undefined})}>Remove mask</button></div>
    <details><summary>Adjustments and levels</summary>{['brightness','contrast','saturation','temperature'].map(k=>slider(k[0].toUpperCase()+k.slice(1),fx.adjustments?.[k]||0,-1,1,v=>setFx({adjustments:{...fx.adjustments,[k]:v}})))}
    {slider('Black point',levels.black,0,levels.white-.01,black=>setFx({levels:{...levels,black}}))}
    {slider('White point',levels.white,levels.black+.01,1,white=>setFx({levels:{...levels,white}}))}
    {slider('Gamma',levels.gamma,.1,4,gamma=>setFx({levels:{...levels,gamma}}))}
    <Curve points={fx.curve} change={curve=>setFx({curve})}/>
    {['red','green','blue'].map(key=><Curve key={key} label={key[0].toUpperCase()+key.slice(1)+' curve'} points={fx.channels?.[key]} change={curve=>setFx({channels:{...fx.channels,[key]:curve}})}/>)}</details>
    {layer&&<label>Blend mode<select value={fx.blend||'normal'} onChange={e=>setFx({blend:e.target.value})}>{['normal','multiply','screen','overlay','darken','lighten'].map(m=><option key={m}>{m}</option>)}</select></label>}
  </fieldset></details></>;
}
function Curve({label='Tone curve',points=[[0,0],[1,1]],change}){
  const [index,setIndex]=useState(0),idx=Math.min(index,points.length-1);
  return <details><summary>{label}</summary><svg viewBox="0 0 100 100" style={{width:'100%',height:110,background:'#111'}} aria-label={label+'. Click to add a control point.'} onClick={e=>{
    const b=e.currentTarget.getBoundingClientRect(),x=Math.round((e.clientX-b.left)/b.width*100)/100,y=Math.max(0,Math.min(1,1-(e.clientY-b.top)/b.height));
    if(points.length>=16||points.some(p=>p[0]===x)||x<=0||x>=1)return;
    const next=[...points,[x,y]].sort((a,b)=>a[0]-b[0]);change(next);setIndex(next.findIndex(p=>p[0]===x));
  }} preserveAspectRatio="none"><polyline fill="none" stroke="cyan" points={points.map(([x,y])=>x*100+','+(1-y)*100).join(' ')}/></svg>
    <label>Control point<select value={idx} onChange={e=>setIndex(+e.target.value)}>{points.map(([x],i)=><option key={x} value={i}>{x}</option>)}</select></label>
    <label className="photo-slider"><span>Output</span><output>{Number(points[idx][1].toFixed(2))}</output><input type="range" min="0" max="1" step=".01" value={points[idx][1]} onChange={e=>change(points.map((p,i)=>i===idx?[p[0],+e.target.value]:p))}/></label>
    <div className="photo-actions"><button disabled={idx===0||idx===points.length-1} onClick={()=>change(points.filter((_,i)=>i!==idx))}>Remove point</button>
    <button onClick={()=>change(undefined)}>Reset curve</button></div></details>;
}

