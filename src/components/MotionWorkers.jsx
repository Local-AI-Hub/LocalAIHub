import React,{useEffect,useState} from 'react';

export function SamSetup({invoke,setError}){
  const [authorized,allow]=useState(false),[message,set]=useState(''),[busy,wait]=useState(false);
  async function setup(operation){
    wait(true);
    try{
      const r=await invoke('samSetup',{operation,authorized});
      if(!r.canceled)set(r.verified?'Pinned code, package versions and model files verified. CUDA inference has not been tested.':r.linked?'Local installation linked.':'No runtime linked.');
    }catch(e){setError(e.message);}finally{wait(false);}
  }
  return <details><summary>SAM 3D Body setup · optional CUDA</summary>
    <p>Use an authorized local Python 3.12 installation with the pinned SAM, MHR, detector and DINOv3 files. Choose the folder containing env, models and third_party. Install creates a small isolated Python launcher. Both options keep the authorized packages and weights in place. Repair restores the launcher or relinks a restored installation.</p>
    <p>Request individual access at huggingface.co/facebook/sam-3d-body-dinov3. No models or credentials are downloaded. For a fresh environment see docs/motion-workers.md and scripts/prepare-sam-runtime.js in the matching source release.</p>
    <label><input type="checkbox" checked={authorized} onChange={e=>allow(e.target.checked)}/>I have individual access, accept the applicable model licenses and trust this local Python installation.</label>
    <fieldset disabled={busy}>
      <button disabled={!authorized} onClick={()=>setup('install')}>Install isolated launcher</button>
      <button disabled={!authorized} onClick={()=>setup('link')}>Link installation</button>
      <button onClick={()=>setup('check')}>Check files</button>
      <button disabled={!authorized} onClick={()=>setup('repair')}>Repair link</button>
      <button onClick={()=>setup('disconnect')}>Disconnect</button>
    </fieldset>
    <p role="status">{busy?'Checking installation…':message}</p>
  </details>;
}
export function MotionJob({id,load,setError}){
  const [job,set]=useState(),[copy,saved]=useState();
  async function apply(){
    try{
      const r=await window.localAIHub.editorProjects.blender({action:job.engine+'Bake',phase:'apply',jobId:id});
      if(!r.ok)throw Error(r.message);
      saved({id,file:r.data.filePath});
    }catch(e){setError(e.message);}
  }
  useEffect(()=>{
    if(!id)return;
    let stopped=false,timer;
    async function poll(){
      try{
        const r=await window.localAIHub.workerJobs({action:'status',jobId:id});
        if(stopped)return;
        if(!r.ok)throw Error(r.message);
        set(r.data);
        if(['queued','running','canceling','publishing'].includes(r.data.status))timer=setTimeout(poll,1000);
      }catch(e){setError(e.message);}
    }
    poll();return ()=>{stopped=true;clearTimeout(timer);};
  },[id]);
  if(!job||id!==job.id)return null;
  const report=job.artifact?.summary;
  return <div className="space-y-2 break-all">
    <p role="status">{job.status} · {job.message} {job.etaSeconds>0?'· about '+job.etaSeconds+'s of tracking left':''}</p>
    <small>{id} · Manage in Settings → Jobs</small>
    {job.status==='completed'&&job.planId&&load&&<button onClick={()=>load(job.planId)}>Open editable draft</button>}
    {report?.engine&&<><p>{report.target} / {report.status} / {report.reused} frames reused</p>
      <p>Peak length error {(100*report.lengthError).toFixed(1)}% at frame {report.lengthErrorFrame}. Maximum motion {(report.maxMotionM*1000).toFixed(1)} mm.</p>
      <p>{report.collisionTested?report.clearanceFailures+' residual clearance violations, worst '+(1000*report.maxClearanceErrorM).toFixed(2)+' mm at frame '+report.maxClearanceErrorMFrame:'No collision measurements.'}</p>
      <p>Keep the entire folder together. {job.filePath}</p>
      <button type="button" onClick={apply}>Create editable copy</button>
      {copy?.id===id&&<p>{copy.file}</p>}</>}
    {report?.actor&&<><p>{report.actor} · {report.status} · {report.issueCount} measurements over limit</p>
      {report.issues.map((r,i)=><p key={i}>{r.actor} · Frame {r.frame} · {r.role} {r.metric} · {r.value.toFixed(3)} {r.unit} (limit {r.limit.toFixed(3)}, {r.confidence})</p>)}
      {report.unavailable.length>0&&<p>Unavailable · {report.unavailable.join(', ')}</p>}
      <p>{job.filePath}</p></>}
  </div>;
}
export function BlenderQA({selectionId,scene,actor,setError}){
  const [options,setOptions]=useState('{"plane":{"normal":[0,0,1],"point":[0,0,0]}}');
  const [start,setStart]=useState(scene.start),[end,setEnd]=useState(Math.min(scene.end,scene.start+23)),[id,setId]=useState();
  async function submit(){
    try{
      const result=await window.localAIHub.editorProjects.blender({action:'motionQA',selectionId,scene:scene.name,armature:actor,start,end,qa:JSON.parse(options)});
      if(!result.ok)throw Error(result.message);
      setId(result.data.id);
    }catch(e){setError(e instanceof SyntaxError?'Check the QA options JSON.':e.message);}
  }
  return <details><summary>Evaluate motion · {actor}</summary>
    <label>First frame<input type="number" className="store-input" value={start} onChange={e=>setStart(+e.target.value)}/></label>
    <label>Last frame<input type="number" className="store-input" value={end} onChange={e=>setEnd(+e.target.value)}/></label>
    <p>Check support in meters. Replace plane with surface for a named object's XY plane. Optional map assigns bone names to roles. Use plants.left or plants.right for intentional contact ranges. Add actors, heading, colliders, contacts, stationary props, references or intentional exceptions. See docs/motion-workers.md for examples.</p>
    <textarea rows={4} className="store-input w-full" value={options} onChange={e=>setOptions(e.target.value)}/>
    <button type="button" className="ghost-button" onClick={submit}>Run motion QA</button>
    <MotionJob {...{id,setError}}/>
  </details>;
}
