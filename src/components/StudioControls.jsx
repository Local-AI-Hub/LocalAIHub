import React,{useEffect,useState} from 'react';
import layout from '../../electron/shared/photoLayout.cjs';

function Numeric({label,value,onChange,min,max,step='any'}){
  return <label>{label}<input className="store-input w-24" type="number" key={String(value)} defaultValue={value} min={min} max={max} step={step}
    onBlur={e=>{if(e.target.value&&e.target.validity.valid&&+e.target.value!==value)onChange(+e.target.value);}}/></label>;
}
export function LayerLayoutControls({layer,w,h,update,ids,recipe,setRecipe}){
  const [error,setError]=useState('');
  const box=layout.box(layer,w,h);
  function arrange(kind,axis,align){
    try{const next=structuredClone(recipe);layout.arrange(next,{kind,ids,axis,align},w,h);setRecipe(next);setError('');}catch(e){setError(e.message);}
  }
  return <details><summary>Layer layout and type</summary><fieldset className="photo-layout-fields" disabled={layer.locked}>
    {Object.entries(box).map(([k,v])=><Numeric key={k} label={{x:'Anchor X (px)',y:'Anchor Y (px)',width:'Width (px)',height:'Height (px)',anchorX:'Horizontal anchor (0–1)',anchorY:'Vertical anchor (0–1)'}[k]} value={v} min={k.startsWith('anchor')?0:['width','height'].includes(k)?.01:-65536} max={k.startsWith('anchor')?1:65536} onChange={n=>update({layout:{...box,[k]:n}})}/>)}
    <Numeric label="Rotation (degrees)" value={layer.rotation||0} min={-360} max={360} onChange={rotation=>update({rotation})}/>
    {['x','y'].map(axis=><div className="photo-actions" key={axis}>{['start','center','end'].map(align=><button key={align} disabled={ids.length<2} onClick={()=>arrange('alignLayers',axis,align)}>Align {axis.toUpperCase()} {align}</button>)}<button disabled={ids.length<3} onClick={()=>arrange('distributeLayers',axis)}>Distribute {axis.toUpperCase()}</button></div>)}
    {layer.shape==='text'&&<><Numeric label="Wrap width (px, 0 for none)" value={layer.wrapWidth||0} min={0} max={32768} onChange={n=>update({wrapWidth:n||undefined})}/>
      <Numeric label="Line spacing" value={layer.lineSpacing??1.2} min={.25} max={8} onChange={lineSpacing=>update({lineSpacing})}/>
      <Numeric label="Tracking (px)" value={layer.tracking||0} min={-20} max={200} onChange={tracking=>update({tracking})}/>
      <label>Paragraph alignment<select value={layer.align||'left'} onChange={e=>update({align:e.target.value})}>{['left','center','right'].map(v=><option key={v}>{v}</option>)}</select></label></>}
    {error&&<p role="alert">{error}</p>}
  </fieldset></details>;
}
export function PhotoInspection({analyze,layerId,revision}){
  const [data,set]=useState(null),[error,report]=useState('');
  useEffect(()=>{set(null);report('');},[layerId,revision]);
  async function inspect(id){try{set(await analyze(id?{layerId:id}:{}));report('');}catch(e){report(e.message);}}
  if(!analyze)return null;
  return <details><summary>Histogram and rendered bounds</summary><div className="photo-actions"><button onClick={()=>inspect()}>Measure photo</button><button disabled={!layerId} onClick={()=>inspect(layerId)}>Measure selected layer</button></div>
    {data&&<><svg viewBox="0 0 256 65" aria-label="RGB histogram">{data.histogram.map((bins,i)=><polyline key={i} fill="none" stroke={['red','green','blue'][i]} points={bins.map((v,x)=>x+','+(64-64*Math.log1p(v)/Math.max(1,Math.log1p(Math.max(...data.histogram.flat()))))).join(' ')}/>)}</svg>
    <p>Black clipping (RGB) {data.clippedBlack.join(' / ')} · White clipping {data.clippedWhite.join(' / ')}</p>
    <p>{data.bounds?'Visible bounds '+data.bounds.x+', '+data.bounds.y+' · '+data.bounds.width+' × '+data.bounds.height+' px':'No visible pixels'}</p><p>{data.profile?.name||'Untagged RGB'} · sRGB working space</p></>}
    {error&&<p role="alert">{error}</p>}</details>;
}
export function PresetControls({photo,delivery,apply}){
  const type=photo?'photoEditor':'sceneEditor',[items,set]=useState([]),[name,setName]=useState(''),[error,report]=useState('');
  async function request(action){try{const r=await window.localAIHub.editorProjects.presets({action,type,name,delivery});if(!r.ok)throw Error(r.message);set(r.data.presets);report('');}catch(e){report(e.message);}}
  useEffect(()=>{request('list');},[type]);
  return <div><select aria-label="Apply saved preset" value="" onChange={e=>{const p=items.find(p=>p.name===e.target.value);if(p){apply(p.delivery);setName(p.name);}}}><option value="">Apply preset…</option>{items.map(p=><option key={p.name}>{p.name}</option>)}</select>
    <input aria-label="Preset name" value={name} maxLength={80} onChange={e=>setName(e.target.value)}/><button disabled={!name.trim()} onClick={()=>request('save')}>Save current settings as preset</button><button disabled={!items.some(p=>p.name===name)} onClick={()=>request('remove')}>Remove preset</button>{error&&<p role="alert">{error}</p>}</div>;
}
export function MarkerControls({markers,frame,seek,apply}){
  const [name,setName]=useState(''),[selected,setSelected]=useState('');
  return <details className="sequence-markers"><summary>Sequence markers</summary><div className="marker-fields"><select aria-label="Go to marker" value={selected} onChange={e=>{const m=markers.find(v=>v.id===e.target.value);setSelected(e.target.value);if(m){seek(m.frame);setName(m.name);}}}><option value="">Choose marker</option>{[...markers].sort((a,b)=>a.frame-b.frame).map(m=><option key={m.id} value={m.id}>{m.frame} · {m.name}</option>)}</select>
    <input placeholder="Marker name" aria-label="Marker name" maxLength={100} value={name} onChange={e=>setName(e.target.value)}/><button disabled={!name.trim()} onClick={()=>apply({kind:'setMarker',frame,name})}>Add at playhead</button>
    <button disabled={!selected||!name.trim()} onClick={()=>apply({kind:'setMarker',id:selected,frame,name})}>Update at playhead</button><button disabled={!selected} onClick={()=>{apply({kind:'deleteMarker',id:selected});setSelected('');}}>Remove marker</button></div></details>;
}
import {DataField} from './FinishingStack';
export function TimingControls({clip:c,track,info,frame,apply}){
  const patch=p=>apply({kind:'patchClip',id:c.id,patch:p}),picture=['picture','visual'].includes(track.kind)&&!c.gap,at=Math.max(0,Math.min(c.frames-1,frame));
  const gainKeys=c.gainKeys||[],key=gainKeys.find(k=>k.frame===at),speed=c.speed||1;
  const replaceGain=gain=>patch({gainKeys:[...gainKeys.filter(k=>k.frame!==at),...(gain!=null?[{frame:at,gain}]:[])].sort((a,b)=>a.frame-b.frame)});
  return <details><summary>Source timing and finishing</summary>
    {['music','effects','narration'].includes(track.kind)&&<details><summary>48 kHz sample editing</summary>
      <small>Skip source samples, limit length, then delay within the clip. Gain keys use samples after skipping.</small>
      <DataField label="Sample edits (JSON)" value={c.sampleEdit||{skip:0,delay:0,keys:[{sample:0,gain:1}]}} change={sampleEdit=>patch({sampleEdit})}/>
      <button onClick={()=>patch({sampleEdit:null})}>Reset sample edits</button>
    </details>}
    {info&&<p>{info.durationSeconds??'Still'} {info.durationSeconds?'seconds':''} · {info.nativeFrameRate||'—'} fps · {info.streams?.map(s=>s.codec_name).join(', ')}</p>}
    {!c.gap&&track.kind!=='title'&&<><Numeric label="Source in (frames)" value={c.inFrame} min={0} step={1} onChange={inFrame=>apply({kind:'trimClip',id:c.id,inFrame})}/>
    {!c.freeze&&!c.fx?.ramp&&<Numeric label="Source out (exclusive)" value={c.inFrame+Math.ceil(c.frames*speed)} min={c.inFrame+1} step={1} onChange={outFrame=>apply({kind:'setSourceRange',id:c.id,inFrame:c.inFrame,outFrame})}/>}</>}
    {picture&&!c.fx?.ramp&&<><Numeric label="Playback speed" value={speed} min={.25} max={4} onChange={speed=>patch({speed:speed===1?null:speed})}/><label><input type="checkbox" checked={!!c.freeze} onChange={e=>patch({freeze:e.target.checked})}/>Freeze source in-frame</label></>}
    {(picture||track.kind==='overlay')&&['brightness','contrast','saturation'].map((k,i)=><Numeric key={k} label={k} min={i?0:-1} max={i?3:1} value={c.correction?.[k]??(i?1:0)} onChange={v=>patch({correction:{...c.correction,[k]:v}})}/>)}
    {c.syncId&&<Numeric label="Linked timing offset (frames)" value={c.syncOffset||0} step={1} onChange={offset=>apply({kind:'setSyncOffset',id:c.id,offset})}/>}
    {!['overlay','title'].includes(track.kind)&&<><Numeric label={'Gain at clip frame '+at} min={0} max={4} value={key?.gain??1} onChange={replaceGain}/><button disabled={!!key} onClick={()=>replaceGain(1)}>Add unity gain key</button><button disabled={!key} onClick={()=>replaceGain(null)}>Remove gain key</button></>}
  </details>;
}
