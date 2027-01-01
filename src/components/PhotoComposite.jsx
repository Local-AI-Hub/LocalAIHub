import React,{useEffect,useRef,useState} from 'react';
import PhotoEffects from './PhotoEffects';
import groupTree from '../../electron/shared/photoGroups.cjs';
import composite from '../../electron/shared/photoComposite.cjs';

export function useCompositePreview(project,active,saving=false){
  const [state,setState]=useState({});
  useEffect(()=>{
    if(!active||!project){setState({});return;}
    if(saving)return;
    let live=true,timer,version;
    const linked=project.recipe.strokes.some(s=>s.shape==='linked'&&!s.hidden);
    let polling;
    async function refresh(){
      let checking=false;
      polling=setInterval(async()=>{
        if(checking||!live)return;
        checking=true;
        try{
          const r=await window.localAIHub.editorProjects.compositeView({projectId:project.id,revision:project.revision,progressOnly:true});
          if(live&&polling&&r.data?.url)setState({url:r.data.url,id:project.id,partial:r.data.completed+' / '+r.data.total});
        }catch{}finally{checking=false;}
      },750);
      try{
        const r=await window.localAIHub.editorProjects.compositeView({projectId:project.id,revision:project.revision,version});
        if(!live)return;
        if(!r.ok)throw Error(r.message);
        version=r.data.version;
        if(r.data.url)setState({url:r.data.url,id:project.id,revision:project.revision});
        else setState(old=>old.error?{...old,error:null}:old);
      }catch(e){if(live)setState(old=>({...old,id:project.id,url:old.id===project.id?old.url:null,error:e.message}));}
      clearInterval(polling);polling=null;
      if(live&&linked)timer=setTimeout(refresh,2500);
    }
    timer=setTimeout(refresh,130);
    return ()=>{live=false;clearInterval(polling);clearTimeout(timer);};
  },[project?.id,project?.revision,active,saving]);
  if(!active||!project)return {};
  if(state.id!==project.id)return {pending:true};
  return {...state,pending:saving||state.revision!==project.revision};
}

export function GroupControls(props){
  const {recipe,layer}=props;
  const ids=groupTree.ancestry(layer,recipe.groupEffects);
  return (ids.length?ids:[layer.groupId]).map((id,i)=><Folder key={id} {...props} id={id} level={i+1}/>);
}
function Folder(props){
  const {recipe,setRecipe,id,level}=props,fx=recipe.groupEffects?.[id];
  const members=recipe.strokes.filter(s=>s.groupId===id||groupTree.ancestry(s,recipe.groupEffects).includes(id));
  const locked=members.some(s=>s.locked);
  const index=recipe.strokes.indexOf(members[0]);
  const eligible=members.every((s,i)=>s===recipe.strokes[index+i])&&!members[0].clipped&&!recipe.strokes[index+members.length]?.clipped;
  const patchGroup=change=>setRecipe(r=>{
    const groups={...r.groupEffects};
    if(change)groups[id]={...groups[id],...change};else{
      for(const [key,g] of Object.entries(groups))if(g.parentId===id)groups[key]={...g,parentId:fx?.parentId};
      delete groups[id];
    }
    return {...r,groupEffects:Object.keys(groups).length?groups:undefined};
  });
  if(!fx)return <div><button disabled={locked||!eligible} onClick={()=>patchGroup({opacity:1})}>Isolate group for effects</button>
    {!eligible&&<small>Keep group members adjacent and clipping chains inside the group.</small>}</div>;
  const group={id,shape:'group',locked,effects:fx,filters:fx.filters};
  return <details><summary>Group {level} · {id.slice(0,6)} ({members.length} layers)</summary><fieldset disabled={locked}>
    <button type="button" disabled={members.some(s=>groupTree.ancestry(s,recipe.groupEffects).length>=6)} onClick={()=>setRecipe(r=>{
      const parentId=crypto.randomUUID();
      return {...r,groupEffects:{...r.groupEffects,[parentId]:{opacity:1,parentId:fx.parentId},[id]:{...fx,parentId}}};
    })}>Wrap in parent group</button>
    <label>Parent<select value={fx.parentId||''} onChange={e=>patchGroup({parentId:e.target.value||undefined})}>
      <option value="">Document root</option>
      {Object.keys(recipe.groupEffects).filter(k=>!groupTree.ancestry({groupId:k},recipe.groupEffects).includes(id)).map(k=><option key={k} value={k}>{k.slice(0,6)}</option>)}
    </select></label>
    <label>Group opacity<input type="range" min="0" max="1" step=".01" value={fx.opacity??1} onChange={e=>patchGroup({opacity:+e.target.value})}/></label>
    <PhotoEffects {...props} layer={group} patchGroup={patchGroup}/>
    <PhotoComposite {...props} layer={group} patchGroup={patchGroup}/>
    <button onClick={()=>patchGroup(null)}>Remove group effects and isolation</button>
  </fieldset></details>;
}
export default function PhotoComposite({patchGroup,recipe,setRecipe,project,layer,select,openChild,maskForSelection,w,h}){
  const [projects,setProjects]=useState([]),[chosen,setChosen]=useState(''),[message,setMessage]=useState('');
  const [kind,setKind]=useState('exposure');
  const stack=(layer?layer.filters:recipe.sourceFilters)||[];
  const current=useRef();current.current={layer:layer?.id,stack,revision:project.revision};
  const labels={lens:'Radial lens correction',frequencyLow:'Frequency separation · blur detail',frequencyHigh:'Frequency separation',highPass:'High pass',dodge:'Dodge',burn:'Burn',sharpen:'Sharpen',localContrast:'Local contrast',denoise:'Edge-aware denoise',hue:'Hue rotation',shadows:'Shadows',highlights:'Highlights',vibrance:'Vibrance',red:'Red balance',green:'Green balance',blue:'Blue balance',exposure:'Exposure',contrast:'Contrast',saturation:'Saturation',temperature:'Temperature',invert:'Invert',soften:'Soften'};
  const patch=fields=>setRecipe(r=>({...r,strokes:r.strokes.map(s=>s.id===layer.id?{...s,...fields}:s)}));
  const replace=filters=>patchGroup?patchGroup({filters}):layer?patch({filters}):setRecipe(r=>({...r,sourceFilters:filters}));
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
  useEffect(()=>{if(!patchGroup)refresh();},[project?.id]);
  return <details className="photo-composite"><summary>Composite layers and filters</summary>
    {!patchGroup&&<><div className="photo-actions"><button onClick={()=>add('adjustment',{name:'Adjustment',filters:[{type:'exposure',amount:0,opacity:1}]})}>Add adjustment layer</button></div>
    <label>Linked photo project<select value={chosen} onFocus={refresh} onChange={e=>setChosen(e.target.value)}>
      <option value="">Choose a saved photo</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <div className="photo-actions"><button disabled={!projects.some(p=>p.id===chosen)} onClick={place}>Place shared instance</button>
      {layer?.shape==='linked'&&<button disabled={layer.locked||!chosen||chosen===layer.projectId} onClick={()=>patch({projectId:chosen,name:projects.find(p=>p.id===chosen)?.name})}>Replace this instance’s link</button>}
      {layer?.shape==='linked'&&openChild&&<button onClick={()=>openChild(layer.projectId)}>Edit linked original</button>}</div>
    </>}
    <fieldset disabled={layer?.locked}>
      {!patchGroup&&layer&&<><label>Layer name<input maxLength={200} value={layer.name||''} onChange={e=>patch({name:e.target.value})}/></label>
        <label><input type="checkbox" checked={!!layer.clipped} onChange={e=>patch({clipped:e.target.checked,atop:false})}/> Clip to base layer below</label></>}
      <label>Filter<select value={kind} onChange={e=>setKind(e.target.value)}>{Object.keys(labels).map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>
      <button disabled={stack.length>=32} onClick={()=>replace([...stack,{type:kind,amount:composite.filters[kind][2],opacity:1}])}>Add filter</button>
      {stack.map((f,i)=><fieldset key={i+'-'+f.type}><legend>{i+1}. {labels[f.type]}</legend>
        <label><input type="checkbox" checked={!f.disabled} onChange={e=>update(i,{disabled:!e.target.checked})}/> Enabled</label>
        {f.type==='frequencyHigh'&&<>
          <label>Low band exposure ({f.lowExposure??0} EV)<input type="range" min="-3" max="3" step=".01" value={f.lowExposure??0} onChange={e=>update(i,{lowExposure:+e.target.value})}/></label>
          <label>Low band smoothing<input type="range" min="0" max="1" step=".01" value={f.smooth??0} onChange={e=>update(i,{smooth:+e.target.value})}/></label>
        </>}
        <label>{f.type==='frequencyHigh'?'Texture gain':'Amount'} ({f.amount})<input type="range" min={composite.filters[f.type][0]} max={composite.filters[f.type][1]} step={f.type==='soften'?1:.01} value={f.amount} onChange={e=>update(i,{amount:+e.target.value})}/></label>
        {['frequencyLow','frequencyHigh','highPass','sharpen','localContrast','denoise'].includes(f.type)&&<>
          <label>Radius (px)<input type="number" min="1" max="128" value={f.radius??({sharpen:1,localContrast:20,denoise:2,frequencyLow:6,frequencyHigh:6,highPass:6})[f.type]} onChange={e=>update(i,{radius:+e.target.value})}/></label>
          {['sharpen','localContrast','denoise'].includes(f.type)&&<label>Threshold<input type="range" min="0" max="255" value={f.threshold??(f.type==='denoise'?24:0)} onChange={e=>update(i,{threshold:+e.target.value})}/>{f.threshold??(f.type==='denoise'?24:0)}</label>}</>}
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
