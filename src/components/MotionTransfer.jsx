import {BlenderQA} from './MotionWorkers';
import React,{useState,useEffect} from 'react';

const active=job=>['running','canceling','publishing'].includes(job?.status);
export default function MotionTransfer({project,id,frame,end,run,setError,clips}){
  const rigs=project.objects.filter(o=>['asset','skeleton'].includes(o.type)&&/\.gl(tf|b)$/i.test(o.source));
  const [source,setSource]=useState(''),[external,setExternal]=useState(false);
  const sourceId=rigs.find(o=>o.id===source)?.id||rigs[0]?.id;
  const [job,setJob]=useState(null),[pending,setPending]=useState(false);
  const [scene,setScene]=useState(''),[arm,setArm]=useState('');
  const report=job?.selection;
  const shot=report?.scenes.find(s=>s.name===scene);
  const [range,setRange]=useState({start:0,end,at:frame,rootScale:1,clip:-1});
  const [bounds,setBounds]=useState({});
  const [preview,setPreview]=useState(null),[mapping,setMapping]=useState({}),[joint,setJoint]=useState('');
  const [preset,setPreset]=useState('auto'),[rootMode,setRootMode]=useState('absolute');
  const [notice,setNotice]=useState('');
  useEffect(()=>{setPreview(null);setMapping({});setJoint('');},[sourceId,id,external,preset,scene,arm,report?.id,project.revision]);
  useEffect(()=>setRange(r=>({...r,clip:-1})),[sourceId]);
  function choose(s){
    setScene(s?.name||'');setArm(s?.armatures[0]?.name||'');
    setBounds({start:s?.start,end:s?.end});
  }
  useEffect(()=>{
    if(!active(job))return;
    let live=true;
    const timer=setTimeout(async()=>{
      try{
        const r=await window.localAIHub.editorProjects.blender({action:'job'});
        if(!live)return;
        if(!r.ok||r.data.id!==job.id)throw Error(r.message||'The active Blender job changed. Inspect again.');
        setJob(r.data);
        if(r.data.status==='ready')choose(r.data.selection.scenes.find(s=>s.name===r.data.selection.active)||r.data.selection.scenes[0]);
      }catch(e){if(live){setError(e.message);setJob(null);}}
    },800);
    return ()=>{live=false;clearTimeout(timer);};
  },[job]);
  async function send(action){
    setPending(true);setError('');setNotice('');
    try{
      const api=window.localAIHub.editorProjects;
      const params={selectionId:report?.id,scene,armature:arm};
      const r=['inspect','cancel','reveal'].includes(action)?
        await api.blender({action,...(action==='cancel'?{id:job.id}:{})}):
        await api.studioAction({action,projectId:project.id,revision:project.revision,
          ...(action==='extractRig'?{...params,...bounds}:{sourceId,...(external?{...params,rootMode,...(preset==='auto'?{}:{preset})}:{objectId:id}),...range,mapping})});
      if(!r.ok)throw Error(r.message||'Could not complete this operation.');
      const data=r.data;
      if(action==='reveal'||!data||data.canceled)return;
      if(action.startsWith('map')){
        setPreview(data);setJoint(String(data.sourceBones[0]?.id));
      }else if(action==='transferMotion'){
        setNotice('Layer added at frames '+data.start+'–'+data.end+'. '+data.animated+' animated joints. '+(data.ignored.length?'Ignored channels — '+data.ignored.join(', '):''));
        await run('open',{},id);
      }else{
        setJob(data);
        if(data.status==='ready')choose(data.selection.scenes[0]);
      }
    }catch(e){setError(e.message);}
    finally{setPending(false);}
  }
  function number(label,key,obj=range,update=setRange){
    return <label>{label} <input type="number" step={key==='rootScale'?0.1:1} value={obj[key]??''}
      onChange={e=>update({...obj,[key]:e.target.value===''?'':Number(e.target.value)})}/></label>;
  }
  const clipEnd=preview?.clipEnds?.[range.clip];
  const matches=preview?.entries.filter(m=>String(m.from)===joint)||[];
  const target=rigs.find(o=>o.id===id);
  return <details><summary>Motion transfer &amp; Blender rigs</summary>
    <fieldset disabled={pending||active(job)} className="min-w-0 space-y-2">
      <button onClick={()=>send('inspect')}>Inspect .blend file</button>
      {report&&<>
        <label>Scene <select value={scene} onChange={e=>choose(report.scenes.find(s=>s.name===e.target.value))}>
          {report.scenes.map(s=><option key={s.name}>{s.name}</option>)}</select></label>
        <label>Armature <select value={arm} onChange={e=>setArm(e.target.value)}>
          {shot?.armatures.map(a=><option key={a.name}>{a.name}</option>)}</select></label>
        {arm?<>{number('First Blender frame','start',bounds,setBounds)}{number('Last','end',bounds,setBounds)}
          {shot&&<BlenderQA key={report.id+scene+arm} selectionId={report.id} scene={shot} actor={arm} setError={setError}/>}
          <button onClick={()=>send('extractRig')}>Export rig and clip to GLB</button></>:<small>No armature in this scene.</small>}
      </>}
      {job?.status==='completed'&&job.filePath?.endsWith('.glb')&&<button onClick={()=>{
        const key=crypto.randomUUID();
        run('update',{operations:[{op:'add',id:key,type:'skeleton',patch:{name:job.settings.armature,source:job.filePath,clip:-1}}]},key);
        setSource(key);
      }}>Add exported rig to scene</button>}
      {job?.folder&&<button onClick={()=>send('reveal')}>Open output folder</button>}
      {sourceId?<><label>Motion source <select value={sourceId} onChange={e=>setSource(e.target.value)}>
        {rigs.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
        <label>Motion <select value={range.clip} onChange={e=>setRange({...range,clip:+e.target.value})}>
          <option value={-1}>Studio pose and layers</option>
          {(clips[sourceId]||preview?.clips||[]).map((name,i)=><option key={i} value={i}>{name}</option>)}</select></label>
        <label>Destination <select value={external?'blend':'layer'} onChange={e=>setExternal(e.target.value==='blend')}>
          <option value="layer">{target?'New layer on '+target.name:'Select a rig in the scene'}</option>
          <option value="blend">New .blend copy</option></select></label>
        {external&&<>
          <label>Rig mapping <select value={preset} onChange={e=>setPreset(e.target.value)}>
            <option value="auto">Detect rig</option><option value="standard">One to one</option><option value="mpfb">MPFB default</option>
          </select></label>
          <label>Root translation <select value={rootMode} onChange={e=>setRootMode(e.target.value)}>
            <option value="absolute">From rig rest</option><option value="relative">From pose at destination start</option>
          </select></label>
          <small>Mapped channels replace motion within the new NLA strip. Linked assets stay external. Driven or constrained targets may require a baked local rig.</small>
        </>}
        {clipEnd>0&&<button onClick={()=>setRange({...range,start:0,end:clipEnd})}>Use clip range 0–{clipEnd}</button>}
        {number('Source start','start')}{number('Source end','end')}{number('Place at','at')}{number('Hip travel scale','rootScale')}
        <button onClick={()=>setRange({...range,at:frame})}>Place at playhead ({frame})</button>
        <button disabled={external?!arm:!target} onClick={()=>send(external?'mapBlender':'mapMotion')}>Check joint mapping</button>
        {preview&&<>
          <p>{preview.entries.length} matches · {preview.unmatched.length} skipped</p>
          <button onClick={()=>setMapping({})}>Reset overrides</button>
          <label>Source joint <select value={joint} onChange={e=>setJoint(e.target.value)}>
            {preview.sourceBones.map(b=><option key={b.id} value={b.id}>{b.name} → {preview.entries.find(m=>m.from===b.id)?.target||'Skipped'}</option>)}</select></label>
          <label>Destination joint <select value={!Object.hasOwn(mapping,joint)?'auto':mapping[joint]===null?'skip':preview.targetBones.findIndex(t=>t.id===mapping[joint])}
            onChange={e=>{
              const v=e.target.value,next={...mapping};
              if(v==='auto')delete next[joint];else next[joint]=v==='skip'?null:preview.targetBones[+v].id;
              setMapping(next);
            }}>
            <option value="auto">Automatic</option><option value="skip">Skip</option>
            {preview.targetBones.map((b,i)=><option key={b.id} value={i}>{b.name}</option>)}</select></label>
          <small>Last checked match — {matches.map(m=>m.target+(m.weight?' ('+Math.round(m.weight*100)+'%, '+m.confidence+')':'')).join(', ')||'Skipped'}. Check again after changes.</small>
          <button onClick={()=>send(external?'applyBlender':'transferMotion')}>{external?'Save animated Blender copy':'Bake to editable layer'}</button>
        </>}
      </>:<p>Add a rigged GLB or glTF to transfer motion.</p>}
    </fieldset>
    {job?.message&&<p role="status">{job.message}</p>}
    {job?.status==='running'&&<button onClick={()=>send('cancel')}>Cancel Blender job</button>}
    {notice&&<p role="status">{notice}</p>}
  </details>;
}
