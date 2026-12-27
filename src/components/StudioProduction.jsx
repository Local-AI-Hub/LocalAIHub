import studioModel from '../../electron/shared/studio.cjs';
import * as THREE from 'three';
import React,{useEffect,useState} from 'react';

async function action(args){
  const r=await window.localAIHub.editorProjects.studioAction(args);
  if(!r?.ok)throw Error(r?.message||'Unable to complete this operation.');
  return r.data;
}
function Choose({label,rows=[],choose}){
  return <select aria-label={label} value="" onChange={e=>choose(e.target.value)}>
    <option disabled value="">{label}</option>
    {rows.map(r=><option key={r.id} value={r.id}>{r.name}{r.kind?' / '+r.kind:''}</option>)}
  </select>;
}
function MotionReview({project,range,setRange,run,setFrame,setError}){
  const [result,setResult]=useState(null),[pending,wait]=useState('');
  const {start,end}=range;
  const report=result?.report;
  const current=report&&report.revision===project.revision&&report.start===start&&report.end===end;
  const [message,note]=useState('');
  const [folder,save]=useState('');
  async function review(op){
    wait(op);setError('');note('');
    try{
      const response=await action({action:op,projectId:project.id,revision:project.revision,start,end});
      if(op==='optimize'){
        note('Removed '+response.report.redundant+' channel samples. Undo restores the original keys.');
        setResult(null);
        if(response.revision!==project.revision)await run('open');
      }else{
        setResult(response);
        if(response.folderPath){
          save(response.folderPath);
          note('Saved '+response.clips.length+' character files and the portable scene.');
        }
      }
    }catch(e){setError(e.message);}
    finally{wait('');}
  }
  return <details className="studio-review">
    <summary>Motion review and handoff</summary>
    <fieldset disabled={!!pending}>
      <p>All characters · shares the Blender output range · up to 600 frames</p>
      <div className="studio-vector">{['start','end'].map(k=><label key={k}>{k==='start'?'First':'Last'}
        <input type="number" min="0" max="99999" value={range[k]} onChange={e=>setRange({...range,[k]:+e.target.value})}/>
      </label>)}</div>
      <button onClick={()=>review('diagnose')}>Review scene</button>
      {report&&!current&&<p>The scene or range changed. Review again.</p>}
      {current&&<>
        <p>{report.characters.length} posed characters · {report.errors} errors · {report.warnings} warnings</p>
        {report.characters.map(c=><details key={c.id}>
          <summary>{c.name} · {c.edits} edits</summary>
          <p>{c.contactFrames} contact frames · {c.overridden} overridden samples</p>
          <p>Peak reach error {(100*c.maxMiss).toFixed(2)} cm · balance offset {(100*c.maxBalanceCorrection).toFixed(2)} cm</p>
          <button onClick={()=>setFrame(c.peakFrame)}>Largest turn {c.peakDegrees.toFixed(1)}° · frame {c.peakFrame}</button>
          {c.peakFaceFrame!=null&&<button onClick={()=>setFrame(c.peakFaceFrame)}>Largest morph change · {c.morph} · frame {c.peakFaceFrame}</button>}
        </details>)}
        <div style={{maxHeight:220,overflowY:'auto'}}>
          {report.issues.map((row,i)=><button style={{whiteSpace:'normal',textAlign:'left'}} key={i} onClick={()=>setFrame(row.frame)}>
            {row.error?'Error · ':''}{row.frame} · {project.objects.find(o=>o.id===row.objectId)?.name||'Scene'} · {row.message}
          </button>)}
        </div>
        {report.issues.length<report.warnings+report.errors&&<small>Showing a sample of the warnings.</small>}
        <p>{report.redundant} of {report.eligible} linear channel samples removable · {report.savedBytes.toLocaleString()} bytes saved</p>
        <button disabled={!!report.errors||!report.redundant} onClick={()=>review('optimize')}>Remove redundant keys</button>
        <p>Collect the editable scene and bake each posed character for this range. Excludes reference footage and annotations.</p>
        <button disabled={!!report.errors} onClick={()=>review('handoff')}>Save production handoff</button>
      </>}
    </fieldset>
    {pending&&<p role="status">{pending==='handoff'?'Collecting media and baking characters…':'Checking motion…'}</p>}
    {message&&<p role="status">{message}</p>}
    {folder&&<p style={{overflowWrap:'anywhere',userSelect:'text'}}>Last handoff · {folder}</p>}
  </details>;
}

export function Production({project,id,object,scene,run,setError,frame,setFrame}){
  const [lib,setLib]=useState({}),[name,setName]=useState(''),[kind,setKind]=useState('object');
  const [job,setJob]=useState({}),[note,setNote]=useState('');
  const [range,setRange]=useState({mode:'still',start:0,end:95,size:960,samples:4});
  const [waiting,setWaiting]=useState(false);
  const active=['running','publishing','canceling'].includes(job.status);
  const refresh=()=>action({action:'library'}).then(setLib).catch(e=>setError(e.message));
  useEffect(()=>{refresh();setNote('');},[project.id]);
  useEffect(()=>{
    let live=true,t;
    const poll=async()=>{
      try{
        const status=await action({action:'status'});
        if(!live)return;
        setJob(previous=>previous.id&&!job.id&&previous.id!==status.id?previous:status);
        if(['running','publishing','canceling'].includes(status.status))t=setTimeout(poll,500);
      }catch(e){if(live)setError(e.message);}
    };
    poll();
    return ()=>{live=false;clearTimeout(t);};
  },[job.id,project.id]);
  async function request(op,args={}){
    setError('');setNote('');setWaiting(true);
    try{
      const result=await action({action:op,objectId:id,frame,projectId:project.id,revision:project.revision,...args});
      if(['render','cancel'].includes(op)){setJob(result);return;}
      if(op==='sendVideo'){setNote('Added to the video media bin.');return;}
      if(op==='savePreset'||op==='publish'){setNote('Saved in the library.');await refresh();return;}
      await run('open',{},result.objects.length>project.objects.length?result.objects.at(-1).id:id);
    }catch(e){setError(e.message);}
    finally{setWaiting(false);}
  }
  return <>
    <details open><summary>Lighting & camera</summary>
      <select aria-label="Lighting" value={project.light} onChange={e=>scene({light:e.target.value})}>
        {['studio','soft','sunset','night'].map(l=><option key={l}>{l}</option>)}
      </select>
      <label>Background<input type="color" defaultValue={project.background} key={project.background} onBlur={e=>{if(e.target.value!==project.background)scene({background:e.target.value});}}/></label>
      <Choose label="Add camera preset" rows={[{id:'front',name:'Front / layers'},{id:'three',name:'Three-quarter'},{id:'top',name:'Overhead'}]} choose={key=>{
        const camera=crypto.randomUUID();
        const [position,rotation]=({front:[[0,-5,1],[90,0,0]],top:[[0,0,7],[0,0,0]]})[key]||[];
        const transform=key==='three'?studioModel.threeQuarter(project,frame,THREE):{position,rotation};
        run('update',{operations:[{op:'add',type:'camera',id:camera,patch:{name:key+' camera',...transform}},{op:'scene',patch:{camera}}]},camera);
      }}/>
    </details>
    <details><summary>Assets & presets</summary>
      <button onClick={refresh}>Refresh library</button>
      <Choose label="Link Photo project" rows={lib.photos} choose={entryId=>request('photo',{entryId})}/>
      <Choose label="Production assets" rows={lib.entries} choose={entryId=>request('attach',{entryId})}/>
      <button disabled={waiting||!object?.source} onClick={()=>request('publish')}>Publish source locally</button>
      <Choose label="Apply preset" rows={lib.presets} choose={entryId=>request('usePreset',{entryId})}/>
      <select value={kind} aria-label="Preset type" onChange={e=>setKind(e.target.value)}>{['object','material','lighting','pose','action','profile'].map(k=><option key={k}>{k}</option>)}</select>
      <input placeholder="Preset name" maxLength={120} value={name} onChange={e=>setName(e.target.value)}/>
      {kind==='profile'&&<p>Save scale, proportions, morphs, roles, limits and poses. Apply to a matching skeleton in pose mode. Shot animation stays in place.</p>}
      {kind==='action'&&<p>Save frames {range.start} to {range.end} from Blender output. Apply at the playhead on a matching rig.</p>}
      <button disabled={waiting||!name.trim()||(!id&&kind!=='lighting')} onClick={()=>request('savePreset',{kind,name,start:range.start,end:range.end})}>Save preset</button>
    </details>
    <MotionReview key={project.id} {...{project,range,setRange,run,setFrame,setError}}/>
    <details open><summary>Blender output</summary>
      <select aria-label="Output" value={range.mode} onChange={e=>setRange({...range,mode:e.target.value})}>
        {Object.entries({still:'Current frame · PNG',thumbnail:'Auto thumbnail',turntable:'Turntable · MP4',mp4:'Camera · MP4',sequence:'PNG sequence',blend:'Editable Blender scene'}).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      {['start','end','size','samples'].filter(k=>!(['start','end'].includes(k)&&['still','thumbnail'].includes(range.mode)&&kind!=='action')&&!(k==='size'&&range.mode==='thumbnail')).map(k=><label key={k}>{({start:'First frame',end:'Last frame',size:'Width (px)',samples:'Samples'})[k]}
        <input type="number" value={range[k]} onChange={e=>setRange({...range,[k]:+e.target.value})}/></label>)}
      <button disabled={waiting||active} onClick={()=>request('render',{...range,...(['thumbnail','still'].includes(range.mode)?{start:frame}:{})})}>{range.mode==='blend'?'Export .blend':'Render to Outputs'}</button>
      {active&&<><progress value={job.completed} max={job.total}/><button disabled={job.status!=='running'} onClick={()=>request('cancel',{jobId:job.id})}>Cancel render</button></>}
      {job.message&&<p role="status">{job.message}</p>}
      {job.status==='completed'&&job.filePath&&job.settings?.format==='blend'&&<p style={{overflowWrap:'anywhere',userSelect:'text'}}>{job.filePath}</p>}
      {job.status==='completed'&&job.filePath&&job.settings?.format!=='blend'&&<Choose label="Send to Video" rows={lib.videos} choose={entryId=>request('sendVideo',{entryId,jobId:job.id})}/>}
    </details>
    {note&&<p role="status">{note}</p>}
  </>;
}

export function Surface({o,edit,clips,link,Field}){
  const change=patch=>edit(o.id,patch);
  if(o.type==='group')return null;
  if(o.type==='camera')return <>
    <label>Focus distance (m)<Field type="number" min=".01" step="any" value={o.focus} save={focus=>change({focus})}/></label>
    <label>Blender f-stop (0 off)<Field type="number" min="0" step="any" value={o.aperture} save={aperture=>change({aperture})}/></label>
  </>;
  const params=o.material||{roughness:.65,metalness:0};
  return <>
    {!!clips?.length&&<label>Embedded motion<select value={o.clip} onChange={e=>change({clip:+e.target.value})}>
      <option value={-1}>Rest pose</option>{clips.map((s,i)=><option key={i} value={i}>{s}</option>)}
    </select></label>}
    <label>Opacity<Field type="number" min="0" max="1" step="any" value={o.opacity} save={opacity=>change({opacity})}/></label>
    {o.type!=='layer'&&<details><summary>Material</summary>
      <select value="" aria-label="Material preset" onChange={e=>{
        const [color,metalness,roughness]=({brass:['#d2a457',.88,.25],ceramic:['#e6efe9',0,.27],rubber:['#363944',0,.95]})[e.target.value];
        change({color,material:{metalness,roughness},texture:''});
      }}><option disabled value="">Surface preset</option><option value="brass">Brass</option><option value="ceramic">Ceramic</option><option value="rubber">Rubber</option></select>
      {['metalness','roughness'].map(k=><label key={k}>{k}<Field type="number" min="0" max="1" step="any" value={params[k]} save={v=>change({material:{...params,[k]:v}})}/></label>)}
      <button onClick={()=>link('texture',o.id)}>Choose texture</button>
      {o.texture&&<p>{o.texture}</p>}
      <button onClick={()=>change({material:null,texture:'',opacity:1})}>Reset material</button>
    </details>}
  </>;
}
