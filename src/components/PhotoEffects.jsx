import React,{useEffect,useRef,useState} from 'react';
import CutoutPanel,{usePreviewMask} from './PhotoCutout';
import processing from '../../electron/shared/layerEffects.cjs';

export function EffectImage({href,effects,...props}){
  const [decoded,setDecoded]=useState(null),[preview,setPreview]=useState(null),[error,setError]=useState('');
  const {mask,error:maskError}=usePreviewMask(effects?.mask,decoded);
  const active=!!(effects?.mask||effects?.levels||effects?.curve||effects?.channels||effects?.adjustments);
  useEffect(()=>{
    let live=true;
    setDecoded(null);setPreview(null);setError('');
    if(active)window.localAIHub.editorProjects.photoThumbnail({url:href}).then(async res=>{
      if(!res.ok)throw Error(res.message);
      const img=new Image();img.src=res.data;await img.decode();
      if(live)setDecoded(img);
    }).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[href,active,effects?.mask?.filePath]);
  useEffect(()=>{
    if(!active||!decoded||(effects?.mask&&!mask))return;
    const canvas=document.createElement('canvas');
    canvas.width=decoded.width;canvas.height=decoded.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(decoded,0,0);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    processing.processBand(pixels.data,canvas.width,canvas.height,0,{...effects,mask});
    ctx.putImageData(pixels,0,0);setPreview(canvas.toDataURL());
  },[decoded,mask,JSON.stringify(effects)]);
  if(error||maskError)return <text x={props.x||0} y={(props.y||0)+18} fill="white">{error||maskError}</text>;
  return <image {...props} href={active?preview:href}/>;
}
function SelectionPreview({selection,url}){
  const [image,setImage]=useState(null);
  const canvas=useRef(null);
  const {mask}=usePreviewMask(selection,image);
  useEffect(()=>{
    const img=new Image();let live=true;
    img.onload=()=>{if(live)setImage(img);};img.src=url;
    return ()=>{live=false;};
  },[url]);
  useEffect(()=>{
    if(!image||!mask)return;
    const c=canvas.current,ctx=c.getContext('2d'),scale=Math.min(1,600/Math.max(image.width,image.height));
    c.width=Math.max(1,Math.round(image.width*scale));c.height=Math.max(1,Math.round(image.height*scale));
    ctx.drawImage(image,0,0,c.width,c.height);
    const pixels=ctx.getImageData(0,0,c.width,c.height);
    const coverage=processing.coverage({...mask,expand:Math.round((mask.expand||0)*scale)},c.width,c.height,pixels.data,0);
    for(let i=0;i<coverage.length;i++)pixels.data.set([0,220,210,coverage[i]*.4],4*i);
    ctx.putImageData(pixels,0,0);
  },[mask,image]);
  return <canvas ref={canvas} style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}}/>;
}
function LayerStyles({fx,setFx}){
  return <details><summary>Layer styles and fill</summary>
    <label>Fill {Math.round((fx.fillOpacity??1)*100)}%<input type="range" min={0} max={1} step={.01} value={fx.fillOpacity??1} onChange={e=>setFx({fillOpacity:+e.target.value})}/></label>
    {['outline','glow','shadow'].map(key=>{
      const style=fx[key],patch=delta=>setFx({[key]:{...style,...delta}});
      return <fieldset key={key}><label><input type="checkbox" checked={!!style} onChange={e=>setFx({[key]:e.target.checked?{color:key==='shadow'?'#000000':'#ffffff',radius:key==='outline'?2:8,opacity:.85,...key==='shadow'?{x:4,y:4}:{}}:undefined})}/>{key}</label>
        {style&&<><input type="color" aria-label={key+' color'} value={style.color} onChange={e=>patch({color:e.target.value})}/>
        <label>Opacity<input type="range" min={0} max={1} step={.01} value={style.opacity} onChange={e=>patch({opacity:+e.target.value})}/></label>
        {['radius',...key==='shadow'?['x','y']:[]].map(k=><label key={k}>{k} (px)<input type="number" min={k==='radius'?1:-512} max={k==='radius'?128:512} value={style[k]} onChange={e=>patch({[k]:+e.target.value})}/></label>)}</>}
      </fieldset>;
    })}
  </details>;
}
export default function PhotoEffects({patchGroup,recipe,setRecipe,layer,sourceUrl,cutout}){
  const fx=(layer?layer.effects:recipe.sourceEffects)||{};
  const [mode,setMode]=useState('rectangle'),[radius,setRadius]=useState(.08),[gesture,setGesture]=useState([]);
  const active=useRef(null),sel=recipe.selection||{shape:'all'};
  const [open,setOpen]=useState(false);
  const [operation,choose]=useState('replace');
  const image=layer?.shape==='image';
  const url=image?'file:///'+layer.filePath.replace(/\\/g,'/').split('/').map((s,i)=>i?encodeURIComponent(s):s).join('/'):sourceUrl;
  function setFx(change){if(patchGroup)return patchGroup(change);setRecipe(r=>layer?{...r,strokes:r.strokes.map(s=>s.id===layer.id?{...s,effects:{...s.effects,...change}}:s)}:{...r,sourceEffects:{...r.sourceEffects,...change}});}
  const setSelection=s=>setRecipe(r=>({...r,selection:s,selectionLayerId:image?layer.id:undefined}));
  function draw(selection){
    if(operation==='replace'||!recipe.selection)return setSelection(selection);
    if((sel.combine?.length||0)<16)setSelection({...sel,combine:[...sel.combine||[],{op:operation,selection:{...selection,feather:sel.feather||0}}]});
  }
  function point(e){const b=e.currentTarget.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-b.left)/b.width)),Math.max(0,Math.min(1,(e.clientY-b.top)/b.height))];}
  function done(e){
    if(!active.current)return;
    const pts=active.current.concat([point(e)]);active.current=null;setGesture([]);
    if(mode==='paint'||mode==='erase'){const mask=fx.mask||{shape:'all'};setFx({mask:{...mask,paint:[...(mask.paint||[]),{mode,radius,points:pts}]}});}
    else if(mode==='freehand'){if(pts.length>=3)draw({shape:mode,points:pts});}
    else draw({shape:mode,points:[pts[0],pts.at(-1)]});
  }
  const slider=(label,value,min,max,set)=><label className="photo-slider" key={label}><span>{label}</span><output>{Number(value.toFixed(2))}</output><input type="range" min={min} max={max} step=".01" value={value} onChange={e=>set(+e.target.value)}/></label>;
  const levels={black:0,white:1,gamma:1,...fx.levels};
  const outline=gesture.length?gesture:sel.points||[];
  const shape=gesture.length?mode:sel.shape,first=outline[0],last=outline.at(-1);
  return <>{(!layer||image)&&<CutoutPanel {...{recipe,setRecipe,layer,url,fx,cutout}}/>}<details className="photo-effects" onToggle={e=>{if(e.currentTarget===e.target)setOpen(e.currentTarget.open);}}><summary>{layer?(layer.shape||'Brush'):'Source'} mask and tone</summary><fieldset disabled={layer?.locked}>
    {layer?.shape!=='adjustment'&&<LayerStyles fx={fx} setFx={setFx}/>}
    <label>Combine drawn selections<select value={operation} onChange={e=>choose(e.target.value)}>{['replace','add','subtract','intersect'].map(op=><option key={op}>{op}</option>)}</select></label>
    {!!sel.combine?.length&&<button onClick={()=>setSelection({...sel,combine:sel.combine.slice(0,-1)})}>Undo last selection operation ({sel.combine.length}/16)</button>}
    <label>Expand / contract (px)<input type="number" min="-64" max="64" value={sel.expand||0} onChange={e=>setSelection({...sel,expand:+e.target.value})}/></label>
    <label>Selection or mask brush<select value={mode} onChange={e=>{const m=e.target.value;setMode(m);if(m==='color')setSelection({shape:'color',color:'#ffffff',tolerance:.1});}}>
      {['rectangle','ellipse','freehand','color','paint','erase'].map(m=><option key={m}>{m}</option>)}</select></label>
    <div className="mask-pad" onPointerDown={e=>{if(layer?.locked)return;if(mode==='color'){setSelection({...sel,seed:point(e)});return;}e.currentTarget.setPointerCapture(e.pointerId);active.current=[point(e)];setGesture(active.current);}}
      onPointerMove={e=>{if(!active.current)return;const p=point(e);active.current=['rectangle','ellipse'].includes(mode)?[active.current[0],p]:[...(active.current.length<254?active.current:active.current.filter((_,i)=>i%2===0)),p];setGesture(active.current);}}
      onPointerCancel={()=>{active.current=null;setGesture([]);}} onPointerUp={done}>
      <img src={url} alt="Draw on the source to select or edit its layer mask" draggable={false}/>
      {open&&recipe.selection&&<SelectionPreview selection={sel} url={url}/>}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" stroke="cyan" strokeWidth="1">
      {first&&(['rectangle','ellipse'].includes(shape)?(shape==='rectangle'?<rect x={Math.min(first[0],last[0])*100} y={Math.min(first[1],last[1])*100} width={Math.abs(last[0]-first[0])*100} height={Math.abs(last[1]-first[1])*100}/>:<ellipse cx={(first[0]+last[0])*50} cy={(first[1]+last[1])*50} rx={Math.abs(first[0]-last[0])*50} ry={Math.abs(first[1]-last[1])*50}/>):<polyline points={outline.map(([x,y])=>x*100+','+y*100).join(' ')}/>)}</svg></div>
    {sel.shape==='color'&&<><label>Selection color (click image for connected area)<input type="color" value={sel.color} onChange={e=>setSelection({...sel,color:e.target.value,seed:undefined})}/></label>{slider('Color tolerance',sel.tolerance??.1,0,1,tolerance=>setSelection({...sel,tolerance}))}</>}
    {['paint','erase'].includes(mode)?slider('Brush radius',radius,.01,.5,setRadius):<>{sel.shape!=='matte'&&slider('Selection feather',sel.feather||0,0,.5,feather=>setSelection({...sel,feather}))}<label><input type="checkbox" checked={!!sel.invert} onChange={e=>setSelection({...sel,invert:e.target.checked})}/> Invert selection</label></>}
    {fx.mask&&<><button onClick={()=>setFx({refine:{radius:.012,strength:.94,decontaminate:.65,fine:true}})}>Refine hair and fine edges</button>
      <label><input type="checkbox" checked={!!fx.refine?.fine} onChange={e=>setFx({refine:{...fx.refine,fine:e.target.checked}})}/>Fine strand confidence</label><button onClick={()=>setSelection(fx.mask)}>Edit mask as selection</button>
      <button onClick={()=>setFx({mask:{...fx.mask,invert:!fx.mask.invert}})}>Invert mask</button>
      {layer&&!image&&<>
        {slider('Edge radius (% width)',100*(fx.refine?.radius??.008),.01,10,v=>setFx({refine:{...fx.refine,radius:v/100}}))}
        {slider('Edge refinement',fx.refine?.strength||0,0,1,strength=>setFx({refine:{...fx.refine,strength}}))}
        {slider('Remove edge spill',fx.refine?.decontaminate||0,0,1,decontaminate=>setFx({refine:{...fx.refine,decontaminate}}))}
      </>}</>}
    <div className="photo-actions"><button onClick={()=>setFx({mask:sel})}>Apply selection as mask</button><button disabled={!fx.mask} onClick={()=>setFx({mask:undefined})}>Remove mask</button></div>
    <details><summary>Adjustments and levels</summary>{['brightness','contrast','saturation','temperature'].map(k=>slider(k[0].toUpperCase()+k.slice(1),fx.adjustments?.[k]||0,-1,1,v=>setFx({adjustments:{...fx.adjustments,[k]:v}})))}
    {slider('Black point',levels.black,0,levels.white-.01,black=>setFx({levels:{...levels,black}}))}
    {slider('White point',levels.white,levels.black+.01,1,white=>setFx({levels:{...levels,white}}))}
    {slider('Gamma',levels.gamma,.1,4,gamma=>setFx({levels:{...levels,gamma}}))}
    <Curve points={fx.curve} change={curve=>setFx({curve})}/>
    {['red','green','blue'].map(key=><Curve key={key} label={key[0].toUpperCase()+key.slice(1)+' curve'} points={fx.channels?.[key]} change={curve=>setFx({channels:{...fx.channels,[key]:curve}})}/>)}</details>
    {layer&&<label>Blend mode<select value={fx.blend||'normal'} onChange={e=>setFx({blend:e.target.value})}>{processing.modes.map(m=><option key={m}>{m}</option>)}</select></label>}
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

