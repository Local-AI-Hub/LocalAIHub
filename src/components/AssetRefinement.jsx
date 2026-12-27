import React from 'react';
import spec from '../../electron/shared/assetRefinement.cjs';

export default function AssetRefinement({value,update,model,batch,onError,canProject=true}){
  const o={...spec.defaults,...value};
  const toggle=(key,label)=><label className="flex items-center gap-2"><input type="checkbox" checked={o[key]} onChange={e=>update({[key]:e.target.checked})}/>{label}</label>;
  async function add(){
    try{
      const r=await window.localAIHub.editorProjects.performance({action:'generationInput',model:false});
      if(!r.ok)throw Error(r.message);
      if(r.data.filePath)update({views:[...o.views,{filePath:r.data.filePath,yaw:(o.views.length*90)%360}]});
    }catch(e){onError(e.message);}
  }
  return <details className="space-y-2">
    <summary>Refine surface {spec.enabled(o)?' · enabled':''}</summary>
    <p>Optional stages save separate copies. Keep the cleanup ratio at 1.</p>
    {canProject&&<>
      {!model&&!o.geometry&&!o.views.length&&toggle('project','Project input photo · includes 1K bake')}
      {!batch&&<>
        <p>{model?'Color projection requires an opaque textured mesh.':'Custom views replace the automatic camera.'} Front is 0° (+X), rear 180°. Use distinct photos.</p>
        {toggle('geometry','Fit geometry to calibrated silhouettes')}
        {o.geometry&&<>
          <p>Use at least two orthographic views including a side. Keep the same center and scale. Shifts now use the full frame.</p>
          <label>Frame width / longest original dimension<input className="store-input w-full" type="number" min=".5" max="10" step=".01" value={o.frameSpan} onChange={e=>update({frameSpan:+e.target.value})}/></label>
          {toggle('project','Project color after fitting')}
        </>}
        {o.views.map((v,i)=>{
          const set=patch=>update({views:o.views.map((row,j)=>i===j?{...v,...patch}:row)});
          return <div className="space-y-1 rounded border border-slate-700 p-2" key={i}>
            <p className="break-all">{v.filePath?.split(/[\\/]/).pop()}</p>
            {[['yaw','Yaw',-360,360,1],['pitch','Pitch',-90,90,1],['zoom','Zoom',.5,2,.01],['dx','Shift right',-.5,.5,.01],['dy','Shift down',-.5,.5,.01]].map(([k,label,min,max,step])=>
              <label className="block" key={k}>{label}<input type="number" className="store-input w-full" min={min} max={max} step={step} value={v[k]??(k==='zoom'?1:0)} onChange={e=>set({[k]:+e.target.value})}/></label>)}
            <label>Mask<select className="store-input w-full" value={v.isolation||'auto'} onChange={e=>set({isolation:e.target.value})}>
              {['auto','alpha','border','subject'].map(x=><option key={x}>{x}</option>)}</select></label>
            <button className="ghost-button" onClick={()=>update({views:o.views.filter((_,j)=>i!==j)})}>Remove view</button>
          </div>;
        })}
        <button className="ghost-button" disabled={o.views.length>=6} onClick={add}>Add source photo</button>
      </>}
    </>}
    <label className="block">Triangle target · 0 keeps detail
      <input className="store-input w-full" type="number" min="0" max="200000" value={o.target} onChange={e=>update({target:+e.target.value})}/></label>
    {toggle('quads','Pair compatible faces · quad OBJ')}
    {toggle('transfer','Transfer high detail · color + tangent normals')}
    <label className="block">Estimated material<select className="store-input w-full" value={o.preset}
      onChange={e=>update({preset:e.target.value,...(e.target.value==='none'?{delight:0}:{})})}>
      {spec.presets.map(p=><option key={p}>{p}</option>)}</select></label>
    {o.preset!=='none'&&<label>Reduce baked shadows · {Math.round(o.delight*100)}%
      <input className="w-full" type="range" min="0" max="1" step=".05" value={o.delight} onChange={e=>update({delight:+e.target.value})}/></label>}
    <small>Maps use the original UVs or the transfer atlas. Use transfer for vertex colors. GLB stores triangles.</small>
  </details>;
}
