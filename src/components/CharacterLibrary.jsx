import React,{useState,useEffect} from 'react';

export function CharacterLibrary({job,object,filePath,invoke,request,setError}){
  const [prepareFace,setPrepare]=useState(false);
  const [rows,list]=useState([]),[name,title]=useState(''),[skin,pickSkin]=useState('');
  async function refresh(){
    try{list((await invoke({action:'packages'})).packages);}
    catch(e){setError(e.message);}
  }
  useEffect(()=>{if(job.status==='completed'&&job.avatar)refresh();},[job.id,job.status]);
  function save(input){
    request('packageCharacter',{...input,...(name.trim()?{name}:{}),avatar:{prepareFace,...(skin===''?{}:{skin:+skin})}});
  }
  return <details onToggle={e=>{if(e.target.open)refresh();}}>
    <summary>Character packages and wardrobe</summary>
    <p>Use a rigged GLB, glTF or an actor from the scene. Each save creates a self-contained copy in Outputs.</p>
    <label>Package name<input value={name} maxLength={80} placeholder="Keep current name" onChange={e=>title(e.target.value)}/></label>
    <label><input type="checkbox" checked={prepareFace} onChange={e=>setPrepare(e.target.checked)}/>Prepare for facial animation on the copy</label>
    <p>Add missing basic expressions on a compatible forward-facing head. Inspect the copy before use.</p>
    <label>Skin index<input type="number" min="0" placeholder="Automatic" value={skin} onChange={e=>pickSkin(e.target.value)}/></label>
    {filePath&&<button onClick={()=>save({filePath})}>Package chosen model</button>}
    {object?.type==='skeleton'&&<button onClick={()=>save({objectId:object.id})}>Save selected actor</button>}
    {job.filePath&&job.rig&&!job.avatar&&<button onClick={()=>save({filePath:job.filePath})}>Package last generated character</button>}
    <label>Open package<select value="" onChange={e=>{if(e.target.value)request('openPackage',{filePath:e.target.value});}}>
      <option value="">Choose a package</option>{rows.map(r=><option key={r.filePath} value={r.filePath}>{r.name} · {new Date(r.created).toLocaleString()}</option>)}
    </select></label>
    {job.avatar&&job.status==='completed'&&<Wardrobe key={job.id} {...{job,request,setError}}/>}
  </details>;
}
function Wardrobe({job,request,setError}){
  const a=job.avatar;
  const [name,title]=useState(''),[colors,tint]=useState({}),[appearance,shape]=useState({});
  const apply=avatar=>request('packageCharacter',{filePath:job.filePath,avatar});
  async function garment(){
    try{
      const r=await window.localAIHub.editorProjects.performance({action:'generationInput',model:true});
      if(!r.ok)throw Error(r.message);
      if(r.data.filePath)apply({garment:r.data.filePath});
    }catch(e){setError(e.message);}
  }
  return <>
    <p>{a.name} · {job.rig.joints} bones · {a.morphs.length} shapes · {Object.keys(a.rig.faceControls).length} face controls · {a.clips} clips</p>
    <details><summary>Face bindings</summary>
      {Object.entries(a.rig.faceControls).map(([k,v])=><p key={k}>{k} · {JSON.stringify(v)}</p>)}
      <p>Adjust bindings in facial animation, then save the selected actor.</p>
    </details>
    <button onClick={garment}>Fit aligned garment</button>
    <p>Choose a static garment in the same rest pose, position and scale. Check bends after transfer.</p>
    {a.garments>0&&<p>Maximum distance to body · {a.maxDistance.toFixed(3)} m</p>}
    <label>Active look<select value={a.look||''} onChange={e=>apply({look:e.target.value})}>
      <option value="">Original</option>{a.variants.map(v=><option key={v.name}>{v.name}</option>)}
    </select></label>
    <details><summary>New look</summary>
      {a.materials.map((m,i)=><label key={i}>{m}<input type="color" value={colors[i]||'#'+a.baseColors[i].slice(0,3).map(x=>Math.round(x**(1/2.2)*255).toString(16).padStart(2,'0')).join('')} onChange={e=>tint({...colors,[i]:e.target.value})}/></label>)}
      {a.morphs.map(m=><label key={m}>{m}<input type="range" min="0" max="1" step=".01" value={appearance[m]??a.rig.appearance[m]??0} onChange={e=>shape({...appearance,[m]:+e.target.value})}/></label>)}
      <input placeholder="Look name" maxLength={80} value={name} onChange={e=>title(e.target.value)}/>
      <button disabled={!name.trim()||a.variants.length>=24||a.variants.some(v=>v.name===name.trim())} onClick={()=>apply({variants:[...a.variants,{name:name.trim(),colors,appearance}],look:name.trim()})}>Save and apply look</button>
    </details>
  </>;
}
