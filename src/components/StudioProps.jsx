import PhotoStudio from './PhotoStudio';
import AssetRefinement from './AssetRefinement';
import spec from '../../electron/shared/assetRefinement.cjs';
import {CharacterLibrary} from './CharacterLibrary';
import {HumanCapture} from './HumanCapture';
import {Reconstruction} from './Reconstruction';
import {CharacterCreator,RigControls,RigReport} from './CharacterCreator';
import React,{useEffect,useState} from 'react';

async function call(project,options){
  const result=await window.localAIHub.editorProjects.performance({action:'generation',projectId:project.id,revision:project.revision,options});
  if(!result?.ok)throw Error(result?.message||'Could not access Studio generation.');
  return result.data;
}
export function StudioProps({project,run,setError,object}){
  const [job,show]=useState({}),[info,report]=useState(null),[waiting,wait]=useState(false);
  const [filePath,select]=useState(''),[settings,set]=useState({mode:'lowVram',resolution:96,ratio:1,weld:.0001,normalize:true,largest:false,smooth:true,material:'vertex',color:'#b1bfcc',roughness:.65,metalness:0});
  const change=(k,v)=>set(old=>({...old,[k]:v}));
  const active=['running','publishing','canceling'].includes(job.status);
  const [refine,configure]=useState(spec.defaults);
  const [bake,setBake]=useState(false),[history,setHistory]=useState(null);
  const model=/\.gl(tf|b)$/i.test(filePath);
  const canBake=!model&&(settings.reconstruction?.engine||'triposr')==='triposr'&&settings.material==='vertex';
  useEffect(()=>{
    if(job.status&&!active)return;
    let live=true;
    const timer=setTimeout(()=>call(project,{action:'status'}).then(j=>{if(live)show(j);}).catch(e=>setError(e.message)),active?900:5);
    return ()=>{live=false;clearTimeout(timer);};
  },[job,project.id]);
  useEffect(()=>{
    if(job.action==='prepare' && job.status==='completed'){
      report(current=>current && {...current,modelReady:true});
    }
  },[job.action,job.status]);
  function input(file){
    configure(spec.defaults);
    select(file);
    change('material',/\.gl(tf|b)$/i.test(file)?'preserve':'vertex');
  }
  function retryDetail(stage){
    const {target,quads,transfer}=job.refinement.settings.refine;
    input(stage);
    configure({...spec.defaults,target,quads,transfer});
    set(old=>({...old,ratio:1,weld:0,normalize:false,largest:false}));
  }
  async function pick(model){
    try{
      const r=await window.localAIHub.editorProjects.performance({action:'generationInput',model});
      if(!r?.ok)throw Error(r?.message);
      if(r.data.filePath)input(r.data.filePath);
    }catch(e){setError(e.message);}
  }
  async function request(action,args={}){
    setError('');wait(true);
    try{
      const data=await call(project,{action,...args});
      if(action==='discover'){
        report(data);
        const first=data.environments.find(e=>e.id===settings.environment)||data.environments.find(e=>e.cuda)||data.environments[0];
        if(first){change('environment',first.id);if(!first.cuda)change('mode','cpu');}
      }else if(action==='refinements'){
        setHistory({rows:data,offset:args.offset||0});
      }else if(action==='import')await run('open',{},data.objects.at(-1).id);
      else show(data);
      return data;
    }catch(e){setError(e.message);}
    finally{wait(false);}
  }
  const slider=(label,k,min=0)=><label>{label} {settings[k]}<input type="range" value={settings[k]} min={min} max="1" step=".05" onChange={e=>change(k,+e.target.value)}/></label>;
  return <details className="studio-props">
    <summary>Characters, depth shots, photogrammetry and mesh cleanup</summary>
    <fieldset disabled={waiting||active}>
      <button onClick={()=>request('discover')}>{waiting?'Checking…':'Check local setup'}</button>
      {info&&<>
        <p>Blender {info.blenderReady?'ready':'missing'} · TripoSR weights {info.modelReady?'verified':'missing'}</p>
        {!info.modelReady&&<button onClick={()=>request('prepare')}>Download checkpoint (1.68 GB)</button>}
        {!info.environments.length?<p>Install or repair TripoSR in the Store. Mesh cleanup only needs Blender.</p>:
          <label>Python environment<select value={settings.environment||''} onChange={e=>change('environment',e.target.value)}>
            {info.environments.map(e=><option key={e.id} value={e.id}>{e.id} · {e.gpu||'CPU'}</option>)}
          </select></label>}
      </>}
      <CharacterCreator invoke={args=>call(project,args)} {...{info,request,setError}}/>
      <HumanCapture {...{job,info,settings,request,setError}}/>
      <details onToggle={e=>{if(e.target.open)request('refinements');}}>
        <summary>Saved prop refinements</summary>
        {history?.rows.length===0&&<p>No results on this page.</p>}
        {history?.rows.map(row=><button key={row.id} onClick={()=>request('status',{jobId:row.id})}>
          {row.name}{row.partial?' (partial)':''} · {new Date(row.created).toLocaleString()}{row.baked?' · 1K':''}
        </button>)}
        {!!history?.offset&&<button onClick={()=>request('refinements',{offset:history.offset-25})}>Previous</button>}
        {history?.rows.length===25&&<button onClick={()=>request('refinements',{offset:history.offset+25})}>Next</button>}
      </details>
      <button onClick={()=>pick(false)}>Choose subject image</button>
      <button onClick={()=>pick(true)}>Choose GLB / glTF</button>
      {object?.source&&<button onClick={()=>input(object.source)}>Use selected source</button>}
      <CharacterLibrary invoke={args=>call(project,args)} filePath={model?filePath:''} {...{job,object,request,setError}}/>
      <PhotoStudio {...{filePath,request,info,setError,job}}/>
      <Reconstruction {...{filePath,model,settings,change,request,setError,info,job}}/>
      {filePath&&<>
        <p title={filePath}>{filePath.split(/[\\/]/).at(-1)}</p>
        {!model&&<>
          <p>Use one centered object with a transparent background. Photo cutouts work best.</p>
          <select aria-label="Generation mode" value={settings.mode} onChange={e=>change('mode',e.target.value)}>
            <option value="lowVram">Low VRAM · CUDA</option><option value="cpu">CPU</option>
          </select>
          <label>Surface resolution<select value={settings.resolution} onChange={e=>change('resolution',+e.target.value)}>
            {[64,96,128,192,256].map(n=><option key={n}>{n}</option>)}
          </select></label>
        </>}
        {(model||!settings.reconstruction?.engine||settings.reconstruction.engine==='triposr')&&<RigControls key={filePath} {...{filePath,model,settings,request,job}}/>}
        {model&&<button onClick={()=>request('inspect',{filePath})}>Inspect static mesh</button>}
        {slider('Keep faces','ratio',.05)}
        <label>Weld distance<input type="number" min="0" max=".05" step=".0001" value={settings.weld} onChange={e=>change('weld',+e.target.value)}/></label>
        {Object.entries({largest:'Keep only largest part',smooth:'Smooth shading',normalize:'Center, ground and fit to 1 m'}).map(([k,label])=><label key={k}><input type="checkbox" checked={settings[k]} onChange={e=>change(k,e.target.checked)}/>{label}</label>)}
        <select aria-label="Prop material" value={settings.material} onChange={e=>change('material',e.target.value)}>
          <option value="preserve">Original material</option><option value="vertex">Vertex colors</option><option value="solid">Solid finish</option>
        </select>
        {settings.material==='solid'&&<input type="color" aria-label="Prop color" value={settings.color} onChange={e=>change('color',e.target.value)}/>}
        {settings.material!=='preserve'&&<>{slider('Metalness','metalness')}{slider('Roughness','roughness')}</>}
        {(model||canBake)&&<AssetRefinement value={refine} model={model} update={patch=>configure(old=>({...old,...patch}))} onError={setError}/>}
        {canBake&&<label><input type="checkbox" checked={bake} onChange={e=>setBake(e.target.checked)}/> Bake 1K TripoSR color texture</label>}
        {canBake&&bake&&<p>Samples the original surface before cleanup. Keeps a vertex-colored copy. Up to 200,000 faces.</p>}
        <button disabled={!model&&(settings.reconstruction?.engine==='hull'||!info?.environments.length||!settings.environment)} onClick={()=>request(model?'cleanup':'generate',{filePath,...settings,refine:model||canBake?refine:undefined,bake:canBake&&bake})}>{model?'Clean a copy':'Generate prop'}</button>
      </>}
    </fieldset>
    {job.message&&<p role="status">{job.message}{job.status==='running'&&job.downloadedBytes?' · '+Math.floor(job.downloadedBytes/1000000)+' MB':''}</p>}
    {job.status==='running'&&<button onClick={()=>request('cancel',{jobId:job.id})}>Cancel</button>}
    {job.preparation&&<p>{job.preparation.engine} · {job.preparation.views} views · {job.preparation.methods.join(', ')}</p>}
    {job.cutoutPath&&<button disabled={active||waiting} onClick={()=>input(job.cutoutPath)}>Use isolated image</button>}
    {job.mesh&&<p>{job.mesh.holesFilled} holes filled · {job.mesh.nonManifold} non-manifold edges · {job.mesh.uvLayers} UV layers</p>}
    {job.inspection&&<details>
      <summary>Source inspection · {job.inspection.faces.toLocaleString()} faces</summary>
      <p>{job.inspection.geometricVertices.toLocaleString()} positions{job.inspection.vertices!==job.inspection.geometricVertices&&' ('+job.inspection.vertices.toLocaleString()+' encoded vertices)'} · {job.inspection.components} components · {job.inspection.boundary} boundary edges · {job.inspection.degenerate} tiny faces</p>
      <p>{job.inspection.uvLayers} UV layers · {job.inspection.materials} materials · {job.inspection.colors} color layers</p>
      {job.refinement?.artifacts?.filePath&&<p>Source: {job.refinement.inputs[0].path.split(/[\\/]/).pop()} · {(job.refinement.artifacts.filePath.bytes/1048576).toFixed(2)} MB final</p>}
    </details>}
    {job.bake&&<p>{job.bake.status==='baked'?'1K embedded texture · '+job.bake.elapsedSeconds.toFixed(1)+' s · '+job.bake.peakReservedMB+' MB CUDA reserved'+(job.bake.repacked?' · repacked charts':''):'Bake unavailable · vertex colors retained'}</p>}
    {job.highPath&&<details open>
      <summary>Verified copies {job.selectedStage && (' · '+job.selectedStage+' selected')} {job.finalTriangles && (' · '+job.finalTriangles+' triangles')}</summary>
      {job.failures?.filter(f=>f.stage==='Detail').map(f=>{
        const stage=job[f.retryFrom.toLowerCase()+'Path'];
        return stage&&job.refinement?.settings?.refine&&<button key={f.stage} disabled={waiting||active} onClick={()=>retryDetail(stage)}>Set up Detail retry from {f.retryFrom}</button>;
      })}
      {['high','geometry','photo','detail','pbr'].map(key=>job[key+'Path']&&<button key={key} disabled={waiting||active} onClick={()=>input(job[key+'Path'])}>Refine {key} copy</button>)}
    </details>}
    {job.stages?.length>0&&<details open>
      <summary>Surface results</summary>
      {job.stages.map(s=><div className="mb-2" key={s.stage}>
        <p>{s.stage} · {s.triangles.toLocaleString()} triangles · {(s.bytes/1048576).toFixed(2)} MiB</p>
        <p>{s.seconds.toFixed(1)} s · {s.peakWorkingSetMB??'unknown'} MiB peak RAM</p>
        {s.stage==='Geometry'&&<p>{s.accepted?'Axis scales '+s.scale.map(x=>x.toFixed(3)).join(', ')+' · weighted silhouette gain '+(100*s.weightedGain).toFixed(1)+' percentage points':'Kept original geometry'}</p>}
        {s.uncoveredAfterPadding!=null&&<p>{s.occupiedTexels} occupied texels · {s.uncoveredBeforePadding} uncovered before padding, {s.uncoveredAfterPadding} after · {s.negativeTangentZ} negative tangent Z</p>}
        {s.views&&<p>{Math.round(s.coverage*100)}% of surface sampled · view scores {s.views.map(v=>v.score.toFixed(2)).join(', ')}</p>}
      </div>)}
      {['high','geometry','photo','detail'].map(variant=>job[variant+'Path']&&<button key={variant} disabled={waiting||active} onClick={()=>request('import',{jobId:job.id,variant})}>Add {variant} stage</button>)}
      {job.filePath&&<button disabled={waiting||active} onClick={()=>input(job.filePath)}>Refine finished copy</button>}
      <p className="break-all">Outputs · {job.recordPath}</p>
      <p>{Object.values(job.refinement?.artifacts||{}).filter(a=>/\.(png|obj)$/i.test(a.name)).map(a=>a.name).join(', ')}</p>
    </details>}
    {job.rawPath&&<>
      <button disabled={waiting||active} onClick={()=>input(job.rawPath)}>Refine original again</button>
      <button disabled={waiting||active} onClick={()=>request('import',{jobId:job.id,variant:'raw'})}>Add original to scene</button>
    </>}
    {job.texturedPath&&<button disabled={waiting||active} onClick={()=>request('import',{jobId:job.id,variant:'textured'})}>Add textured original</button>}
    {(job.warnings||job.mesh?.warnings)?.map(message=><p key={message} className="text-amber-100">{message}</p>)}
    {job.benchmark&&<p>{job.benchmark.device} · {job.benchmark.seconds}s inference · {job.benchmark.peakWorkingSetMB} MB peak process memory · {job.benchmark.peakReservedMB} MB CUDA reserved</p>}
    {job.unriggedPath&&<button disabled={active||waiting} onClick={()=>input(job.unriggedPath)}>Use unrigged copy for guided fitting</button>}
    {job.rig&&<RigReport rig={job.rig}/>}
    {['completed','partial'].includes(job.status)&&job.filePath&&<>
      {job.mesh&&<p>{job.mesh.before} → {job.mesh.faces} faces</p>}
      <button disabled={waiting} onClick={()=>request('import',{jobId:job.id,acceptWarnings:!!job.rig&&!job.rig.passed})}>{job.rig?(job.rig.passed?'Add character to scene':'Accept warnings and add character'):'Add prop to this scene'}</button>
    </>}
  </details>;
}
