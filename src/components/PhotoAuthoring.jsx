import React,{useState} from 'react';
import variants from '../../electron/shared/photoVariants.cjs';
import edits from '../../electron/shared/mediaEdits.cjs';
import {DataField} from './FinishingStack';

export default function PhotoAuthoring({recipe,setRecipe,layer}){
  const [name,setName]=useState(''),[error,report]=useState('');
  const list=recipe.variants||[];
  function save(next){
    try{edits.validateRecipe('photoEditor',next);setRecipe(()=>next);report('');}
    catch(e){report(e.message);}
  }
  function capture(board,comp){
    const entry={name:name.trim()||'Variant '+(list.length+1)};
    if(board)entry.crop=recipe.crop;
    if(comp)entry.layers=recipe.strokes.map(({id,hidden,opacity})=>({id,hidden,opacity}));
    save({...recipe,variants:[...list,entry]});
  }
  function patch(fields){
    save({...recipe,strokes:recipe.strokes.map(s=>s.id===layer.id?{...s,...fields}:s)});
  }
  const fx=layer?.effects||{},brush=layer?.brush||{};
  const tip=fields=>patch({brush:{...brush,...fields}});
  const effect=(k,v)=>patch({effects:{...fx,[k]:v}});
  return <details className="photo-composite"><summary>Artboards, layer comps and authoring</summary>
    {error&&<small role="alert">{error}</small>}
    <label>Variant name<input value={name} maxLength={80} onChange={e=>setName(e.target.value)}/></label>
    <small>Capture the current crop, layer visibility and opacity, or both. Export from the toolbar.</small>
    <button onClick={()=>capture(true,false)}>Save crop as artboard</button>
    <button onClick={()=>capture(false,true)}>Save layer comp</button>
    <button onClick={()=>capture(true,true)}>Save both</button>
    {list.map((v,i)=><div key={i}>
      <button onClick={()=>{try{save(variants.apply(recipe,v));}catch(e){report(e.message);}}}>{v.name}</button>
      <button onClick={()=>save({...recipe,variants:list.filter((_,j)=>i!==j)})}>Remove</button>
    </div>)}
    {layer&&<fieldset disabled={layer.locked}><legend>{layer.name||layer.shape||'Brush'}</legend>
      {(layer.shape||'brush')==='brush'&&<>
        <label>Tip<select value={brush.tip||'round'} onChange={e=>tip({tip:e.target.value})}><option>round</option><option>square</option></select></label>
        <label>Pickup<select value={brush.paint||'normal'} onChange={e=>tip({paint:e.target.value})}><option>normal</option><option>mixer</option><option>smudge</option></select></label>
        <label>Aspect<input type="range" min=".1" max="1" step=".01" value={brush.aspect??1} onChange={e=>tip({aspect:+e.target.value})}/></label>
        <label>Angle<input type="range" min="-180" max="180" value={brush.angle??0} onChange={e=>tip({angle:+e.target.value})}/></label>
      </>}
      {layer.shape==='text'&&<>
        <label><input type="checkbox" checked={!!layer.openType} onChange={e=>patch(e.target.checked?{openType:{kerning:true,ligatures:true}}:{openType:undefined,runs:undefined})}/>OpenType raster plate</label>
        {layer.openType&&<>
          {['kerning','ligatures','smallCaps','tabular'].map(k=><label key={k}><input type="checkbox" checked={!!layer.openType[k]} onChange={e=>patch({openType:{...layer.openType,[k]:e.target.checked}})}/>{k}</label>)}
          <small>Font support varies. Ranges start at zero and exclude end. Example {JSON.stringify([{start:0,end:1,color:'#ffc040',scale:1.3,bold:true}])}</small>
          <DataField label="Styled ranges (JSON)" value={layer.runs||[]} change={runs=>patch({runs})}/>
        </>}
      </>}
      {layer.shape!=='adjustment'&&Object.entries({
        blendIf:{low:.2,high:.8,softness:.1,underlying:true},
        bevel:{radius:4,angle:45,amount:.6},
        overlay:{color:'#ff7040',end:'#4060ff',angle:0,opacity:.5}
      }).map(([k,v])=><div key={k}>
        <label><input type="checkbox" checked={!!fx[k]} onChange={e=>effect(k,e.target.checked?v:undefined)}/>{{blendIf:'Blend If',bevel:'Bevel / emboss',overlay:'Color / gradient overlay'}[k]}</label>
        {fx[k]&&Object.entries(fx[k]).map(([field,val])=><label key={field}>{field}
          {typeof val==='boolean'?<input type="checkbox" checked={val} onChange={e=>effect(k,{...fx[k],[field]:e.target.checked})}/>:
          <input type={typeof val==='string'?'color':'number'} step="any" key={val} defaultValue={val} onBlur={e=>effect(k,{...fx[k],[field]:typeof val==='string'?e.target.value:e.target.valueAsNumber})}/>}
        </label>)}
      </div>)}
    </fieldset>}
  </details>;
}
