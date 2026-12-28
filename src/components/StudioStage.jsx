import React,{useState,useEffect} from 'react';

const tasks={
 room:{width:6,depth:5,height:3},building:{width:6,depth:5,height:3,floors:3},
 landscape:{width:12,depth:12,resolution:40,relief:1,seed:77,color:"#698456"},terrain:{width:8,depth:8,count:7,relief:.65,seed:77},trees:{width:12,depth:6,count:6,seed:77},table:{},chair:{height:.46},door:{width:.95,height:2.1},
 snap:{step:.25},align:{axis:'x'},array:{axis:'x',step:2,count:3},collect:{name:'Collection'},place:{target:''},
 light:{kind:'AREA',energy:400,size:3,color:'#ffe8cb',keys:[]},
 environment:{proxies:false,ambient:1,hdri:'',style:'standard',glow:false,outline:false,contrast:false,exposure:0},
 resetSurfaces:{},surface:{slot:-1,color:'#ab9276',metalness:0,roughness:.5,coat:0,glass:0,emission:0,texture:''},
 set:{steps:[{task:'room'},{task:'table'},{task:'light'},{task:'trees',position:[0,4,0]}]},camera:{rootMotion:'off',smoothing:0,vertical:false,avoid:true,travel:0,duration:72,span:2.4,height:1.45,fov:40,aperture:4},dialogue:{rootMotion:'off',smoothing:0,vertical:false,avoid:true,span:2.4,height:1.45,interval:72},cuts:{shots:[]},
 queue:{name:'Shot',mode:'sequence',size:720,start:0,end:23,samples:4,device:'cpu',engine:'cycles',threads:4,lod:1,textureLimit:1024,bounces:4,noise:.04,denoise:true,transparent:false,blur:false,passes:false,qc:true,correct:false,subject:''},
 save:{name:'Continuity reference'}
};
const choices={rootMotion:['off','aim','follow'],device:['cpu','auto','cuda','optix','hip','oneapi','metal'],axis:['x','y','z'],kind:['AREA','POINT','SUN','SPOT'],style:['standard','toon','flat'],mode:['still','sequence','mp4','blend','turntable'],engine:['cycles','eevee']};
const labels={resetSurfaces:'Restore model materials',set:'Build a set',collect:'Group into collection',place:'Place on box',light:'Add or edit light',camera:'Frame selected subject',dialogue:'Dialogue coverage',cuts:'Camera cuts',queue:'Queue render',save:'Save scene state'};
const label=k=>labels[k]||k[0].toUpperCase()+k.slice(1);
async function request(args){
 const r=await window.localAIHub.editorProjects.studioAction(args);
 if(!r?.ok)throw Error(r?.message||'Production task failed.');
 return r.data;
}
export default function StudioStage({project,id,run,setError,frame,end}){
 const [task,choose]=useState('room'),[values,set]=useState(tasks.room),[ids,select]=useState([]);
 const [rows,list]=useState([]),[key,pick]=useState(''),[message,note]=useState(''),[busy,wait]=useState(false);
 const [videos,videoList]=useState([]),[video,toVideo]=useState(''),[visible,show]=useState(false);
 const row=rows.find(x=>x.key===key),selected=project.objects.find(o=>o.id===id);
 const send=(task,params={})=>request({action:'production',projectId:project.id,revision:project.revision,entryId:video||undefined,production:{...params,task}});
 const [offset,page]=useState(0),[query,search]=useState(''),[info,describe]=useState({});
 const showPage=r=>{list(r.rows);describe(r);};
 const refresh=async()=>showPage(await send('list',{offset,search:query}));
 useEffect(()=>{
  if(!visible)return;
  let live=true;
  const update=()=>send('list',{offset,search:query}).then(r=>{if(live)showPage(r);}).catch(e=>{if(live)setError(e.message);});
  update();
  request({action:'library'}).then(r=>{if(live)videoList(r.videos||[]);}).catch(e=>setError(e.message));
  const timer=setInterval(()=>{if(rows.some(x=>['running','queued'].includes(x.status)))update();},2500);
  return ()=>{live=false;clearInterval(timer);};
 },[visible,project.id,offset,query,project.revision,rows.some(x=>['running','queued'].includes(x.status))]);
 function start(t){
  choose(t);note('');
  const v={...tasks[t]};
  if(t==='environment')for(const k of Object.keys(v))v[k]=project.stage?.[k]??v[k];
  if(t==='surface'&&selected)Object.assign(v,selected.surface,selected.material,{texture:selected.texture||'',color:selected.color});
  if(t==='cuts')v.shots=project.stage?.shots||[];
  if(t==='light'&&selected?.lamp)Object.assign(v,selected.lamp,{color:selected.color});
  if(t==='queue')Object.assign(v,{start:frame,end:Math.max(frame,end)});
  for(const k of ['keys','shots','steps'])if(k in v)v[k]=JSON.stringify(v[k]);
  set(v);
 }
 async function execute(t,extra){
  wait(true);setError('');note('');
  try{
   let data=extra||{...values,id,ids:ids.length?ids:[id],frame};
   if(t==='set')data={steps:JSON.parse(values.steps)};
   if(t==='environment')data={settings:values};
   if(t==='cuts'||t==='light'){const k=t==='cuts'?'shots':'keys';data[k]=JSON.parse(values[k]);}
   if(t==='queue'){
    const {mode,size,start,end,samples,name,...quality}=values;
    data={mode,size,start,end,samples,name,quality};
   }
   const result=await send(t,data);
   if(result.revision&&result.status===undefined||result.openId)await run('open',{projectId:result.openId||project.id},result.added?.[0]||id);
   if(result.key)pick(result.key);
   if(t==='hardware'){
    const {size,samples,quality,gpu,freeMB}=result;
    set({...values,size,samples,...quality});note((gpu||'CPU')+' · '+freeMB+' MB RAM free. Draft settings applied.');
   }else if(t==='continuity')note(JSON.stringify(result,null,2));
   else note(result.message|| (t==='deliver'?(result.videoRevision?'Appended to Video timeline.':'Added to Video media bin.'):'Done'));
   if(!result.openId)await refresh();
  }catch(e){setError(e instanceof SyntaxError?'Check the list of frame pairs.':e.message);}
  finally{wait(false);}
 }
 return <details onToggle={e=>{if(e.target===e.currentTarget)show(e.currentTarget.open);}}>
  <summary>Scene tools &amp; render queue</summary>
  <fieldset disabled={busy} style={{minWidth:0,padding:0,border:0,display:'grid',gap:6}}>
   <select aria-label="Production task" value={task} onChange={e=>start(e.target.value)}>{Object.keys(tasks).map(t=><option key={t} value={t}>{label(t)}</option>)}</select>
   {['snap','align','array','collect','dialogue'].includes(task)&&<><small>Choose objects in order. Defaults to the selection.</small>
    <select value="" onChange={e=>select([...ids,e.target.value])}><option value="" disabled>Add subject</option>{project.objects.filter(o=>!ids.includes(o.id)).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select>
    {ids.length>0&&<button onClick={()=>select([])}>Clear {ids.map(i=>project.objects.find(o=>o.id===i)?.name).join(', ')}</button>}</>}
   {task==='queue'&&<button onClick={()=>execute('hardware',{})}>Fit draft to hardware</button>}
   {task==='cuts'&&<select value="" onChange={e=>{try{set({...values,shots:JSON.stringify([...JSON.parse(values.shots).filter(([t])=>t!==frame),[frame,e.target.value]].sort((a,b)=>a[0]-b[0]))});}catch{setError('Check the shot list.');}}}><option value="" disabled>Cut at frame {frame}</option>{project.objects.filter(o=>o.type==='camera').map(o=><option value={o.id} key={o.id}>{o.name}</option>)}</select>}
   {Object.entries(values).map(([k,v])=>{
    const change=x=>set({...values,[k]:x});
    return <label key={k}>{({rootMotion:'Bake root motion (aim or follow)',smoothing:'Smoothing radius (0–12 frames)',vertical:'Include vertical rig motion',proxies:'Viewport proxy boxes',avoid:'Avoid blocked sightlines',steps:'Construction steps (JSON)',device:'Cycles device',keys:'Power [[frame, watts]]',shots:'Cuts [[frame, camera ID]]',slot:'glTF material index (−1 for all)',passes:'Multilayer EXR',qc:'Check frames',correct:'Correct exposure',lod:'Mesh ratio',hdri:'Local HDR / EXR path'})[k]||label(k)}
     {k==='steps'||k==='shots'||k==='keys'?<textarea rows={k==='steps'?7:3} style={{width:'100%'}} value={v} onChange={e=>change(e.target.value)}/>:k==='subject'?<select value={v} onChange={e=>change(e.target.value)}><option value="">Camera tracking target</option>{project.objects.filter(o=>!['camera','light'].includes(o.type)).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select>:k==='target'?<select value={v} onChange={e=>change(e.target.value)}><option value="">Support surface</option>{project.objects.filter(o=>o.type==='box').map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select>:
      choices[k]?<select value={v} onChange={e=>change(e.target.value)}>{choices[k].map(x=><option key={x}>{x}</option>)}</select>:
      typeof v==='boolean'?<input type="checkbox" checked={v} onChange={e=>change(e.target.checked)}/>:
      <input style={{width:'100%'}} type={typeof v==='number'?'number':k==='color'?'color':'text'} step="any" value={v} onChange={e=>change(typeof v==='number'?+e.target.value:e.target.value)}/>}
    </label>;
   })}
   <button onClick={()=>execute(task)}>{label(task)} · Apply</button>
   <button onClick={()=>refresh().catch(e=>setError(e.message))}>Refresh renders &amp; states</button>
   <input aria-label="Find render or state" placeholder="Find render or state" value={query} onChange={e=>{page(0);search(e.target.value);}}/>
   {!!info.unreadable?.length&&<small style={{overflowWrap:'anywhere'}}>Skipped unreadable records. {info.unreadable.join(', ')}</small>}
   {(offset>0||info.nextOffset!=null)&&<div><button disabled={!offset} onClick={()=>page(offset-100)}>Previous</button> {offset+1}-{offset+rows.length} of {info.total} <button disabled={info.nextOffset==null} onClick={()=>page(info.nextOffset)}>Next</button></div>}
   <select value={key} onChange={e=>pick(e.target.value)}><option value="">Select a saved item</option>{rows.map(x=><option key={x.key} value={x.key}>{x.name} · {x.status}</option>)}</select>
   {row&&<>
    <small style={{overflowWrap:'anywhere'}}>{row.message} {row.device} {row.total&&row.progress+'/'+row.total} {row.filePath||row.folder}</small>
    {row.review&&<small>{row.review.corrected} corrected · {row.review.issues} flagged · {row.review.frames.join(', ')}</small>}
    {row.review?.reasons?.map(([f,flags])=><small key={f}>Frame {f} · {flags.join(', ')}</small>)}
    {row.review?.checked>0&&<small>{row.review.checked} checked · {row.review.reused} reused</small>}
    {row.status==='completed'&&row.review?.issues>0&&<button onClick={()=>execute('repairFrames',{key})}>Correct exposure and rerender flagged frames</button>}
    <button onClick={()=>execute('continuity',{key})}>Compare continuity</button><button onClick={()=>execute('restore',{key})}>Open state as copy</button>
    {['running','queued'].includes(row.status)?<button onClick={()=>execute('stop',{key})}>Stop</button>:row.options&&<>
     {row.status==='completed'&&row.options.mode!=='blend'&&<button onClick={()=>execute('clearCache',{key})}>Clear cached frames</button>}
     <button onClick={()=>execute('resume',{key})}>Resume from cache</button>
     <button onClick={()=>execute('rerender',{key,start:frame,end:Math.min(end,row.options.end)})}>Rerender from frame {frame} to {Math.min(end,row.options.end)}</button>
     {row.options.mode==='blend'&&<button onClick={()=>execute('sync',{key,frame})}>Pull Blender transforms at {frame}</button>}
     {row.filePath&&/\.(mp4|png)$/i.test(row.filePath)&&<><select value={video} onChange={e=>toVideo(e.target.value)}><option value="">Video project</option>{videos.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select><button disabled={!video} onClick={()=>execute('deliver',{key})}>Send to Video</button><button disabled={!video} onClick={()=>execute('deliver',{key,append:true})}>Append to timeline</button></>}
    </>}
   </>}
   {message&&<small style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{message}</small>}
  </fieldset>
 </details>;
}
