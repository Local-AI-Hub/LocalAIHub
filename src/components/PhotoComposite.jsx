import React,{useEffect,useRef,useState} from 'react';
import composite from '../../electron/shared/photoComposite.cjs';

export function useCompositePreview(project,active,saving=false){
  const [state,setState]=useState({});
  useEffect(()=>{
    if(!active||!project){setState({});return;}
    if(saving)return;
    let live=true,timer,version;
    const linked=project.recipe.strokes.some(s=>s.shape==='linked'&&!s.hidden);
    async function refresh(){
      try{
        const r=await window.localAIHub.editorProjects.compositeView({projectId:project.id,revision:project.revision,version});
        if(!live)return;
        if(!r.ok)throw Error(r.message);
        version=r.data.version;
        if(r.data.url)setState({url:r.data.url,id:project.id,revision:project.revision});
        else setState(old=>old.error?{...old,error:null}:old);
      }catch(e){if(live)setState(old=>({...old,id:project.id,url:old.id===project.id?old.url:null,error:e.message}));}
      if(live&&linked)timer=setTimeout(refresh,2500);
    }
    timer=setTimeout(refresh,130);
    return ()=>{live=false;clearTimeout(timer);};
  },[project?.id,project?.revision,active,saving]);
  if(!active||!project)return {};
  if(state.id!==project.id)return {pending:true};
  return {...state,pending:saving||state.revision!==project.revision};
}

export default function PhotoComposite({recipe,setRecipe,project,layer,select,openChild,maskForSelection,w,h}){
  const [projects,setProjects]=useState([]),[chosen,setChosen]=useState(''),[message,setMessage]=useState('');
  const [kind,setKind]=useState('exposure');
  const stack=(layer?layer.filters:recipe.sourceFilters)||[];
  const current=useRef();current.current={layer:layer?.id,stack,revision:project.revision};
  const labels={exposure:'Exposure',contrast:'Contrast',saturation:'Saturation',temperature:'Temperature',invert:'Invert',soften:'Soften'};
  const patch=fields=>setRecipe(r=>({...r,strokes:r.strokes.map(s=>s.id===layer.id?{...s,...fields}:s)}));
  const replace=filters=>layer?patch({filters}):setRecipe(r=>({...r,sourceFilters:filters}));
  const update=(i,fields)=>replace(stack.map((f,j)=>i===j?{...f,...fields}:f));
  const move=(i,delta)=>{const next=[...stack];next.splice(i+delta,0,next.splice(i,1)[0]);replace(next);};
  function add(shape,extra){
    const s={id:crypto.randomUUID(),shape,color:'#ffffff',width:.01,points:[[0,0],[1,1]],...extra};
    setRecipe(r=>({...r,strokes:[...r.strokes,s]}));select(s.id);
  }
  async function place(){
    try{
      const {editorProjects:api}=window.localAIHub;
      const result=await api.open(chosen);if(!result.ok)throw Error(result.message);
      const child=result.data,meta=await api.clipInfo({filePath:child.asset.filePath});if(!meta.ok)throw Error(meta.message);
      const size=child.recipe.canvasSize||child.recipe.imageSize||{
        width:Math.max(1,Math.round(meta.data.width*child.recipe.crop.width)),
        height:Math.max(1,Math.round(meta.data.height*child.recipe.crop.height))};
      const fit=Math.min(1,w/size.width,h/size.height),dx=fit*size.width/(2*w),dy=fit*size.height/(2*h);
      add('linked',{projectId:chosen,name:child.name,points:[[.5-dx,.5-dy],[.5+dx,.5+dy]]});
    }catch(e){setMessage(e.message);}
  }
  async function refresh(){
    try{
      const r=await window.localAIHub.editorProjects.list();
      if(!r.ok)throw Error(r.message);
      setProjects(r.data.filter(p=>p.type==='photoEditor'&&p.id!==project?.id&&!p.draft));
    }catch(e){setMessage(e.message);}
  }
  useEffect(()=>{refresh();},[project?.id]);
  return <details className="photo-composite"><summary>Composite layers and filters</summary>
    <div className="photo-actions"><button onClick={()=>add('adjustment',{name:'Adjustment',filters:[{type:'exposure',amount:0,opacity:1}]})}>Add adjustment layer</button></div>
    <label>Linked photo project<select value={chosen} onFocus={refresh} onChange={e=>setChosen(e.target.value)}>
      <option value="">Choose a saved photo</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <div className="photo-actions"><button disabled={!projects.some(p=>p.id===chosen)} onClick={place}>Place shared instance</button>
      {layer?.shape==='linked'&&<button disabled={layer.locked||!chosen||chosen===layer.projectId} onClick={()=>patch({projectId:chosen,name:projects.find(p=>p.id===chosen)?.name})}>Replace this instance’s link</button>}
      {layer?.shape==='linked'&&openChild&&<button onClick={()=>openChild(layer.projectId)}>Edit linked original</button>}</div>
    <fieldset disabled={layer?.locked}>
      {layer&&<><label>Layer name<input maxLength={200} value={layer.name||''} onChange={e=>patch({name:e.target.value})}/></label>
        <label><input type="checkbox" checked={!!layer.clipped} onChange={e=>patch({clipped:e.target.checked,atop:false})}/> Clip to base layer below</label></>}
      {layer&&layer.shape!=='adjustment'&&layer.shape!=='image'&&<label>Blend mode<select value={layer.effects?.blend||'normal'} onChange={e=>patch({effects:{...layer.effects,blend:e.target.value}})}>
        {['normal','multiply','screen','overlay','darken','lighten'].map(m=><option key={m}>{m}</option>)}</select></label>}
      <label>Filter<select value={kind} onChange={e=>setKind(e.target.value)}>{Object.keys(labels).map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>
      <button disabled={stack.length>=32} onClick={()=>replace([...stack,{type:kind,amount:composite.filters[kind][2],opacity:1}])}>Add filter</button>
      {stack.map((f,i)=><fieldset key={i+'-'+f.type}><legend>{i+1}. {labels[f.type]}</legend>
        <label><input type="checkbox" checked={!f.disabled} onChange={e=>update(i,{disabled:!e.target.checked})}/> Enabled</label>
        <label>Amount ({f.amount})<input type="range" min={composite.filters[f.type][0]} max={composite.filters[f.type][1]} step={f.type==='soften'?1:.01} value={f.amount} onChange={e=>update(i,{amount:+e.target.value})}/></label>
        <label>Filter opacity ({Math.round(f.opacity*100)}%)<input type="range" min="0" max="1" step=".01" value={f.opacity} onChange={e=>update(i,{opacity:+e.target.value})}/></label>
        <div className="photo-actions"><button disabled={!recipe.selection} onClick={async()=>{
          const before=current.current;
          try{const mask=await maskForSelection();
            if(before.layer!==current.current.layer||before.stack!==current.current.stack||before.revision!==current.current.revision){setMessage('The layer changed. Apply the mask to its current filter.');return;}
            if(mask)update(i,{mask});
          }catch(e){setMessage(e.message);}
        }}>Mask with current selection</button>
        {f.mask&&<><button onClick={()=>update(i,{mask:{...f.mask,invert:!f.mask.invert}})}>Invert mask</button><button onClick={()=>update(i,{mask:undefined})}>Clear mask</button></>}</div>
        <div className="photo-actions"><button disabled={!i} onClick={()=>move(i,-1)}>Earlier</button><button disabled={i===stack.length-1} onClick={()=>move(i,1)}>Later</button><button onClick={()=>replace(stack.filter((_,j)=>j!==i))}>Remove</button></div>
      </fieldset>)}
    </fieldset>{message&&<small role="status">{message}</small>}
  </details>;
}
