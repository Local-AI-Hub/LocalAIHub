import React,{useEffect,useRef,useState} from 'react';
import {SamSetup,MotionJob} from './MotionWorkers';
import {BodyDirector} from './BodyDirector';
import {SecondaryTools} from './SecondaryTools';
import {HandTools} from './HandTools';
import {CaptureSetup,FacialTools} from './FacialTools';
import timing from '../../electron/shared/performance.cjs';
import character from '../../electron/shared/character.cjs';

async function call(p,action,args={}){
  const res=await window.localAIHub.editorProjects.performance({action,projectId:p.id,revision:p.revision,...args});
  if(!res?.ok)throw Error(res?.message||'Could not open the performance.');
  return res.data;
}
const image=data=>'data:image/jpeg;base64,'+data.preview.data;
export function ReferenceView({project,frame,playing,speed}){
  const r=project.reference;
  const ref=useRef(null),[source,setSource]=useState(''),[fallback,setFallback]=useState(false);
  const [still,setStill]=useState(''),[error,setError]=useState('');
  const valid=frame>=r.start&&frame<=timing.last(r,project.fps);
  const time=timing.seconds(r,frame,project.fps);
  useEffect(()=>{
    let live=true;
    setError('');setSource('');setFallback(false);
    call(project,'source').then(data=>{if(live)setSource(data.url);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[project.id,r.filePath,r.version]);
  useEffect(()=>{
    const v=ref.current;
    if(!v||!source||fallback)return;
    const sync=()=>{
      if(!valid){v.pause();return;}
      if(!playing||v.paused||Math.abs(v.currentTime-time)>.09)v.currentTime=time;
      v.playbackRate=speed;
      if(playing&&v.paused)v.play().catch(e=>{if(e.name!=='AbortError')setFallback(true);});
      if(!playing)v.pause();
    };
    if(v.readyState)sync();
    else v.addEventListener('loadedmetadata',sync,{once:true});
    return ()=>v.removeEventListener('loadedmetadata',sync);
  },[frame,source,playing,valid,time,speed,fallback]);
  useEffect(()=>{
    if(!valid||!fallback||playing)return;
    let live=true;
    const timer=setTimeout(()=>call(project,'frame',{frame}).then(data=>{if(live)setStill(image(data));}).catch(e=>{if(live)setError(e.message);}),110);
    return ()=>{live=false;clearTimeout(timer);};
  },[fallback,valid,frame,playing,project.revision]);
  return <div className="performance-video">
    <small>Reference · {valid?time.toFixed(3)+' s':'Outside take'}</small>
    {error?<p role="alert">{error}</p>:fallback?
      valid&&(playing?<p>Pause to decode this video format.</p>:still&&<img alt="Reference frame" src={still}/>):
      source&&<video muted playsInline ref={ref} src={source} onError={()=>setFallback(true)}
        style={{visibility:valid?'visible':'hidden',transform:r.mirror?'scaleX(-1)':'none'}}/>}
    <div>{r.notes.filter(n=>frame>=n.frame&&frame<=n.end).map(n=><p key={n.id}>{n.kind} · {n.text}</p>)}</div>
  </div>;
}

export function PerformancePanel({playing,speed,project,object,frame,jump,play,setEnd,range,setRange,run,edit,setError,Field}){
  const r=project.reference;
  const rig=object?.rig,dirs=rig?.directions||[];
  const [pending,setPending]=useState(false),[note,setNote]=useState(''),[kind,setKind]=useState('beat');
  const [result,setResult]=useState(null),[step,setStep]=useState(Math.max(1,Math.round(project.fps/4)));
  const [draft,setDraft]=useState(''),[replace,setReplace]=useState(''),[report,setReport]=useState(null);
  const dialog=useRef(null);
  const [strength,setStrength]=useState(.35);
  const [smoothing,smooth]=useState(.35),[mapping,setMapping]=useState(''),[crop,setCrop]=useState('');
  const [captureJob,setCaptureJob]=useState(''),[planId,setPlanId]=useState('');
  const [summary,summarize]=useState(''),[targets,setTargets]=useState([]);
  useEffect(()=>{
    let live=true;
    summarize('');setTargets([]);setMapping(rig?.faceControls?JSON.stringify(rig.faceControls,null,2):'');
    if(object?.source&&object.clip===-1)window.localAIHub.editorProjects.studioAction({action:'rig',projectId:project.id,objectId:object.id,frame:0})
      .then(res=>{if(live)setTargets(res?.data?.expressions||[]);}).catch(()=>{});
    return ()=>{live=false;};
  },[project.id,object?.id,object?.source,object?.clip,JSON.stringify(rig?.faceControls)]);
  function capture(mode){
    try{
      perform('capture',{mode,objectId:object.id,frame:range[0],end:range[1],smoothing,
        crop:crop.trim()?JSON.parse(crop):undefined,expressionMap:mode==='face'&&mapping.trim()?JSON.parse(mapping):{}});
    }catch{setError('Check the crop and expression mapping JSON.');}
  }

  const selected=['asset','skeleton'].includes(object?.type)&&object.clip===-1;
  useEffect(()=>{setDraft('');setReplace('');setReport(null);},[object?.id]);
  async function perform(action,args={}){
    if(pending)return;
    play(false);setPending(true);setError('');
    try{
      if(action==='compare'){
        const job=await window.localAIHub.editorProjects.studioAction({action:'status'});
        args.jobId=job?.data?.id;
      }
      const data=await call(project,action,args);
      if(data.canceled)return;
      if(data.engine==='capture'){setCaptureJob(data.id);setPlanId(data.planId);return;}
      if(data.configured){summarize('Linked '+data.configured+' locally.');return;}
      if(data.plan){
        setDraft(JSON.stringify(data.prop?{...data.plan,prop:data.prop}:data.plan,null,2));
        if(args.body?.motion!=='refine')setReplace('');
        setReport(null);
        if(data.diagnostics){
          const d=data.diagnostics;
          summarize([...(d.calibration?[d.calibration.inliers+'/'+d.calibration.total+' matches',d.calibration.medianPx.toFixed(2)+' px median, '+d.calibration.p90Px.toFixed(2)+' px P90',d.calibration.parallaxDegrees.toFixed(1)+' degrees parallax']:[]),
            ...(d.clap?['Aligned seconds '+d.sourceSeconds.map(x=>x.toFixed(3)).join(' / ')]:[]),
            ...(d.hingeDegrees?['Hinge '+d.hingeDegrees.toFixed(1)+' degrees']:[]),...(d.gait?[d.gait.steps+' steps at '+Math.round(d.gait.stepsPerMinute)+' per minute',Math.round(d.gait.stride*100)+' cm per step']:[]),
            ...(d.adjustments?Object.entries(d.adjustments).filter(([,v])=>v).map(([k,v])=>k+' adjustments '+v):[]),d.plants+' plants',d.filled+' landmarks filled',d.missing.length+' missing frames',d.partial.length+' partial frames',
            'Peak '+d.peakDegrees.toFixed(1)+'° at '+(d.peakFrame??range[0]),'Max miss '+Math.round(d.maxError*1000)+' mm',
            ...d.warnings,...d.issues.slice(0,4).map(x=>x.limb+' at '+x.frame)].join(' · '));
          return;
        }
        if(action==='polish'){summarize('');return;}
        summarize(data.plan.keys.length+' tracked frames, '+data.missing.length+' missing, '+data.partial.length+' partial. Review gaps before applying. '+[...data.missing,...data.partial].slice(0,12).join(', '));
        return;
      }
      if(data.preview){
        setResult(data);
        dialog.current.showModal();return;
      }
      if(data.report)setReport(data.report);
      if(action==='check')return;
      if(action==='link'){
        const end=timing.last(data.reference,project.fps);
        setEnd(Math.max(1,end));jump(data.reference.start);setRange([data.reference.start,Math.min(data.reference.start+Math.round(project.fps*2),end)]);
      }
      if(action==='note')setNote('');
      if(action==='place'){setDraft('');setReplace('');summarize('Applied the motion and prop layer together.');}
      if(action==='direct')setReplace(data.directionId);
      await run('open');
    }catch(e){setError(e.message);}
    finally{setPending(false);}
  }
  function plan(action){
    let parsed;
    try{parsed=JSON.parse(draft);}catch{setError('Supply a valid JSON motion plan.');return;}
    if(action==='direct'&&parsed.prop){perform('place',{objectId:object.id,plan:parsed,prop:parsed.prop});return;}
    perform(action,{objectId:object.id,plan:parsed,...(replace?{directionId:replace}:{})});
  }
  function example(){
    const [start,end]=range;
    const keys=[...new Set([start,end])].map(f=>{
      const p=character.poseAt(rig||{},f,object.curve);
      return {frame:f,offset:p.offset,rotations:p.rotations};
    });
    setReplace('');setDraft(JSON.stringify({name:'Motion edit',start,end,curve:'smooth',keys},null,2));
  }
  return <fieldset className="performance-panel" disabled={pending}>
    <h3>Performance</h3>
    <SamSetup invoke={(a,b)=>call(project,a,b)} setError={setError}/>
    <CaptureSetup invoke={(a,b)=>call(project,a,b)} setError={setError}/>
    <button onClick={()=>perform('link')}>{r?'Replace take':'Link video'}</button>
    {r&&<>
      <p title={r.filePath}>{r.filePath.split(/[\\/]/).at(-1)} · {r.duration.toFixed(2)} s</p>
      <div className="studio-keys">
        <button onClick={()=>perform('link',{keep:true})}>Relink</button>
        <button onClick={()=>perform('unlink')}>Unlink</button>
      </div>
      <details><summary>Sync & framing</summary>
        <label>Scene start<Field type="number" min={0} value={r.start} save={start=>perform('sync',{start})}/></label>
        <label>Video in (seconds)<Field type="number" min={0} step="any" value={r.inSeconds} save={inSeconds=>perform('sync',{inSeconds})}/></label>
        <label><input type="checkbox" checked={r.mirror} onChange={e=>perform('sync',{mirror:e.target.checked})}/> Mirror reference</label>
        <button onClick={()=>{jump(r.start);setEnd(Math.max(1,timing.last(r,project.fps)));}}>Fit playback to take</button>
      </details>
      <label>Sheet step (frames)<input type="number" min={1} value={step} onChange={e=>setStep(Math.max(1,Math.floor(+e.target.value)))}/></label>
      <div className="studio-keys">
        <button onClick={()=>perform('frame',{frame})}>Still</button>
        <button onClick={()=>perform('sheet',{frame,step})}>Sheet</button>
        <button onClick={()=>perform('compare',{frame})}>Compare render</button>
      </div>
      <p>Reference media stays local and is excluded from portable folders.</p>
    </>}
    <div className="studio-keys">
      <button onClick={()=>setRange([frame,Math.max(frame,range[1])])}>In {range[0]}</button>
      <button onClick={()=>setRange([Math.min(frame,range[0]),frame])}>Out {range[1]}</button>
    </div>
    {r&&<details open><summary>Annotations · {r.notes.length}</summary>
      <select value={kind} onChange={e=>setKind(e.target.value)} aria-label="Note kind">{['beat','pose','contact','fix'].map(k=><option key={k}>{k}</option>)}</select>
      <textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={500} placeholder="Movement or correction"/>
      <button disabled={!note.trim()} onClick={()=>perform('note',{frame,kind,text:note})}>Mark frame</button>
      <button disabled={!note.trim()} onClick={()=>perform('note',{frame:range[0],end:range[1],kind,text:note})}>Mark range</button>
      {r.notes.map(n=><div key={n.id}><button aria-pressed={frame>=n.frame&&frame<=n.end} onClick={()=>{jump(n.frame);setRange([n.frame,n.end]);}}>{n.frame}–{n.end} · {n.kind} · {n.text}</button>
        <button onClick={()=>perform('note',{noteId:n.id,remove:true})}>Remove</button></div>)}
    </details>}
    {selected?<details open><summary>Directed motion · {dirs.length}</summary>
      <BodyDirector key={'body-'+object.id} {...{project,object,range,draft,perform,setError,crop,smoothing,pending}}/>
      <SecondaryTools key={JSON.stringify([project.id,object.id,object.source,object.rig?.skin])}
        {...{project,object,range,setError}} invoke={(a,b)=>call(project,a,b)} onDraft={data=>{
          play(false);setDraft(JSON.stringify(data.plan,null,2));setReport(null);setReplace('');
          summarize('Peak swing '+data.maxSwing.toFixed(1)+'°. Endpoint collisions across frames '+data.hits+'. Unresolved '+data.unresolved+'.');
        }}/>
      <HandTools key={'hands-'+object.id} {...{project,object,range,crop,smoothing,setError}} reference={r}
        invoke={(a,b)=>call(project,a,b)} onDraft={data=>{
          play(false);setDraft(JSON.stringify(data.plan,null,2));setReport(null);setReplace('');
          summarize(data.missing.length?'Missing hand samples at frames '+data.missing.slice(0,20).join(', '):'');
        }}/>
      <FacialTools reload={()=>run('open')} {...{crop,smoothing}} key={'face-'+object.id} editing={dirs.find(d=>d.id===replace)} {...{project,object,targets,range,frame,jump,playing,speed,setError,mapping,setMapping}}
        invoke={(a,b)=>call(project,a,b)} onDraft={data=>{
          play(false);setDraft(JSON.stringify(data.plan,null,2));setReport(null);
          if(!data.cues||!dirs.find(d=>d.id===replace)?.cues)setReplace('');
          summarize(data.unmapped.length?'Review these channels · '+data.unmapped.join(', '):'');
        }}/>
      <MotionJob id={captureJob} setError={setError} load={planId=>perform('draft',{planId,objectId:object.id})}/>
      <details><summary>Recover a SAM draft</summary>
        <input aria-label="Plan ID" placeholder="Plan ID from Jobs" value={planId} onChange={e=>setPlanId(e.target.value)}/>
        <button disabled={!planId} onClick={()=>perform('draft',{planId,objectId:object.id})}>Load draft</button>
      </details>
      <details><summary>Body and face capture</summary>
        <p>Capture separate drafts over In to Out. Check and apply each before starting another. Missing samples interpolate between keys.</p>

        <label>Smoothing {smoothing}<input type="range" min="0" max=".95" step=".05" value={smoothing} onChange={e=>smooth(Number(e.target.value))}/></label>
        <label>Crop after mirror<input value={crop} onChange={e=>setCrop(e.target.value)} placeholder="[0, 0, 1, 1]"/></label>
        <p>Expression targets · {targets.join(', ')||'No named morph targets'}</p>
        <textarea aria-label="Expression mapping" placeholder='{"jawOpen":"Jaw"}' value={mapping} onChange={e=>setMapping(e.target.value)}/>
        <button disabled={!r} onClick={()=>capture('body')}>Draft body</button>
        <button disabled={!r} onClick={()=>capture('face')}>Draft face</button>
        {pending&&<p role="status">Processing locally…</p>}
      </details>
      {summary&&<p>{summary}</p>}
      <button onClick={()=>perform('check',{objectId:object.id,frame:range[0],end:range[1]})}>Check range</button>
      {report&&<p>Frames {report.start}–{report.end} · peak {report.peakDegrees.toFixed(1)}° at {report.peakFrame} (joint {report.peakJoint??'none'}) · {report.warningCount} motion warnings · support offset {report.maxBalanceCorrection.toFixed(3)} m
        {report.warnings.slice(0,3).map((w,i)=><button key={i} onClick={()=>jump(w.frame)}> · {w.frame} {w.warning}</button>)}</p>}
      {dirs.map(d=>d.studioInteraction?<button key={d.id} onClick={()=>jump(d.start)}>{d.name} · Edit in Physics</button>:d.sharedWith?<button key={d.id} onClick={()=>{jump(d.start);setRange([d.start,d.end]);}}>
        {d.name} · {d.start}–{d.end} · Edit in Shared contacts</button>:<div className="studio-keys" key={d.id}>
        <button onClick={()=>{jump(d.start);setRange([d.start,d.end]);setReplace(d.id);setDraft(JSON.stringify(d,null,2));}}>{d.name} · {d.start}–{d.end}</button>
        <button onClick={()=>edit(object.id,{rig:{...rig,directions:dirs.map(v=>v===d?{...v,enabled:!v.enabled}:v)}})}>{d.enabled?'Mute':'Enable'}</button>
        <button onClick={()=>{edit(object.id,{rig:{...rig,directions:dirs.filter(v=>v!==d)}});if(replace===d.id){setReplace('');setDraft('');}}}>Remove</button>
      </div>)}
      <label>Polish strength {strength}<input type="range" min="0" max="1" step=".05" value={strength} onChange={e=>setStrength(Number(e.target.value))}/></label>
      <button onClick={()=>perform('polish',{objectId:object.id,frame:range[0],end:range[1],smoothing:strength})}>Draft smoother motion</button>
      <button onClick={example}>New range plan</button>
      <textarea rows={5} value={draft} spellCheck={false} placeholder="Motion plan JSON from an assistant" onChange={e=>{setDraft(e.target.value);setReport(null);}}/>
      <button disabled={!draft} onClick={()=>plan('check')}>Check plan</button>
      <button disabled={!draft} onClick={()=>plan('direct')}>{replace?'Replace edit':'Apply plan'}</button>
    </details>:<p>Select a skinned model in pose mode for directed motion.</p>}
    <dialog ref={dialog} className="performance-sheet">
      {result&&<>
        <div className="studio-tools"><strong>{result.render?'Reference / render':'Reference samples'}</strong><button onClick={()=>dialog.current.close()}>Close</button></div>
        <img src={image(result)} alt="Reference frame review"/>
        <div className="studio-keys">{result.frames.map(k=><button key={k.frame} onClick={()=>{jump(k.frame);dialog.current.close();}}>{k.frame} · {k.seconds.toFixed(2)}s</button>)}</div>
      </>}
    </dialog>
  </fieldset>;
}
