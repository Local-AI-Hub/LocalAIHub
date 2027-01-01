import clock from '../../electron/shared/editorClock.cjs';
import photoLimits from '../../electron/shared/photoLimits.cjs';
import {PresetControls} from './StudioControls';
import {EffectImage} from './PhotoEffects';
import React,{useId,useMemo,useState} from 'react';
import finish from '../../electron/shared/photoFinish.cjs';

// Build only the brush coverage in the renderer. SVG applies the color matrix
// to the original image at display resolution, including its original alpha.
export function FinishedSource({url,w,h,adjustments,effects,opacity,showMask=false}) {
  const filterId=useId().replace(/:/g,'');
  const maskKey=JSON.stringify(adjustments?.mask);
  const mask=useMemo(()=>{
    if(!adjustments?.mask?.length)return null;
    const scale=Math.min(1,1200/Math.max(w,h)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
    const ctx=canvas.getContext('2d'),image=ctx.createImageData(canvas.width,canvas.height);
    const alpha=finish.maskBand(adjustments.mask,canvas.width,canvas.height,0,canvas.height);
    for(let i=0;i<alpha.length;i++){image.data[i*4+1]=220;image.data[i*4+2]=210;image.data[i*4+3]=alpha[i];}
    ctx.putImageData(image,0,0);
    return canvas.toDataURL();
  },[maskKey,w,h]);
  const active=adjustments&&finish.fields.some(k=>adjustments[k])&&(!adjustments.mask||mask);
  const {brightness=0,contrast=0,saturation=0,temperature=0}=adjustments||{};
  const gain=2**(2*contrast),luma=[.2126,.7152,.0722];
  const matrix=luma.flatMap((_,channel)=>[
    ...luma.map((k,j)=>gain*((channel===j?1+saturation:0)-k*saturation)),
    0,(1-gain)*.5+brightness+(1-channel)*temperature*64/255
  ]).concat([0,0,0,1,0]).join(' ');
  return <>
    {active&&<defs><filter id={filterId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feColorMatrix type="matrix" values={matrix} result="adjusted"/>
      {mask&&<><feImage href={mask} x="0" y="0" width={w} height={h} preserveAspectRatio="none" result="coverage"/>
        <feComposite in="adjusted" in2="coverage" operator="in" result="inside"/>
        <feComposite in="SourceGraphic" in2="coverage" operator="out" result="outside"/>
        <feComposite in="inside" in2="outside" operator="arithmetic" k2="1" k3="1"/></>}
    </filter></defs>}
    <EffectImage effects={effects} href={url} width={w} height={h} opacity={opacity} filter={active?'url(#'+filterId+')':undefined}/>
    {showMask&&mask&&<image pointerEvents="none" href={mask} width={w} height={h} opacity={.45}/>}
  </>;
}

export function DeliveryControls({recipe,setRecipe,photo=false,total}) {
  const d=recipe.delivery||{};
  const [error,setError]=useState('');
  function apply(event){
    event.preventDefault();
    const form=new FormData(event.currentTarget),next={};
    for(const [key,value] of form)if(value!=='')next[key]=['codec','format','captionSidecar','meterMode'].includes(key)?value:Number(value);
    if(!photo){
      if(next.burnIn!=null)next.burnIn=!!next.burnIn;
      if(next.meterMode)next.loudness={mode:next.meterMode,target:next.target??-16,peak:next.peak??-1};
      delete next.meterMode;delete next.target;delete next.peak;
    }
    if((next.width==null)!==(next.height==null)){setError('Enter both dimensions or leave both empty.');return;}
    if(!photo && (next.startFrame!=null||next.endFrame!=null)){
      next.startFrame??=0;next.endFrame??=total;
      if(next.startFrame>=next.endFrame){setError('End frame must follow start frame.');return;}
    }
    setRecipe(r=>({...r,delivery:next}));setError('');
  }
  const field=(name,label,min,max,step=1)=><label>{label}<input className="store-input w-28" type="number" name={name} defaultValue={d[name]??d.loudness?.[name]??''} min={min} max={max} step={step}/></label>;
  return <details open><summary>Export settings</summary>
    {photo&&<fieldset>
      <label><input type="checkbox" checked={!!recipe.depth16} onChange={e=>{
        const enabled=e.target.checked;
        setRecipe(r=>({...r,depth16:enabled?{working:'srgb',output:'srgb'}:undefined,delivery:enabled?{...r.delivery,format:'png'}:r.delivery}));
      }}/>16-bit RGB document</label>
      {recipe.depth16&&<>
        {['deliveryCopy','aiPlate'].map(k=><label key={k}><input type="checkbox" checked={!!recipe.depth16[k]} onChange={e=>{
          const enabled=e.target.checked;setRecipe(r=>({...r,depth16:{...r.depth16,[k]:enabled}}));
        }}/>{k==='deliveryCopy'?'Allow 8-bit sRGB JPEG/WebP delivery copies':'Allow local AI repair as an 8-bit sRGB plate'}</label>)}
        {['working','output'].map(k=><label key={k}>{k==='working'?'Working ICC':'Output ICC'}<select value={recipe.depth16[k]} onChange={e=>{
          const v=e.target.value;setRecipe(r=>({...r,depth16:{...r.depth16,[k]:v}}));
        }}><option value="srgb">sRGB</option><option value="linear">Linear sRGB</option><option value="p3">Display P3</option></select></label>)}
        <label><input type="checkbox" checked={!!recipe.depth16.drawingPlates} onChange={e=>{
          const drawingPlates=e.target.checked;setRecipe(r=>({...r,depth16:{...r.depth16,drawingPlates}}));
        }}/>Allow 8-bit text and drawing plates inside the 16-bit composite</label>
        <label><input type="checkbox" checked={!!recipe.depth16.photoshop16} onChange={e=>{
          const photoshop16=e.target.checked;setRecipe(r=>({...r,depth16:{...r.depth16,photoshop16}}));
        }}/>Allow 16-bit PSD/PSB raster copies in working ICC. Bake effects, text, groups, masks and links.</label>
        <small>Embedded RGB matrix profiles honored. Untagged images use sRGB. Raster layers, 16-bit links and adjustments. Preview in sRGB. Deliver PNG, TIFF or linear EXR. Turning this off returns to 8-bit compositing.</small>
      </>}
    </fieldset>}
    <PresetControls photo={photo} delivery={d} apply={v=>setRecipe(r=>({...r,delivery:{...v,...(r.delivery?.endFrame!=null?{startFrame:r.delivery.startFrame,endFrame:r.delivery.endFrame}:{})}}))}/>
    <form key={JSON.stringify(d)} className="flex flex-wrap items-end gap-3 py-2" onSubmit={apply}>
      {photo?<><label>Format<select className="store-input" name="format" defaultValue={d.format||'png'}><option value="png">PNG (alpha)</option><option disabled={!!recipe.depth16&&!recipe.depth16.deliveryCopy} value="jpeg">JPEG (white matte)</option><option disabled={!!recipe.depth16&&!recipe.depth16.deliveryCopy} value="webp">WebP (alpha)</option></select></label>
        <label>JPEG / WebP quality<input className="store-input w-24" name="quality" type="number" min="1" max="100" required defaultValue={d.quality??90}/></label></>:
        <>{field('startFrame','From frame (inclusive)',0,total-1)}{field('endFrame','To frame (exclusive)',1,total)}
          <label>Frame rate<select className="store-input" name="fps" defaultValue={d.fps??''}><option value="">Sequence rate</option>{clock.rates.map(v=><option key={v} value={v}>{clock.text(v)}</option>)}</select></label></>}
      {!photo&&<><label>Codec<select name="codec" defaultValue={d.codec||''}><option value="">H.264 MP4</option><option value="hevc">HEVC Main 10 MP4</option><option value="dnxhr">DNxHR HQX MOV + PCM</option></select></label><label>Picture<select name="burnIn" defaultValue={d.burnIn==null?'':Number(d.burnIn)}><option value="">Auto (burn SDR)</option><option value="0">Clean</option><option value="1">Burn captions (SDR)</option></select></label>
        <label>Final mix<select name="meterMode" defaultValue={d.loudness?.mode||''}><option value="">As mixed</option><option value="measure">Measure</option><option value="normalize">Normalize and verify</option></select></label>
        {field('target','LUFS (default -16)',-36,-8,.1)}{field('peak','dBTP (default -1)',-9,0,.1)}
        {field('crf','H.264 CRF (lower is better)',0,40)}{field('audioKbps','AAC kb/s',64,320)}
        <label>Caption sidecar<select name="captionSidecar" defaultValue={d.captionSidecar||''}><option value="">None</option><option value="srt">SRT</option><option value="vtt">WebVTT</option><option value="both">Both</option></select></label></>}
      {field('width','Export width',photo?1:2,photo?photoLimits.maxSide:4096,photo?1:2)}{field('height','Export height',photo?1:2,photo?photoLimits.maxSide:4096,photo?1:2)}
      <button type="submit" className="ghost-button">Apply export settings</button>
      <button type="button" onClick={()=>{setRecipe(r=>({...r,delivery:undefined}));setError('');}}>Reset to project settings</button>
      {error&&<p role="alert">{error}</p>}
    </form></details>;
}

export function FinishControls({recipe,setRecipe,range,setTool}){
  const a=recipe.adjustments||{};
  const change=patch=>setRecipe(r=>({...r,adjustments:{...r.adjustments,...patch}}));
  return <details><summary>Source image adjustments</summary>
    <div className="flex flex-wrap gap-3 py-2">{finish.fields.map(k=><div key={k}>{range(k[0].toUpperCase()+k.slice(1),a[k]||0,-1,1,.01,v=>change({[k]:v}))}</div>)}</div>
    <div className="flex flex-wrap items-center gap-3">
      <button onClick={()=>{if(!a.mask)change({mask:[]});setTool('Mask');}}>Paint soft mask</button>

      {a.mask&&<><button onClick={()=>change({mask:[]})}>Clear mask</button><button onClick={()=>change({mask:undefined})}>Apply to whole image</button></>}
    </div></details>;
}
