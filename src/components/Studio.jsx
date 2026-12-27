import React,{useState,useRef,useEffect} from 'react';
import model from '../../electron/shared/studio.cjs';
import {Production,Surface} from './StudioProduction';
import CharacterPanel from './CharacterPanel';
import {PerformancePanel,ReferenceView} from './Performance';
import {StudioProps} from './StudioProps';
import character from '../../electron/shared/character.cjs';
import StudioPhysics from './StudioPhysics';
import StudioStage from './StudioStage';
import MotionTransfer from './MotionTransfer';
import AnimationDesk from './AnimationDesk';
import StudioView from './StudioView';
import './studio.css';

async function call(args){
  const r=await window.localAIHub.editorProjects.studio(args);
  if(!r?.ok)throw Error(r?.message||'Unable to access 3D projects.');
  return r.data;
}
function Field({value,save,...props}){
  return <input key={value} {...props} defaultValue={value} onKeyDown={e=>{
    if(e.key==='Escape')e.target.value=value;
    if(['Escape','Enter'].includes(e.key))e.target.blur();
  }} onBlur={e=>{
    const input=e.target;
    if(input.value.trim()&&input.checkValidity()&&input.value!==String(value))save(props.type==='number'?+input.value:input.value);
    input.value=value;
  }}/>;
}
export default function Studio({initialId,select,onBack,leaveRef,labels,onSelected}){
  const [desk,toggleDesk]=useState(false),[view,setView]=useState({path:false,onion:0,tool:'object'});
  const [notice,setNotice]=useState('');
  async function portable(mode){
    setNotice('');setError('');
    const r=await window.localAIHub.editorProjects.studioPortable({mode,projectId:project?.id,revision:project?.revision});
    if(!r.ok)return setError(r.message);
    if(r.data?.id)await run('open',{projectId:r.data.id},'');
    else if(r.data?.folderPath)setNotice('Collected in '+r.data.folderPath);
  }
  const [rows,setRows]=useState([]),[project,setProject]=useState(null);
  const [id,pick]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [mode,setMode]=useState('translate'),[preview,setPreview]=useState(false),[frame,setFrame]=useState(0);
  const [rigInfo,onRig]=useState(null),[bones,setBones]=useState(true);
  const [clips,onClips]=useState({}),[playing,play]=useState(false),[end,setEnd]=useState(120);
  const [performanceOpen,showPerformance]=useState(false),[speed,setSpeed]=useState(1);
  const [range,setRange]=useState([0,48]),[loop,setLoop]=useState(false);
  function jump(f){play(false);setFrame(f);setEnd(n=>Math.max(n,f));}
  const api=useRef(),lock=useRef(false);
  const selected=project?.objects.find(o=>o.id===id);
  const object=selected&&model.evaluate(selected,frame);
  const base=selected&&model.evaluate({...selected,layers:[]},frame);
  useEffect(()=>{
    if(!playing||!project)return;
    const start=performance.now(),[first,last]=loop&&performanceOpen?range:[0,end];
    const initial=frame>=first&&frame<=last?frame:first;
    let handle;
    function tick(now){
      setFrame(first+(initial-first+Math.floor((now-start)*project.fps*(performanceOpen?speed:1)/1000))%(last-first+1));
      handle=requestAnimationFrame(tick);
    }
    handle=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(handle);
  },[playing,end,project,speed,range,loop,performanceOpen]);
  useEffect(()=>{
    let live=true;
    lock.current=true;setBusy(true);
    call({action:'list'}).then(async list=>{
      if(!live)return;
      setRows(list);
      if(initialId){
        const p=await call({action:'open',projectId:initialId});
        if(live){setProject(p);showPerformance(!!p.reference);}
      }
    }).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live){lock.current=false;setBusy(false);}});
    return ()=>{live=false;};
  },[]);
  useEffect(()=>{
    leaveRef.current=go=>{if(!lock.current)go();};
    return ()=>{leaveRef.current=null;};
  },[leaveRef]);
  async function run(action,args={},next=id){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      const p=await call({action,projectId:project?.id,revision:project?.revision,...args});
      setProject(p);pick(p.objects.some(o=>o.id===next)?next:'');
      if(!p.camera||p.id!==project?.id)setPreview(false);
      if(p.id!==project?.id){play(false);setFrame(0);showPerformance(!!p.reference);setLoop(false);setRange([0,48]);setEnd(120);api.current?.reset();}
      onSelected({type:'studio',id:p.id});
      setRows(await call({action:'list'}));
    }catch(e){setError(e.message);}
    finally{lock.current=false;setBusy(false);}
  }
  const update=(operations,next)=>run('update',{operations},next);
  function edit(id,patch){
    play(false);
    const o=project.objects.find(v=>v.id===id);
    const tracks={...o.tracks};
    for(const k of model.channels)if(patch[k]&&tracks[k]?.length){
      tracks[k]=tracks[k].filter(([t])=>t!==frame).concat([[frame,patch[k],...(tracks[k].find(k=>k[0]===frame)?.slice(2)||[])]]).sort((a,b)=>a[0]-b[0]);
      delete patch[k];patch.tracks=tracks;
    }
    update([{op:'edit',id,patch}]);
  }
  function keyPose(remove){
    const tracks={...object.tracks};
    for(const k of model.channels){
      const keys=(tracks[k]||[]).filter(([t])=>t!==frame);
      if(!remove)keys.push([frame,base[k],...(tracks[k]?.find(k=>k[0]===frame)?.slice(2)||[])]);
      if(keys.length)tracks[k]=keys.sort((a,b)=>a[0]-b[0]);
      else delete tracks[k];
    }
    edit(id,{tracks});
  }
  const scene=patch=>update([{op:'scene',patch}]);
  async function link(type,target){
    const result=await window.localAIHub.editorProjects.studioFile(['texture','layer'].includes(type)?'image':'model');
    if(!result?.ok)return setError(result?.message||'File selection failed.');
    if(result.data)target?edit(target,{[type==='texture'?'texture':'source']:result.data}):add(type,result.data);
  }
  function add(type,source=''){
    const id=crypto.randomUUID();
    const patch={name:type[0].toUpperCase()+type.slice(1)+' '+(project.objects.length+1),source};
    if(type==='layer')patch.position=[0,0,1];
    else if(type==='camera')Object.assign(patch,api.current?.snapshot()||{position:[0,-6,3],rotation:[70,0,0]});
    else if(!['plane','group'].includes(type))patch.position=[0,0,.5];
    const ops=[{op:'add',id,type,patch}];
    if(type==='camera')ops.push({op:'scene',patch:{camera:id}});
    update(ops,id);
  }
  const tree=React.useMemo(()=>{
    const children=new Map(),missing=new Set(project?.missing);
    for(const obj of project?.objects||[]){
      if(!children.has(obj.parent))children.set(obj.parent,[]);
      children.get(obj.parent).push(obj);
    }
    function branch(parent=null,level=0){
      return children.get(parent)?.map(o=><React.Fragment key={o.id}>
        <button style={{paddingLeft:10+level*12}} aria-pressed={id===o.id} onClick={()=>pick(o.id)}>
          {o.name}<small>{!o.visible?'Hidden':missing.has(o.id)?'Missing':o.type}</small>
        </button>{o.type==='group'&&branch(o.id,level+1)}
      </React.Fragment>);
    }
    return branch();
  },[id,project]);
  const keyTimes=React.useMemo(()=>[...new Set(Object.values(selected?.tracks||{}).flat().map(([f])=>f))].sort((a,b)=>a-b),[selected]);
  return <section className="editor-frame studio" aria-label="3D Studio">
    <header className="editor-bar">
      <button disabled={busy} onClick={onBack}>Back to Hub</button>
      <div className="editor-switch">{Object.entries(labels).map(([key,label])=><button disabled={busy} key={key} aria-pressed={key==='studio'} onClick={()=>key!=='studio'&&select(key,'')}>{label}</button>)}</div>
      <button disabled={busy} onClick={async()=>{try{setRows(await call({action:'list'}));}catch(e){setError(e.message);}}}>Refresh list</button>
      <button disabled={busy} onClick={()=>run('create',{name:'Scene '+(rows.length+1)},'')}>+ New scene</button>
      <button disabled={busy} onClick={()=>portable('open')}>Open portable</button>
      {project&&<button disabled={busy} onClick={()=>portable('collect')}>Collect scene</button>}
      <select aria-label="Saved scenes" disabled={busy} value={project?.id||''} onChange={e=>run('open',{projectId:e.target.value},'')}>
        <option value="" disabled>Open scene</option>{rows.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      {project&&<>
        <button aria-pressed={desk} onClick={()=>toggleDesk(!desk)}>Animation</button>
        <button aria-pressed={performanceOpen} onClick={()=>showPerformance(v=>!v)}>Performance</button>
        <button disabled={busy} onClick={()=>run('open')}>Reload</button>
        <button disabled={busy||!project.canUndo} onClick={()=>run('undo')}>Undo</button>
        <button disabled={busy||!project.canRedo} onClick={()=>run('redo')}>Redo</button>
        <small>{busy?'Saving…':'Saved · v'+project.revision}</small>
      </>}
    </header>
    {notice&&<p className="editor-notice">{notice} <button onClick={()=>setNotice('')}>Dismiss</button></p>}
    {error&&<p className="editor-notice" role="alert">{error}</p>}
    {!project?<div className="studio-empty"><h2>3D Studio</h2><p>Start with a blank scene or open a saved project above.</p><button disabled={busy} onClick={()=>run('create',{name:'Scene '+(rows.length+1)},'')}>Create scene</button></div>:
    <div className="studio-layout">
      <fieldset disabled={busy} className="studio-panel">
        {performanceOpen&&<PerformancePanel playing={playing} speed={speed} key={"performance-"+project.id} {...{project,object,frame,jump,play,setEnd,range,setRange,run,edit,setError,Field}}/>}
        <h3>Scene</h3>
        <Field key={project.id+project.revision} aria-label="Scene name" value={project.name} maxLength={120} save={name=>scene({name})}/>
        <select value="" aria-label="Add object" onChange={e=>{
          const t=e.target.value;
          if(['asset','skeleton','layer'].includes(t))link(t);else add(t);
        }}><option disabled value="">+ Add object</option>{model.types.map(t=><option key={t} value={t}>{({layer:'Image layer',asset:'GLB / glTF',skeleton:'Rigged model'})[t]||t}</option>)}</select>
        <div className="studio-tree">{tree}</div>
        <StudioPhysics key={'physics-'+project.id} {...{project,id,frame,end,run,setError}}/>
        <StudioStage key={'stage-'+project.id} {...{project,id,run,setError,frame,end}}/>
        <MotionTransfer key={"MotionTransfer-"+project.id} {...{project,id,frame,end,run,setError,clips}}/>
        <StudioProps key={"StudioProps-"+project.id} {...{project,run,setError,object}}/>
        <Production {...{project,id,object,scene,run,setError,frame,setFrame}}/>
      </fieldset>
      <main>
        <div className="studio-tools">
          {['translate','rotate','scale'].map((m,i)=><button key={m} aria-pressed={mode===m} disabled={preview} onClick={()=>setMode(m)}>{['Move','Rotate','Scale'][i]}</button>)}
          <button disabled={!id||preview} aria-pressed={view.path} onClick={()=>setView({...view,path:!view.path})}>Motion path</button>
          {rigInfo?.id===id&&object?.clip===-1&&<>
            <select aria-label="Pose handle" value={view.id===id?view.tool:'object'} onChange={e=>setView({...view,id,tool:e.target.value})}>
              <option value="object">Object</option><option value="pick">Pick a joint</option>
              {Object.keys(character.limbs).map(k=><option key={k} disabled={!character.limbs[k].every(role=>(object.rig?.map||rigInfo.suggested)?.[role]!=null)} value={'ik:'+k}>IK · {k}</option>)}
              {rigInfo.bones.map(b=><option key={b.id} value={'joint:'+b.id}>{b.name} · {b.id}</option>)}
            </select>
            <label>Onion ± <input type="number" min="0" max="120" value={view.onion} onChange={e=>setView({...view,onion:Math.min(120,Math.max(0,Math.round(+e.target.value)))})}/></label>
          </>}
          <button disabled={preview||!id} onClick={()=>api.current?.frame(id)}>Frame selected</button>
          <button disabled={preview} onClick={()=>api.current?.reset()}>Reset view</button>
          <button disabled={!project.camera} aria-pressed={preview} onClick={()=>setPreview(!preview)}>{preview?'Exit camera':'Camera view'}</button>
        </div>
        <div className="studio-pair">
          {performanceOpen&&project.reference&&<ReferenceView key={project.id} {...{project,frame,playing,speed}}/>}
          <StudioView key="viewport" {...{project,id,mode,preview,frame,edit,pick,api,view,setView,end,onClips,onRig,bones,failure:setError,busy:busy||playing}}/>
        </div>
        <div className="studio-tools">
          {performanceOpen&&<>
            <button aria-label="Previous frame" onClick={()=>jump(Math.max(0,frame-1))}>−1</button>
            <button aria-label="Next frame" onClick={()=>jump(Math.min(99999,frame+1))}>+1</button>
            <select aria-label="Playback speed" value={speed} onChange={e=>setSpeed(+e.target.value)}>{[.25,.5,1].map(n=><option key={n} value={n}>{n}×</option>)}</select>
            <button aria-pressed={loop} onClick={()=>setLoop(!loop)}>Loop {range[0]}–{range[1]}</button>
          </>}
          <button onClick={()=>play(!playing)}>{playing?'Pause':'Play'}</button>
          <input aria-label="Playhead" style={{flex:1}} type="range" min={0} max={end} value={frame} onChange={e=>{play(false);setFrame(+e.target.value);}}/>
          <label>End <input type="number" min={1} max={100000} value={end} onChange={e=>setEnd(Math.min(100000,Math.max(1,Math.round(+e.target.value))))}/></label>
          <label>FPS <Field key={project.id+project.fps} type="number" min={1} max={120} value={project.fps} save={fps=>scene({fps})}/></label>
        </div>
        <div className="studio-tools"><small>{preview?'Active camera':'Drag to orbit · Right drag to pan · Scroll to zoom'}</small>
          <label>Frame <input type="number" min="0" max="100000" value={frame} onChange={e=>jump(Math.max(0,Math.min(99999,Math.floor(+e.target.value))))}/></label>
        </div>
        {desk&&<AnimationDesk key={project.id} {...{project,id,pick,frame,end,jump,update,edit,Field,busy:busy||playing,info:rigInfo}}/>}
      </main>
      <fieldset disabled={busy} className="studio-panel" key={[project.id,id].join('/')}>
        <h3>Properties</h3>
        {!object?<p>Select an object or add one to the scene.</p>:<>
          <Field key={object.name} aria-label="Object name" value={object.name} maxLength={120} save={name=>edit(id,{name})}/>
          <label><input type="checkbox" checked={object.visible} onChange={e=>edit(id,{visible:e.target.checked})}/> Visible</label>
          <label>Parent<select value={object.parent||''} onChange={e=>edit(id,{parent:e.target.value||null})}><option value="">Scene root</option>
            {project.objects.filter(o=>o.type==='group'&&o.id!==id).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          {selected.layers?.length>0&&<small>Base transforms · edit layers in Animation → Graph</small>}
          {model.channels.map((k,i)=><div key={k}><h3>{['Position · m','Rotation · °','Scale'][i]}</h3>
            <div className="studio-vector" key={object[k].join(',')}>{object[k].map((x,j)=><label key={j}>{'XYZ'[j]}
              <Field type="number" step="any" value={+base[k][j].toFixed(5)} save={n=>edit(id,{[k]:base[k].map((v,index)=>index===j?n:v)})}/>
            </label>)}</div></div>)}
          <div className="studio-keys">
            <button disabled={playing} onClick={()=>keyPose(false)}>Key pose</button>
            <button disabled={playing||!Object.values(object.tracks).some(keys=>keys.some(([f])=>f===frame))} onClick={()=>keyPose(true)}>Remove key</button>
            <select aria-label="Interpolation" value={object.curve} onChange={e=>edit(id,{curve:e.target.value})}>{['linear','smooth','hold'].map(k=><option key={k}>{k}</option>)}</select>
            {keyTimes.length>100&&<small>Nearby keys · {keyTimes.length} total</small>}
            {keyTimes.filter((f,i,list)=>i<50||list[i-50]<=frame).slice(-100).map(f=><button key={f} aria-pressed={frame===f} onClick={()=>{play(false);setFrame(f);}}>{f}</button>)}
          </div>
          {rigInfo?.id===id&&<CharacterPanel key={id+'/'+(object.rig?.skin??0)} {...{o:object,info:rigInfo,project,run,setError,bones,setBones,frame,setFrame,edit,Field}}/>}
          <Surface {...{o:object,edit,clips:clips[id],link,Field}}/>
          <label>Display color <Field type="color" value={object.color} save={color=>edit(id,{color})}/></label>
          {object.type==='camera'&&<>
            <label>Field of view<Field type="number" step="any" min="5" max="150" value={object.fov} save={fov=>edit(id,{fov})}/></label>
            <button onClick={()=>scene({camera:id})} disabled={project.camera===id}>{project.camera===id?'Active camera':'Set active camera'}</button>
            <button disabled={preview||!!object.parent} onClick={()=>api.current&&edit(id,api.current.snapshot())}>Align to view</button>
          </>}
          {['asset','skeleton','layer'].includes(object.type)&&<>
            <p>{project.missing.includes(id)?'Missing file':'Linked file'} · {object.source}</p>
            <button onClick={()=>link(object.type,id)}>Relink file</button>
          </>}
          <button onClick={()=>update([{op:'remove',id}],'')}>Remove object</button>
        </>}
      </fieldset>
    </div>}
  </section>;
}
