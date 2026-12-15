import React,{useEffect,useRef,useState} from 'react';

const base=file=>file.split(/[\\/]/).pop();
function Angle({url,time,angle,selected,onSelect}){
  const video=useRef();
  function sync(){
    const v=video.current;
    if(v?.readyState>=1&&Number.isFinite(time))v.currentTime=Math.max(0,time);
  }
  useEffect(sync,[time,url]);
  return <button className="min-w-0" aria-pressed={selected} onClick={onSelect}>
    <video ref={video} className="w-full bg-black aspect-video" src={url} muted playsInline onLoadedMetadata={sync}/>
    {selected?'On air ':'Cut to '}{angle}
  </button>;
}
export default function Interview({projectId,media,request,apply,fps,frame,active,visible,seek,end,proxies,setProxies,meta,info}){
  const [projects,setProjects]=useState([]),[child,setChild]=useState('');
  const videos=media.filter(a=>a.kind==='video'&&!a.missing),audio=media.filter(a=>a.kind==='audio'&&!a.missing);
  const [choice,setChoice]=useState({}),[method,setMethod]=useState('waveform'),[labels,setLabels]=useState({});
  const [result,setResult]=useState(null),[offsets,setOffsets]=useState(['','']),[approved,approve]=useState(false);
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[source,setSource]=useState('');
  const c=active?.clip,m=c?.multicam;
  const cameraA=choice.cameraA||videos[0]?.id,cameraB=choice.cameraB||videos[1]?.id,recorder=choice.recorder||audio[0]?.id;
  const ids={cameraA,cameraB,recorder};
  const signature=JSON.stringify([fps,...Object.values(ids).map(id=>media.find(a=>a.id===id)?.filePath),method,labels]);
  const selected=videos.find(a=>a.id===source)||videos[0];
  const ready=result?.signature===signature;
  const uncertain=ready&&(!result.a.reliable||!result.b.reliable);
  const [a,b]=offsets.map(Number);
  const frames=ready?Math.min(result.lengths[0]+a,result.lengths[1]+b,result.lengths[2])-Math.max(0,a,b):0;
  useEffect(()=>{if(visible&&m)info(m.other.filePath).catch(e=>setError(e.message));},[visible,m?.other.filePath]);
  async function run(message,fn){
    setError('');setBusy(message);
    try{await fn();}catch(e){setError(e.message);}finally{setBusy('');}
  }
  function sync(){
    setResult(null);approve(false);
    run('Checking source timing…',async()=>{
      const data=await request({action:'align',method,...ids,...(method==='timecode'?Object.fromEntries(Object.entries(labels).filter(([,v])=>v)):{})});
      setOffsets([data.a.offset??'',data.b.offset??'']);setResult({...data,signature});
    });
  }
  function proxy(action){
    run('Updating preview media…',async()=>{
      const {url}=await request({action,assetId:selected.id});
      setProxies(old=>({...old,[selected.filePath]:url}));
    });
  }
  return <div hidden={!visible}>
    {visible&&m&&<fieldset disabled={!!busy}><legend>Interview angles · frame {frame}</legend>
      <div className="grid grid-cols-2 gap-2">{['A','B'].map(angle=>{
        const current=m.angle===angle,file=current?c.filePath:m.other.filePath;
        return <Angle key={angle} angle={angle} selected={current} url={proxies[file]||meta[file]?.url}
          time={(c.inFrame+active.local+(current?0:m.delta))/fps}
          onSelect={()=>!current&&run('Cutting…',()=>apply({kind:'switchAngle',angle,frame}))}/>;
      })}</div><p>Cut from the playhead to the next edit. Recorder audio stays continuous.</p></fieldset>}
    <details><summary>Two-camera interview</summary>
      <fieldset disabled={!!busy}>
        <p>Import both cameras and the separate audio recording into the media bin. Set the sequence frame rate first.</p>
        {Object.entries({cameraA:'Camera A',cameraB:'Camera B',recorder:'Recorder'}).map(([key,name])=>
          <label key={key}>{name}<select className="max-w-full" value={ids[key]||''} onChange={e=>{setResult(null);setChoice({...choice,[key]:e.target.value});}}>
            {(key==='recorder'?audio:videos).map(a=><option key={a.id} value={a.id} title={a.filePath}>{base(a.filePath)}</option>)}
          </select></label>)}
        <label>Sync by <select value={method} onChange={e=>{setResult(null);setMethod(e.target.value);}}>
          <option value="waveform">Waveform · first 5 min</option><option value="timecode">Start timecode</option><option value="manual">Manual offsets</option>
        </select></label>
        {method==='timecode'&&['A','B','Recorder'].map(key=><label key={key}>{key} start
          <input placeholder="Embedded or HH:MM:SS:FF" value={labels['code'+key]||''} onChange={e=>{setResult(null);setLabels({...labels,['code'+key]:e.target.value});}}/></label>)}
        <button disabled={!cameraA||!cameraB||cameraA===cameraB||!recorder} onClick={sync}>Check alignment</button>
        {ready&&<>
          <p>Start offsets in frames. Positive means the camera started after the recorder.</p>
          {[result.a,result.b].map((r,i)=><label key={i}>Camera {i?'B':'A'} {r.confidence!=null?' · '+r.confidence+'% confidence':''}
            <input type="number" step="1" value={offsets[i]} onChange={e=>{approve(false);setOffsets(offsets.map((n,j)=>j===i?e.target.value:n));}}/></label>)}
          {uncertain&&<label><input type="checkbox" checked={approved} onChange={e=>approve(e.target.checked)}/> I checked the offsets manually. Missing or ambiguous matches require review.</label>}
          <p>{offsets.includes('')?'Enter both offsets.':frames>0?frames+' shared frames · '+(frames/fps).toFixed(2)+' s':'No common recording time.'}</p>
          <button disabled={offsets.includes('')||!Number.isInteger(a)||!Number.isInteger(b)||frames<=0||(uncertain&&!approved)}
            onClick={()=>run('Appending interview…',async()=>{
              if(await apply({kind:'appendInterview',...ids,offsetA:a,offsetB:b})){setResult(null);seek(end);}
            })}>Append shared section</button>
        </>}
      </fieldset>
    </details>
    {selected&&<details><summary>Source proxies</summary><fieldset disabled={!!busy}>
      <select aria-label="Proxy source" className="max-w-full" value={selected.id} onChange={e=>setSource(e.target.value)}>
        {videos.map(a=><option key={a.id} value={a.id}>{base(a.filePath)}{proxies[a.filePath]?' · proxy':''}</option>)}
      </select>
      <p>Proxies speed up scrubbing, angle previews and thumbnails. Playback renders and exports use original media.</p>
      <button onClick={()=>proxy('buildProxy')}>Create or use proxy</button>
      <button onClick={()=>proxy('removeProxy')}>Remove proxy</button>
      <button onClick={()=>setProxies({})}>View all originals</button>
    </fieldset></details>}
    <details onToggle={e=>{if(e.currentTarget.open)run('Reading projects…',async()=>{
      const list=(await request({action:'projects'})).filter(p=>p.type==='sceneEditor'&&!p.draft&&p.id!==projectId);
      setProjects(list);setChild(old=>list.some(p=>p.id===old)?old:list[0]?.id||'');
    });}}>
      <summary>Compound sequences</summary>
      <fieldset disabled={!!busy||!child}>
        <p>Append a full SDR project as one ProRes clip with mixed audio. Refresh updates all placements of this child, preserving trims. Previous revisions use disk space for undo.</p>
        <select aria-label="Child sequence" className="max-w-full" value={child} onChange={e=>setChild(e.target.value)}>
          {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {projects.length===0&&<p>Save another video timeline to use it here.</p>}
        <button onClick={()=>run('Rendering compound…',async()=>{if(await request({action:'appendCompound',childId:child}))seek(end);})}>Append compound</button>
        <button onClick={()=>run('Refreshing placements…',()=>request({action:'refreshCompound',childId:child}))}>Refresh placements</button>
      </fieldset>
    </details>
    {busy&&<p role="status">{busy}</p>}{error&&<p role="alert">{error}</p>}
  </div>;
}
