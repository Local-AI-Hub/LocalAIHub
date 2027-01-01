import React,{useEffect,useState} from 'react';
import AssetRefinement from './AssetRefinement';
import refinement from '../../electron/shared/assetRefinement.cjs';
import schema from '../../electron/shared/studioNodes.cjs';
import capabilities from '../../electron/shared/pipelineCapabilities.cjs';

const labels={backend:'Capture backend',armature:'Animated armature',projectFolder:'Godot project folder',trusted:'I trust this local project',travelX:'Horizontal travel (%)',travelY:'Vertical travel (%)',focalPx:'Focal length (pixels, 0 for automatic)',heightCm:'Height (cm)',shouldersCm:'Across shoulders (cm)',muscularity:'Muscularity (0–1)',bake:'Bake 1K TripoSR texture (vertex fallback)',id:'Selected object ID',objectId:'Actor ID',sourceId:'Source actor ID',actor:'Actor slot ID',prop:'Prop slot ID',extra:'Extra slot ID',
 projectId:'Studio scene',folderPath:'Or portable folder',revision:'Revision (0 for latest)',fps:'Frames per second',lod:'Mesh ratio',qc:'Check frames',passes:'Multilayer EXR',
 videoProjectId:'Video project ID (optional)',clip:'Clip index (-1 for authored keys)',at:'Destination frame',options:'Additional settings',single:'Largest foreground only',
 depth:'Thickness',threshold:'Mask threshold (0 for automatic)',filePath:'Model path',device:'Cycles device',uv:'Generate and pack UVs'};
function WalkthroughPlan({config,update,note}){
 const [job,setJob]=useState(null),[inventory,setInventory]=useState(null);
 const {filePath,scene,frame,trusted,options}=config;
 const key=JSON.stringify([filePath,scene,frame,trusted]);
 useEffect(()=>{setInventory(null);setJob(null);},[key]);
 useEffect(()=>{
  if(!job||job.key!==key)return;
  let stopped=false,timer;
  async function poll(){
   const result=await window.localAIHub.workerJobs({action:'status',jobId:job.id});
   if(stopped)return;
   if(!result.ok){note(result.message);setJob(null);return;}
   note(result.data.message);
   if(['queued','running','publishing','canceling'].includes(result.data.status)){
    timer=setTimeout(poll,750);return;
   }
   if(result.data.status==='completed'){
    const review=await window.localAIHub.editorProjects.blender({action:'readPlan',jobId:job.id});
    if(stopped)return;
    if(review.ok){
     setInventory(review.data);
     update({options:review.data.plan,task:'inspect'});
     note('Review the proposed objects, page numbers, start and interactions below. Select convert when ready.');
    }else note(review.message);
   }
   setJob(null);
  }
  poll();
  return ()=>{stopped=true;clearTimeout(timer);};
 },[job,key]);
 async function inspect(){
  const result=await window.localAIHub.editorProjects.blender({action:'inspectGodot',filePath,scene,frame,trusted});
  if(result.ok)setJob({id:result.data.id,key});else note(result.message);
 }
 return <>
  <button className="ghost-button" disabled={!trusted||!scene||!filePath||!!job} onClick={inspect}>{job?'Inspecting…':'Inspect and replace proposed plan'}</button>
  {inventory&&<details><summary>{inventory.objects.length} meshes and {inventory.lights.length} lights</summary>
   {inventory.warnings.map(w=><p key={w}>{w}</p>)}
   {inventory.objects.map(o=><p key={o.name}>{o.name} · {o.triangles} triangles · {o.collections.join(', ')} · {o.materials.join(', ')} {o.cast?'(cast)':''}</p>)}
   {inventory.lights.map(o=><p key={o.name}>{o.name} · {o.kind} · {o.watts}</p>)}
  </details>}
  {options?.include&&<>
   <p>{options.include.length} selected · {options.interactions?.length} interactions · Godot 4.8 Forward Plus</p>
   <label>Atlas size <select className="store-input" value={options.resolution} onChange={e=>update({options:{...options,resolution:+e.target.value}})}>{[64,128,256,512,1024,2048].map(n=><option key={n}>{n}</option>)}</select></label>
   <label><input type="checkbox" checked={!!options.windows} onChange={e=>update({options:{...options,windows:e.target.checked}})}/> Include tested Windows x64 build</label>
  </>}
  <small>Use a packed .blend. Edit the plan in Blender world meters. Keep pages aligned with include. Check floor and player clearance. Manage jobs in Settings.</small>
 </>;
}
function JsonField({value,change,large}){
 const [draft,set]=useState(null),[invalid,warn]=useState(false);
 return <><textarea className="store-input w-full font-mono text-xs" rows={large?16:3} value={draft??JSON.stringify(value,null,2)}
   onBlur={()=>{if(!invalid)set(null);}}
   onChange={e=>{
    const raw=e.target.value;set(raw);
    try{
     const x=JSON.parse(raw);
     if(x&&typeof x==='object'&&Array.isArray(x)===Array.isArray(value)){change(x);warn(false);return;}
    }catch{ /* keep incomplete input */ }
    warn(true);
   }}/>
   {invalid&&<span className="text-amber-200">Incomplete JSON. The last valid settings still apply.</span>}</>;
}
export default function StudioNodeFields({node,update}){
 const [scenes,setScenes]=useState([]),[message,note]=useState(''),[busy,wait]=useState(false);
 const {type,config:c}=node,render=['studioPreview','studioRender'].includes(type);
 const catalog=schema.choices(type);
 useEffect(()=>{
  if(type!=='studioScene')return;
  let live=true;
  window.localAIHub.editorProjects.studio({action:'list'}).then(r=>{if(live&&r.ok)setScenes(r.data);});
  return ()=>{live=false;};
 },[type]);
 async function discover(){
  wait(true);
  try{
   if(type==='godotProject'){
    const result=await window.localAIHub.editorProjects.godot({action:'check'});
    note(result.ok?result.data.message:result.message);
    return;
   }
   if(type==='humanoitCharacter'){
    if(c.nativeGlb||c.portableGlb){note('Local file import needs no editor process. Rig and materials are checked during import.');return;}
    const result=await window.localAIHub.editorProjects.humanoit({action:'check'});
    note(result.ok?'Humanoit assets verified.':result.message);
    return;
   }
   const r=await window.localAIHub.editorProjects.performance({action:'generation',options:{action:'discover'}});
   note(r.ok?capabilities.studioReadiness(node,r.data):r.message);
  }catch{note('Could not inspect local Studio tools.');}finally{wait(false);}
 }
 const fields=schema.definitions[type].configDefaults;
 return <div className="space-y-3 text-sm">
  <p className="text-slate-300">{schema.definitions[type].description}</p>
  {('environment' in fields||render||['godotProject','depthShot','photogrammetry','humanoitCharacter','characterPreparation','meshCleanup','studioPhysics'].includes(type))&&<button className="ghost-button" disabled={busy} onClick={discover}>{busy?'Checking local tools…':'Check local requirements'}</button>}
  {message&&<p role="status">{message}</p>}
  {type==='humanoitCharacter'&&<>
   <p>For a dressed character, launch Humanoit from Library. Choose hair and clothing, build the rig with expressions, then export Animation rig with textures and four weights. Choose the saved GLB here.</p>
   {['nativeGlb','portableGlb'].map(key=><button key={key} className="ghost-button" onClick={async()=>{const r=await window.localAIHub.editorProjects.studioFile('model');if(r.ok&&r.data)update({nativeGlb:'',portableGlb:'',[key]:r.data});else if(!r.ok)note(r.message);}}>{key==='nativeGlb'?'Choose Animation rig GLB':'Choose portable character GLB'}</button>)}
   {(c.nativeGlb||c.portableGlb)&&<button className="ghost-button" onClick={()=>update({nativeGlb:'',portableGlb:''})}>Return to local fitting</button>}
  </>}
  {type==='blenderWalkthrough'&&<WalkthroughPlan key={node.id} config={c} update={update} note={note}/>}
  {type==='godotProject'&&<>
   <button className="ghost-button" onClick={async()=>{const r=await window.localAIHub.editorProjects.godot({action:'project'});if(r.ok&&r.data.folder)update({projectFolder:r.data.folder,trusted:false});else if(!r.ok)note(r.message);}}>Choose Godot project</button>
   <small>Only simple text scenes and embedded media. Imports and settings are regenerated on a copy. Export requires an unsigned Windows x64 all-resources preset and matching templates.</small>
  </>}
  {type==='meshInput'&&<button className="ghost-button" onClick={async()=>{const r=await window.localAIHub.editorProjects.studioFile('model');if(r.ok&&r.data)update({filePath:r.data});else if(!r.ok)note(r.message);}}>Choose GLB or glTF</button>}
  {'project' in fields&&<AssetRefinement value={c} update={update} model={type==='meshCleanup'} batch={type==='batchImageTo3D'} canProject={!c.engine||c.engine==='triposr'} onError={note}/>}
  {Object.entries(fields).map(([k,def])=>{
   if(type==='godotProject'&&k==='preset'&&c.task!=='export')return null;
   if(type==='humanoitCharacter'&&(c.nativeGlb||c.portableGlb)&&!((k==='nativeGlb'||k==='portableGlb')&&c[k]))return null;
   if('project' in fields&&Object.hasOwn(refinement.defaults,k))return null;
   if(k==='bake'&&c.engine&&c.engine!=='triposr')return null;
   if(type==='studioPhysics'&&c.task==='collisions'&&['id','floor'].includes(k)||k==='engine'&&def==='hull'||k==='device'&&c.engine==='eevee'||k==='mode'&&!render&&c.engine&&c.engine!=='triposr'||k==='pose'&&type==='characterPreparation'&&c.method!=='fit'||['skeleton','rigid'].includes(k)&&c.method!=='skeleton'||k==='weights'&&c.action!=='expression')return null;
   const value=c[k]??def,change=x=>update({[k]:x,...(k==='projectFolder'||['clothBake','hairBake','blenderMotionQA','blenderWalkthrough'].includes(type)&&k==='filePath'?{trusted:false}:{}),...(k==='engine'&&x!=='triposr'&&'bake' in fields?{bake:false,project:false,views:[]}:{})});
   const title=type==='blenderWalkthrough'&&k==='options'?'Conversion plan':['clothBake','hairBake','blenderMotionQA','blenderWalkthrough'].includes(type)&&k==='filePath'?'Trusted .blend file':type==='godotProject'&&k==='preset'?'Windows export preset':type==='turntable3D'&&['start','duration'].includes(k)?k+' (seconds)':labels[k]||k[0].toUpperCase()+k.slice(1);
   return <label key={k} className="block space-y-1"><span>{title}</span>
    {k==='projectId'?<select className="store-input w-full" value={value} onChange={e=>update({projectId:e.target.value,folderPath:'',revision:0})}><option value="">Choose scene</option>{scenes.map(s=><option key={s.id} value={s.id}>{s.name} · v{s.revision}</option>)}</select>:
     catalog[k]?<select className="store-input w-full" value={value} onChange={e=>change(typeof def==='number'?+e.target.value:e.target.value)}>{catalog[k].map(v=><option key={v} value={v}>{v}</option>)}</select>:
     typeof def==='boolean'?<input className="ml-2" type="checkbox" checked={value} onChange={e=>change(e.target.checked)}/>:
     typeof def==='object'?<JsonField large={type==='blenderWalkthrough'} key={node.id} value={value} change={change}/>:
     <input className="store-input w-full" type={typeof def==='number'?'number':'text'} min={schema.rules[type]?.[k]?.minimum} max={schema.rules[type]?.[k]?.maximum} step={schema.rules[type]?.[k]?.type==='integer'?1:'any'} value={value} onChange={e=>change(typeof def==='number'?+e.target.value:e.target.value)}/>}
   </label>;
  })}
  {type==='humanoitCharacter'&&!c.nativeGlb&&!c.portableGlb&&<small>Identity shapes the neutral head. Face exports expressions. Anatomy adds eyes and dental geometry with morph controls. Face values from -100 to 100 override the preset ({Object.keys(schema.rules[type].faceValues.properties).join(', ')}). Portable GLB instead preserves a finished local skinned export with its original rig and materials, ignoring fitting settings.</small>}
  {type==='studioAssembly'&&<small>Steps build the set. Operations edit IDs. Actions run interactions and camera moves in order. Example: {JSON.stringify([{task:'camera',target:'actor',height:1.5}])}</small>}
 </div>;
}
