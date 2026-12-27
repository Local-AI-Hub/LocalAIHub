import React,{useEffect,useRef,useState} from 'react';

import {FaceDirector} from './FaceDirector';

export function CaptureSetup({invoke,setError}){
  const [data,setData]=useState({}),[variant,choose]=useState('full'),[pending,setPending]=useState(false);
  const running=data.job?.state==='running';
  async function setup(action,options={}){
    setPending(true);setError('');
    try{
      const result=await invoke('captureSetup',{options:{action,...options}});
      setData(old=>({...old,...result}));
    }catch(e){setError(e.message);}
    finally{setPending(false);}
  }
  useEffect(()=>{
    if(!running)return;
    const timer=setTimeout(async()=>{
      try{
        const {job}=await invoke('captureSetup',{options:{action:'status'}});
        setData(old=>({...old,job}));
        if(job.state!=='running')setup('discover');
      }catch(e){setError(e.message);}
    },1200);
    return ()=>clearTimeout(timer);
  },[data.job]);
  async function link(component){
    try{
      const result=await invoke('configureCapture',{component});
      if(result.configured)await setup('discover');
    }catch(e){setError(e.message);}
  }
  return <details onToggle={e=>{if(e.target.open&&!data.job&&!pending)setup('discover');}}>
    <summary>Local MediaPipe setup</summary>
    <fieldset disabled={pending||running}>
      <p role="status">{pending?'Checking capture setup…':data.job?.message}</p>
      {data.pythonReady!==undefined&&<>
        <p>Python {data.pythonReady?'ready':'unavailable'} · Body {data.bodyReady?'ready':data.bodyPresent?'unverified':'missing'} · Hands {data.handReady?'ready':data.handPresent?'unverified':'missing'} · Face {data.faceReady?'ready':data.facePresent?'unverified':'missing'}</p>
        <label>Environment<select value={data.environment} onChange={e=>setup('select',{environment:e.target.value})}>
          {!data.environments?.some(v=>v.id===data.environment)&&<option value={data.environment}>Choose verified environment</option>}
          {data.environments?.map(v=><option key={v.id} value={v.id}>{v.id} · {v.version}</option>)}
        </select></label>
        <label>Active pose model<select value={data.variant} onChange={e=>setup('select',{variant:e.target.value})}>
          {!data.variants?.includes(data.variant)&&<option value={data.variant}>No active model</option>}
          {data.variants?.map(v=><option key={v}>{v}</option>)}
        </select></label>
      </>}
      <button onClick={()=>setup('discover')}>Check local installations</button>
      <p>Install creates an isolated Python environment and downloads all three tracking models. Repair builds a fresh copy. Existing tools stay unchanged.</p>
      <label>Download<select value={variant} onChange={e=>choose(e.target.value)}>
        <option value="lite">Lite pose + face + hands</option><option value="full">Full pose + face + hands</option><option value="heavy">Heavy pose + face + hands</option>
      </select></label>
      <button onClick={()=>setup('install',{variant})}>Install MediaPipe</button>
      <button onClick={()=>setup('repair',{variant})}>Repair</button>
      <button disabled={!data.pythonReady} onClick={()=>setup('models',{variant})}>Download models only</button>
      <p>Or link trusted local files</p>
      {['python','body','face','hand'].map(k=><button key={k} onClick={()=>link(k)}>Link {k==='python'?'python.exe':k+' model'}</button>)}
    </fieldset>
  </details>;
}

export function FacialTools({reload,crop,smoothing,project,object,targets,range,frame,jump,playing,speed,invoke,setError,onDraft,mapping,setMapping,editing}){
  const [start,end]=range;
  const [presets,setPresets]=useState([]),[name,setName]=useState(''),[weights,setWeights]=useState({});
  const [strength,setStrength]=useState(1),[fade,setFade]=useState(0),[busy,wait]=useState(false);
  const [voice,setVoice]=useState(null),[offset,setOffset]=useState(0),[cues,setCues]=useState([]);
  const [interval,repeat]=useState(Math.round(project.fps*3.6)),[duration,setDuration]=useState(Math.max(2,Math.round(project.fps*.16)));
  const [x,setX]=useState(0),[y,setY]=useState(0),[targetId,track]=useState('');
  const audio=useRef(null);
  const [bias,setBias]=useState(0);
  const query=(action,args={})=>invoke('facial',{options:{action,objectId:object.id,frame:start,end,strength,asymmetry:bias,...args}});
  const refresh=()=>query('expressions').then(v=>setPresets(v.presets)).catch(e=>setError(e.message));
  useEffect(()=>{refresh();},[]);
  useEffect(()=>{setCues(editing?.cues||[]);},[start,end,editing?.id,editing?.cues]);
  useEffect(()=>{
    const a=audio.current;
    if(!a||!voice)return;
    if(!playing||frame<start||frame>end){a.pause();return;}
    const t=offset+(frame-start)/project.fps;
    if(t>=a.duration){a.pause();return;}
    a.playbackRate=speed;
    if(a.paused||Math.abs(a.currentTime-t)>.12)a.currentTime=t;
    if(a.paused)a.play().catch(e=>{if(e.name!=='AbortError')setError('Audio preview unavailable for this file.');});
  },[voice,playing,frame,start,end,offset,speed,project.fps]);
  async function draft(action,args){
    wait(true);setError('');
    try{
      const expressionMap=mapping.trim()?JSON.parse(mapping):{};
      const r=await query(action,{...args,expressionMap});
      if(r.cues)setCues(r.cues);
      if(r.plan)onDraft(r);
      if(action==='saveExpression'){setName('');await refresh();}
    }catch(e){setError(e instanceof SyntaxError?'Check the expression mapping JSON.':e.message);}
    finally{wait(false);}
  }
  const number=(label,v,set,min=0,step=1)=><label>{label}<input type="number" value={v} min={min} step={step} onChange={e=>set(+e.target.value)}/></label>;
  const slider=(label,v,set,min=0)=><label>{label} {v}<input type="range" min={min} max="1" step=".01" value={v} onChange={e=>set(+e.target.value)}/></label>;
  function update(i,patch){setCues(cues.map((v,j)=>i===j?{...v,...patch}:v));}
  return <details className="face-tools"><summary>Facial animation</summary>
    <fieldset disabled={busy}>
      <p>Draft frames {start}–{end}. Check and apply the plan below before drafting another layer.</p>
      {slider('Strength',strength,setStrength)}
      <textarea value={mapping} onChange={e=>setMapping(e.target.value)} placeholder='{"eyeBlinkLeft":"Blink.L"}' aria-label="Facial shape mapping"/>
      <FaceDirector {...{bias,setBias,project,object,mapping,setMapping,query,onDraft,setError,voice,offset,cues,setCues,range,reload,targetId,x,y,crop,smoothing}}/>
      <details><summary>Expressions</summary>
        <select aria-label="Expression preset" value="" onChange={e=>setWeights(presets.find(p=>p.id===e.target.value).weights)}>
          <option disabled value="">Load expression</option>{presets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button onClick={()=>setWeights({})}>Clear selection</button>
        <div className="face-scroll">{[...new Set([...Object.keys(weights),...targets])].map(n=><div key={n}>
          {slider(n,weights[n]??0,v=>setWeights({...weights,[n]:v}))}
          {Object.hasOwn(weights,n)&&<button onClick={()=>setWeights(Object.fromEntries(Object.entries(weights).filter(([k])=>k!==n)))}>Exclude</button>}
        </div>)}</div>
        {number('Fade frames',fade,setFade)}
        <button onClick={()=>draft('expression',{weights,fade})}>Draft expression</button>
        <input placeholder="Preset name" value={name} maxLength={100} onChange={e=>setName(e.target.value)}/>
        <button disabled={!name.trim()} onClick={()=>draft('saveExpression',{name,weights})}>Save expression</button>
      </details>
      <details><summary>Dialogue and lip sync</summary>
        <button onClick={async()=>{try{const r=await invoke('voiceFile');if(r.filePath){setVoice(r);setCues([]);}}catch(e){setError(e.message);}}}>Choose dialogue</button>
        {voice&&<><p>{voice.filePath.split(/[\\/]/).at(-1)}</p><audio ref={audio} src={voice.url} preload="auto"/></>}
        {number('Audio in (seconds)',offset,setOffset,0,.01)}
        <button disabled={!voice} onClick={()=>draft('speech',{filePath:voice.filePath,inSeconds:offset})}>Estimate mouth shapes</button>
        {editing?.cues&&<p>Editing {editing.name}. Draft from cues to replace this layer.</p>}
        <p>Audio plays with the Studio timeline during review. Add dialogue separately for final video.</p>
        <div className="face-scroll">{cues.map((c,i)=><div key={i} className="face-cue">
          <button onClick={()=>jump(c.frame)}>Go</button>
          <input type="number" aria-label="Cue frame" value={c.frame} onChange={e=>update(i,{frame:+e.target.value})}/>
          <select value={c.shape} aria-label="Mouth shape" onChange={e=>update(i,{shape:e.target.value})}>{['rest','AA','EE','OH','OO','FV','SS','MBP','TH','L','TD','KG','CH','R'].map(v=><option key={v}>{v}</option>)}</select>
          <input type="number" aria-label="Cue level" min="0" max="1" step=".05" value={c.level} onChange={e=>update(i,{level:+e.target.value})}/>
          <button aria-label="Remove cue" onClick={()=>setCues(cues.filter((_,j)=>j!==i))}>×</button>
        </div>)}</div>
        <button disabled={frame<start||frame>end||cues.some(c=>c.frame===frame)} onClick={()=>setCues([...cues,{frame,shape:'AA',level:.6}].sort((a,b)=>a.frame-b.frame))}>Add cue at {frame}</button>
        <button disabled={!cues.length} onClick={()=>draft('speech',{cues})}>Draft from cues</button>
      </details>
      <details><summary>Blinks and gaze</summary>
        {number('Blink duration',duration,setDuration,2)}
        {number('Repeat every (frames)',interval,repeat,3)}
        <button onClick={()=>draft('blink',{duration,interval})}>Draft blinks</button>
        <select aria-label="Gaze target" value={targetId} onChange={e=>track(e.target.value)}>
          <option value="">Fixed gaze</option>{project.objects.filter(o=>o.id!==object.id).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        {slider('Horizontal',x,setX,-1)}{slider('Vertical',y,setY,-1)}
        <button onClick={()=>draft('gaze',{x,y,targetId:targetId||undefined})}>Draft gaze</button>
      </details>
    </fieldset>
  </details>;
}
