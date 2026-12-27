import React,{useState} from 'react';
import schema from '../../electron/shared/studioNodes.cjs';

export default function PhotoStudio({filePath,request,info,setError,job}){
 const [shot,setShot]=useState(schema.definitions.depthShot.configDefaults);
 const [depthPath,setDepth]=useState('');
 const [images,setImages]=useState([]);
 const [focal,setFocal]=useState(0);
 const [links,setLinks]=useState({});
 async function pick(action,kind,unlink=false){
  try{
   const r=await window.localAIHub.editorProjects.performance({action,kind,unlink});
   if(!r.ok)throw Error(r.message);
   if(r.data.canceled)return;
   if(action==='studioExternal')setLinks(prev=>({...prev,[kind]:r.data.linked}));
   else if(kind==='views')setImages(r.data.files);
   else setDepth(r.data.filePath);
  }catch(e){setError(e.message);}
 }
 function link(kind,name){
  const ready=links[kind]??info?.external?.[kind];
  return <div>
   <button onClick={()=>pick('studioExternal',kind)}>{ready?'Relink':'Link'} {name}</button>
   {ready&&<button onClick={()=>pick('studioExternal',kind,true)}>Unlink {name}</button>}
  </div>;
 }
 function field(key,label){
  const rule=schema.rules.depthShot[key];
  return <label>{label}<input type="number" min={rule.minimum} max={rule.maximum}
   step={rule.type==='integer'?1:.1} value={shot[key]} onChange={e=>setShot({...shot,[key]:+e.target.value})}/></label>;
 }
 return <>
  <details>
   <summary>Depth camera shot</summary>
   <p>Choose a subject image above. Supply a matching white-near depth map or estimate relative depth on CPU. Edges may stretch. Travel is limited to 2%.</p>
   <p>Link a trusted Python environment with Scripts/python.exe, model/depth_anything_v2 and model/depth_anything_v2_vits.pth. Supplied maps can also use TripoSR.</p>
   {link('depth','Depth Anything V2 Small')}
   <button onClick={()=>pick('generationInput','map')}>Choose depth map</button>
   {depthPath&&<button onClick={()=>setDepth('')}>Clear {depthPath.split(/[\\/]/).at(-1)}</button>}
   {field('travelX','Horizontal travel (%)')}{field('travelY','Vertical travel (%)')}
   {field('frames','Frames')}{field('fps','Frames per second')}{field('size','Longest edge (px)')}
   <label><input type="checkbox" checked={shot.flat} onChange={e=>setShot({...shot,flat:e.target.checked})}/> Flat control, ignore depth</label>
   <button disabled={!filePath||/\.gl(tf|b)$/i.test(filePath)} onClick={()=>request('parallax',{filePath,reconstruction:{...shot,depthPath}})}>Create MP4, depth map and Blender scene</button>
  </details>
  <details>
   <summary>Multi-photo photogrammetry</summary>
   <p>Link trusted executable folders. Use COLMAP 4.2 CPU and OpenMVS 2.4 (AGPL). Unlinking keeps the original installations.</p>
   {link('colmap','COLMAP')}{link('openmvs','OpenMVS')}
   <p>Choose 8–48 overlapping PNG or JPEG photos from one lens at the same resolution. Move around a stationary textured object. Avoid reflections and changing backgrounds. Processing can take several minutes.</p>
   <button onClick={()=>pick('generationInput','views')}>Choose photos ({images.length})</button>
   <label>Centered pinhole focal length in pixels (0 for automatic)<input type="number" min="0" max="100000" value={focal} onChange={e=>setFocal(+e.target.value)}/></label>
   <button disabled={images.length<8||images.length>48} onClick={()=>request('photogrammetry',{reconstruction:{images,focalPx:focal}})}>Reconstruct textured GLB</button>
  </details>
  {job.registration&&<p>{job.registration.registered}/{job.registration.total} cameras · {job.registration.errorPx} px mean reprojection error{job.registration.densePoints?' · '+job.registration.densePoints.toLocaleString()+' dense points':''}</p>}
  {[job.videoPath,job.depthPath,job.blendPath,job.reportPath,job.reportPath&&job.filePath].filter(Boolean).map(file=><p className="break-all select-text" key={file}>{file}</p>)}
 </>;
}
