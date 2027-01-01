import {useState,useEffect} from 'react';

async function request(args){
  const response=await window.localAIHub.workerJobs(args);
  if(!response.ok)throw Error(response.message||response.error?.message||response.error||'Could not access worker jobs.');
  return response.data;
}
export function WorkerSettings(){
  const [info,setInfo]=useState(),[notice,setNotice]=useState('');
  const load=policy=>request({action:'settings',policy}).then(result=>{
    setInfo(result);
    setNotice(policy?'Saved for upcoming jobs.':'');
  }).catch(e=>setNotice(e.message));
  useEffect(()=>{load();},[]);
  if(!info)return <p>{notice||'Checking local hardware…'}</p>;
  const {policy,devices,available}=info;
  const update=patch=>{setInfo({...info,policy:{...policy,...patch}});setNotice('Unsaved changes');};
  const field=(label,key,min,max,value=policy[key],change=n=>update({[key]:n}))=>
    <label className="flex flex-col gap-2 text-sm text-slate-300" key={key}>{label}
      <input type="number" required className="rounded-xl border border-white/10 bg-slate-950 p-2 text-white"
        min={min} max={max} value={value} onChange={e=>change(e.target.value===''?'':Number(e.target.value))}/>
    </label>;
  return <form className="space-y-4" onSubmit={e=>{e.preventDefault();load(policy);}}>
    <p className="text-sm text-slate-300">The Hub divides the CPU budget across concurrent workers. GPU renders run one at a time. Rest applies between jobs and external render chunks.</p>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {field('CPU threads · '+available+' available','threads',1,available)}
      {field('Concurrent heavy jobs','parallel',1,Math.min(32,policy.threads))}
      {field('SAM startup RAM reserve in MiB (0 warns only, assumes 5120 MiB load)','samRamReserve',0,1048576,policy.samRamReserve??0)}
      {field('Rest in seconds','cooldown',0,3600)}
      {devices.map(d=>field('GPU '+d.id+' · reserve MB of '+d.total,'gpu-'+d.id,0,d.total-1,
        policy.headroom[d.id]??d.reserve,n=>update({headroom:{...policy.headroom,[d.id]:n}})))}
    </div>
    {!devices.length&&<p className="text-sm text-amber-300">No NVIDIA memory readings available. GPU headroom checks require NVIDIA monitoring.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <button className="primary-button">Save worker limits</button>
      <button className="ghost-button" type="button" onClick={()=>update(info.defaults)}>Hardware defaults</button>
      <span role="status" className="text-sm">{notice}</span>
    </div>
  </form>;
}
export function WorkerJobs(){
  const [page,setPage]=useState(),[offset,setOffset]=useState(0),[error,setError]=useState('');
  const [detail,setDetail]=useState(),[version,setVersion]=useState(0);
  useEffect(()=>{
    let ended=false,timer;
    async function poll(){
      try{
        const result=await request({action:'list',offset,limit:10});
        if(!ended)setPage(result);
      }catch(e){if(!ended)setError(e.message);}
      if(!ended)timer=setTimeout(poll,2000);
    }
    poll();
    return ()=>{ended=true;clearTimeout(timer);};
  },[offset,version]);
  async function act(action,jobId){
    setError('');
    try{
      const row=await request({action,jobId});
      setDetail(action==='inspect'&&detail?.id!==jobId?row:null);
      setVersion(v=>v+1);
    }catch(e){setError(e.message);}
  }
  return <div className="space-y-3">
    {error&&<p role="alert" className="text-amber-300">{error}</p>}
    {page?.total===0&&<p>Captures, motion reports and renders will appear here.</p>}
    {page?.items.map(j=><article key={j.id} className="rounded-xl border border-white/10 bg-slate-950/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">{j.engine==='walkthrough'?'Blender to Godot':j.engine==='capture'?'SAM capture':j.engine==='motionQC'?'Motion QA':j.engine==='studioRender'?'Studio render':j.engine==='externalRender'?'Blender render':'Worker record'} · {j.status} {j.total? ' · '+j.completed+' / '+j.total:''}</h4>
        <div className="flex gap-2">
          {['queued','running'].includes(j.status)&&<button type="button" className="ghost-button" onClick={()=>act('cancel',j.id)}>Cancel</button>}
          {['interrupted','failed','canceled'].includes(j.status)&&<button type="button" className="primary-button" onClick={()=>act('resume',j.id)}>Resume</button>}
          <button type="button" className="ghost-button" onClick={()=>act('inspect',j.id)}>{detail?.id===j.id?'Close':'Inspect'}</button>
        </div>
      </div>
      <p className="break-all text-sm text-slate-300">{j.message}{j.etaSeconds>0?' · About '+j.etaSeconds+'s of tracking left':''}</p>
      <p className="break-all text-xs text-slate-400">{new Date(j.updated).toLocaleString()} · {j.id}</p>
      {j.artifact&&<p className="break-all text-sm text-teal-300">{j.artifact.filePath}</p>}
      {detail?.id===j.id&&<div className="mt-3 max-h-64 overflow-auto break-all text-xs">
        {detail.planId&&<p>Plan ID {detail.planId}</p>}
        <p>Request {detail.requestId} · Attempt {detail.attempt} · Threads {detail.threads||'pending'}</p>
        <p>{detail.identity?.input?.source||detail.identity?.input?.selection?.source||detail.identity?.input?.projectId}</p>
        <p>Fingerprint {detail.fingerprint}</p>
        {detail.events.map((e,i)=><p key={i}>{new Date(e.time).toLocaleTimeString()} · {e.message}</p>)}
      </div>}
    </article>)}
    <div className="flex gap-2">
      {offset>0&&<button className="ghost-button" type="button" onClick={()=>setOffset(offset-10)}>Previous</button>}
      {page?.next!=null&&<button className="ghost-button" type="button" onClick={()=>setOffset(page.next)}>Next</button>}
    </div>
  </div>;
}
