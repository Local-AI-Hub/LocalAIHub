import {BakeForm} from './SoftBake';
import {BlenderQA} from './MotionWorkers';
import {useEffect,useRef,useState} from 'react';

const field='mt-1 w-full min-w-0 rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm text-slate-100';
const button='ghost-button w-full justify-center';
const active=status=>['queued','running','canceling','publishing'].includes(status);

function defaultShot(report,name){
  const scene=report.scenes.find(s=>s.name===name)||report.scenes[0];
  return {scene:scene.name,camera:scene.cameras.includes(scene.camera)?scene.camera:scene.cameras[0]||'',
    start:String(scene.start),end:String(scene.end)};
}

export default function BlenderRender(){
  const [job,setJob]=useState(null);
  const [shot,setShot]=useState({});
  const [format,setFormat]=useState('still');
  const [queue,setQueue]=useState(null);
  const [draft,setDraft]=useState(true);
  const [chooseFolder,setChooseFolder]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const seen=useRef();
  const serial=useRef(0);
  async function send(action,fields={}){
    const current=++serial.current;
    if(action!=='job'){setBusy(true);setError('');}
    try{
      const result=await window.localAIHub.editorProjects.blender({action,...fields});
      if(current!==serial.current)return;
      if(!result.ok)throw Error(result.message||'Could not reach Blender.');
      const next=result.data,report=next.selection;
      if(report&&seen.current!==report.id){
        seen.current=report.id;
        const s=['still','sequence'].includes(next.settings?.format)?next.settings:null;
        setShot(s?{scene:s.scene,camera:s.camera,start:String(s.start),end:String(s.end)}:defaultShot(report,report.active));
        if(s){
          setFormat(s.format);
          setDraft(s.draft);
          setChooseFolder(next.chooseFolder);
        }
      }
      if(next.status==='queued'&&active(job?.status)&&action==='render'){setJob(previous=>({...previous,message:'Added to queue '+next.id}));}
      else setJob(next);
    }catch(e){setError(e.message);}
    finally{if(action!=='job')setBusy(false);}
  }
  useEffect(()=>{
    if(busy)return;
    if(!job){send('job');return;}
    if(!active(job.status))return;
    const timer=setTimeout(()=>send('job'),500);
    return ()=>clearTimeout(timer);
  },[job,busy]);
  const report=job?.selection;
  const scene=report?.scenes.find(s=>s.name===shot.scene);
  const running=active(job?.status);
  const edit=key=>e=>setShot(old=>({...old,[key]:e.target.value}));
  const still=format==='still';
  const start=Number(shot.start),end=still?start:Number(shot.end);
  const valid=shot.start!==''&&(still||shot.end!=='')&&Number.isInteger(start)&&Number.isInteger(end)&&end>=start&&end-start<10000;
  return <section className="space-y-3 rounded-2xl border border-white/10 bg-slate-950/50 p-4 text-xs leading-5 text-slate-300">
    <h3 className="text-sm font-semibold text-white">Render a Blender scene</h3>
    <p>Choose a trusted .blend file. Hub opens a background copy with automatic scripts disabled. The original stays unchanged.</p>
    <button type="button" className={button} disabled={running||busy} onClick={()=>send('inspect')}>Choose .blend file</button>
    {job?.source&&<p className="break-all text-slate-400">{job.source}</p>}
    {scene&&<fieldset disabled={running&&(!queue||!job.settings?.queue)||busy} className="min-w-0 space-y-3">
      <label className="block">Scene
        <select className={field} value={shot.scene} onChange={e=>setShot(defaultShot(report,e.target.value))}>
          {report.scenes.map(s=><option key={s.name} value={s.name}>{s.name}</option>)}
        </select>
      </label>
      <p>{scene.width} × {scene.height} at {scene.percent}% · {Number(scene.fps.toFixed(3))} fps · {scene.engine}<br/>Scene frames {scene.start} through {scene.end}</p>
      {scene&&<details><summary>Cloth and hair simulation</summary><BakeForm key={report.id+scene.name} selectionId={report.id} scene={scene} setError={setError}/></details>}
      {scene?.armatures?.map(rig=><details key={rig.name}>
        <summary className="cursor-pointer">{rig.name} · {rig.count} bones</summary>
        <div className="max-h-52 overflow-auto">{rig.bones.map(b=><p key={b.name}>{b.name} · {b.parent||'Root'} · {b.deform?'Deform':'Control'}</p>)}</div>
        <BlenderQA key={report.id+scene.name+rig.name} selectionId={report.id} scene={scene} actor={rig.name} setError={setError}/>
        {rig.truncated&&<p>Showing the first 512 bones.</p>}
      </details>)}
      {report.missing.length>0&&<details className="break-all text-amber-200">
        <summary className="cursor-pointer">Missing file references ({report.missing.length})</summary>
        {report.missing.map(file=><p key={file}>{file}</p>)}
      </details>}
      {scene.cameras.length?<label className="block">Camera for all frames
        <select className={field} value={shot.camera} onChange={edit('camera')}>
          {scene.cameras.map(name=><option key={name} value={name}>{name}</option>)}
        </select>
      </label>:<p className="text-amber-200">This scene has no camera. Choose another scene or add a camera in Blender.</p>}
      <label className="block">Render preset
        <select className={field} value={draft?'draft':'scene'} onChange={e=>setDraft(e.target.value==='draft')}>
          <option value="draft">Draft · Workbench, up to 960 px</option>
          <option value="scene">Scene engine and resolution</option>
        </select>
      </label>
      <label className="block">Output
        <select className={field} value={format} onChange={e=>setFormat(e.target.value)}>
          <option value="still">PNG still</option><option value="sequence">PNG sequence</option><option value="mp4">MP4 review · silent</option>
        </select>
      </label>
      <div className="flex gap-2">
        <label className="min-w-0 flex-1">{still?'Frame':'First frame'}<input type="number" className={field} value={shot.start} onChange={edit('start')}/></label>
        {!still&&<label className="min-w-0 flex-1">Last frame<input type="number" className={field} value={shot.end} onChange={edit('end')}/></label>}
      </div>
      {!valid&&<p className="text-amber-200">Enter a range of 1 to 10,000 whole frames.</p>}
      <label className="block">Destination
        <select className={field} value={chooseFolder?'custom':'hub'} onChange={e=>setChooseFolder(e.target.value==='custom')}>
          <option value="hub">Pipelines → Outputs</option><option value="custom">Choose a folder on render…</option>
        </select>
      </label>
      <label><input type="checkbox" checked={!!queue} onChange={e=>setQueue(e.target.checked?{engine:'cycles',device:'cpu',size:720,samples:16,chunk:8,restSeconds:0,softMB:0,stopMB:0,fallback:false,resume:''}:null)}/> Resumable queue (overrides draft)</label>
      {queue&&<div className="grid grid-cols-2 gap-2">{Object.entries(queue).map(([k,v])=><label key={k}>{k}
       {['engine','device'].includes(k)?<select className={field} value={v} onChange={e=>setQueue({...queue,[k]:e.target.value})}>{(k==='engine'?['cycles','eevee','workbench']:['cpu','cuda','optix','auto']).map(x=><option key={x}>{x}</option>)}</select>:
        <input className={field} type={k==='fallback'?'checkbox':k==='resume'?'text':'number'} checked={!!v} value={v} onChange={e=>setQueue({...queue,[k]:k==='fallback'?e.target.checked:k==='resume'?e.target.value:+e.target.value})}/>}</label>)}</div>}
      <p>Camera only. Skips sequencer edits and compositor file outputs. Draft also skips compositing.</p>
      <button type="button" className="primary-button w-full justify-center" disabled={!shot.camera||!valid||running&&!queue}
        onClick={()=>send('render',{...shot,start,end,format,draft,queue:queue?{...queue,resume:queue.resume||undefined}:undefined,chooseFolder,selectionId:report.id})}>{running?'Queue':'Render'}{valid?' '+(end-start+1)+(end===start?' frame':' frames'):''}</button>
    </fieldset>}
    {job?.waiting?.map(item=><button key={item.id} type="button" className={button} onClick={()=>send('cancel',{id:item.id})}>Cancel queued {item.total} frames · {item.id.slice(0,8)}</button>)}
    {job?.queueId&&<p className="break-all">Resume ID {job.queueId} · {job.review?.issues} flagged frames · peak {job.review?.peakMB||'unknown'} MB</p>}
    {job?.message&&<p role="status" className={job.status==='failed'?'text-amber-200':'text-cyan-100'}>{job.message}</p>}
    {running&&<progress className="w-full" max={job.total||1} value={job.total?job.completed:undefined}/>}
    {running&&<button type="button" className={button} disabled={job.status!=='running'||busy} onClick={()=>send('cancel',{id:job.id})}>Cancel job</button>}
    {job?.folder&&<button type="button" className={button} onClick={()=>send('reveal')}>Open render folder</button>}
    {error&&<p role="alert" className="text-amber-200">{error}</p>}
  </section>;
}
