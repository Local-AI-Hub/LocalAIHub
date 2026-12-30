import React,{useState} from 'react';
import {MotionJob} from './MotionWorkers';

async function blender(args){
 const r=await window.localAIHub.editorProjects.blender(args);
 if(!r.ok)throw Error(r.message||'Check Blender installation.');
 return r.data;
}
export default function SoftBake({setError}){
 const [selection,set]=useState(),[index,choose]=useState(0),[busy,wait]=useState(false);
 async function inspect(){
  wait(true);
  try{
   let r=await blender({action:'inspect'});
   while(['queued','running','canceling'].includes(r.status)){
    await new Promise(resolve=>setTimeout(resolve,500));
    r=await blender({action:'job'});
   }
   if(r.status==='ready'){set(r.selection);choose(0);}
   else if(r.status==='failed')throw Error(r.message);
  }catch(e){setError(e.message);}finally{wait(false);}
 }
 return <details className="space-y-2"><summary>Garment cloth, bedding &amp; strand hair</summary>
   <p>Inspect a trusted local Blender project. Bakes create a separate project with a relative cache.</p>
   <button type="button" disabled={busy} onClick={inspect}>{busy?'Inspecting…':'Inspect .blend'}</button>
   {selection&&<><p className="break-all">{selection.source}</p>
    <label>Scene<select value={index} onChange={e=>choose(+e.target.value)}>{selection.scenes.map((s,i)=><option key={s.name} value={i}>{s.name}</option>)}</select></label>
    <BakeForm key={selection.id+index} selectionId={selection.id} scene={selection.scenes[index]} setError={setError}/></>}
 </details>;
}
export function BakeForm({selectionId,scene,setError}){
 const [target,select]=useState(''),[options,set]=useState({}),[extra,json]=useState('{}'),[plan,preview]=useState(),[job,watch]=useState(),[busy,wait]=useState(false);
 const [start,from]=useState(scene.start),[end,to]=useState(Math.min(scene.end,scene.start+47));
 const objects=scene.surfaces||[],item=objects.find(o=>o.name===target),hair=item?.kind==='CURVES';
 const rig=scene.armatures.find(r=>r.name===options.rig);
 function update(k,v){set({...options,[k]:v});preview(null);}
 function multi(k,label,names){
  return names.length>0&&<details><summary>{label} ({options[k]?.length||0})</summary>
   <div className="max-h-40 overflow-auto">{names.map(n=><label key={n} className="block">
    <input type="checkbox" checked={options[k]?.includes(n)||false} onChange={e=>update(k,e.target.checked?[...(options[k]||[]),n]:options[k].filter(x=>x!==n))}/> {n}
   </label>)}</div></details>;
 }
 async function send(){
  wait(true);
  try{
   const r=await blender({action:hair?'hairBake':'clothBake',phase:plan?'start':'plan',selectionId,scene:scene.name,start,end,bake:{...JSON.parse(extra),...options,target}});
   if(plan){watch(r.id);preview(null);}else preview(r);
  }catch(e){setError(e instanceof SyntaxError?'Check advanced simulation JSON.':e.message);}finally{wait(false);}
 }
 return <div className="space-y-2">
  <label>Simulation target<select value={target} onChange={e=>{select(e.target.value);set({});preview(null);json('{}');}}>
   <option value="">Choose mesh or Hair Curves</option>{objects.map(o=><option key={o.name} value={o.name}>{o.name} · {o.kind==='MESH'?'Cloth':'Hair'} · {o.points} points</option>)}
  </select></label>
  {item&&<><label>First frame<input type="number" value={start} onChange={e=>{from(+e.target.value);preview(null);}}/></label>
  <label>Last frame<input type="number" value={end} onChange={e=>{to(+e.target.value);preview(null);}}/></label>
  <label>Rig<select value={options.rig||''} onChange={e=>{set({...options,rig:e.target.value||undefined,head:undefined});preview(null);}}>
    <option value="">Object space</option>{scene.armatures.map(r=><option key={r.name}>{r.name}</option>)}</select></label>
  {hair&&rig&&<label>Head bone<select value={options.head||''} onChange={e=>update('head',e.target.value||undefined)}><option value="">Follow object</option>{rig.bones.map(b=><option key={b.name}>{b.name}</option>)}</select></label>}
  {!hair&&multi('pins','Pin groups',item.groups)}
  {multi('colliders','Collider meshes',objects.filter(o=>o.kind==='MESH'&&o!==item).map(o=>o.name))}
  <details><summary>Simulation settings</summary>
   <p>Optional JSON. Clearance and selfDistance use meters. Cuts reset the pose.</p>
   <code className="break-all">{hair?'{"guideStride":2,"zones":[{"first":0,"last":1,"mode":"tuck"}]}':'{"steps":6,"grabs":[{"group":"Grip","bone":"Hand","start":2,"end":8}]}'}</code>
   <textarea className="store-input w-full" rows={4} value={extra} onChange={e=>{json(e.target.value);preview(null);}}/>
  </details>
  {plan&&<p>{plan.points} points · {plan.end-plan.start+1} frames · {(plan.cacheBytes/1048576).toFixed(2)} MiB cache · allow {Math.ceil(plan.ramBytes/1048576)} MiB working RAM plus scene and Blender.</p>}
  <button type="button" disabled={busy} onClick={send}>{plan?'Bake to new Blender copy':'Check bake plan'}</button></>}
  <MotionJob id={job} setError={setError}/>
 </div>;
}
