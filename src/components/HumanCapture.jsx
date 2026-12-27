import React,{useState} from 'react';

const guides={
  chin:['Chin',.09,.2],shoulder:['Shoulders',.14,.29],hip:['Hips',.4,.62],
  knee:['Knees',.65,.84],ankle:['Ankles',.85,.96],shoulderWidth:['Shoulder width',.15,.34],
  armLength:['Shoulder to wrist',.23,.43],depthScale:['Depth multiplier',.7,1.4]
};
export function HumanCapture({job,info,settings,request,setError}){
  const [files,setFiles]=useState({}),[name,setName]=useState('');
  const [options,setOptions]=useState({video:false,start:0,duration:3,count:6,height:1.75,
    isolation:'subject',hair:'auto',beard:'auto',sleeves:'auto',hem:'auto',accessory:'none',guides:{},landmarks:true,tripo:false});
  const change=(k,v)=>setOptions(old=>({...old,[k]:v}));
  const [review,setReview]=useState(null);
  const [selected,choose]=useState('shoulder');
  const capture=job.capture;
  async function pick(role,video=false){
    try{
      const r=await window.localAIHub.editorProjects.performance({action:'generationInput',...(video?{kind:'video'}:{model:false})});
      if(!r.ok)throw Error(r.message);
      if(r.data.filePath){
        setReview(null);
        if(role==='front')change('video',video);
        setFiles(old=>({...old,[role]:r.data.filePath}));
      }
    }catch(e){setError(e.message);}
  }
  async function start(action){
    const {front,...extra}=files;
    const data=await request(action,{filePath:front,human:{...options,...extra},environment:settings.environment,
      mode:settings.mode,resolution:settings.resolution,...(name.trim()?{name:name.trim()}:{})});
    if(data?.id)setReview(data.id);
  }
  function select(key,label,values){
    return <label>{label}<select value={options[key]} onChange={e=>change(key,e.target.value)}>
      {values.map(x=><option key={x}>{x}</option>)}
    </select></label>;
  }
  function number(k,label,min,max,step){
    return <label>{label}<input type="number" {...{min,max,step}} value={options[k]} onChange={e=>change(k,+e.target.value)}/></label>;
  }
  return <details>
    <summary>Create a human from photos or video</summary>
    <p>Stand facing the camera with feet apart, arms angled away from your sides and your whole body visible. Use even lighting. Keep the pose and camera height consistent for extra views.</p>
    <input aria-label="Character name" maxLength={80} placeholder="Photo character" value={name} onChange={e=>setName(e.target.value)}/>
    <button onClick={()=>pick('front')}>Front photo</button>
    <button onClick={()=>pick('front',true)}>Find a front frame in video</button>
    <p>{files.front?.split(/[\\/]/).at(-1)}</p>
    {options.video&&<>
      <p>Choose a front-facing interval. Studio scores stills within it.</p>
      {number('start','Start in seconds',0,86400,.1)}
      {number('duration','Duration in seconds',.1,120,.1)}
      {number('count','Frames to compare',2,12,1)}
    </>}
    {Object.entries({side:'Side, facing left',back:'Back',face:'Face close-up'}).map(([k,label])=><div key={k}>
      <button onClick={()=>pick(k)}>{label}</button>
      {files[k]&&<button onClick={()=>setFiles(old=>({...old,[k]:undefined}))}>Remove {files[k].split(/[\\/]/).at(-1)}</button>}
    </div>)}
    {number('height','Height in metres',.9,2.4,.01)}
    {select('isolation','Subject isolation',['subject','alpha','border','auto'])}
    {options.isolation==='subject'&&info&&!info.subjectReady&&<p>U²-Net unavailable. Choose alpha for a cutout or border for a plain background.</p>}
    <label>Threshold<input type="number" min=".01" max="1" step=".01" value={options.threshold??(options.isolation==='subject'?.5:.18)} onChange={e=>change('threshold',+e.target.value)}/></label>
    <label><input type="checkbox" checked={options.landmarks} onChange={e=>change('landmarks',e.target.checked)}/>Use installed MediaPipe landmarks</label>
    <label><input type="checkbox" checked={options.tripo} onChange={e=>change('tripo',e.target.checked)}/>Use TripoSR for additional depth estimates</label>
    <details><summary>Landmarks and appearance</summary>
      <p>Leave blank for estimates. Enter positions down from the crown as fractions of height. Width and length also use fractions of height.</p>
      {Object.entries(guides).map(([key,[label,min,max]])=><label key={key}>{label}
        <input type="number" {...{min,max}} step=".001" placeholder={String(review===job.id&&capture?.measurements?.[key]||'Auto')} value={options.guides[key]??''} onChange={e=>{
          const next={...options.guides};
          if(e.target.value==='')delete next[key];else next[key]=+e.target.value;
          change('guides',next);
        }}/></label>)}
      {select('hair','Hair',['auto','none','short','long'])}
      <label>Hair tint<input type="color" value={options.hairColor||'#453526'} onChange={e=>change('hairColor',e.target.value)}/></label>
      {options.hairColor&&<button onClick={()=>change('hairColor',undefined)}>Use sampled hair color</button>}
      {select('beard','Beard depth',['auto','none','short','full'])}
      {select('sleeves','Sleeves',['auto','short','long'])}
      {select('hem','Trousers',['auto','short','long'])}
      {select('accessory','Accessory',['none','glasses'])}
      <button onClick={()=>change('guides',{})}>Reset landmark overrides</button>
    </details>
    <button disabled={!files.front} onClick={()=>start('reviewHuman')}>Review capture</button>
    <button disabled={!files.front} onClick={()=>start('human')}>Build fitted character package</button>
    {capture&&review===job.id&&<div aria-live="polite">
      <p>Capture score {capture.selected.score}/100 {capture.selected.seconds!=null&&'at '+capture.selected.seconds.toFixed(2)+' s'}</p>
      <p>Body landmarks {capture.detected?.body||0} · Face landmarks {capture.detected?.face||0}</p>
      <p>Depth from {capture.depthSources?.join(', ')}</p>
      {capture.silhouette&&<>
        <label>Adjust on silhouette<select value={selected} onChange={e=>choose(e.target.value)}>
          {Object.keys(guides).slice(0,5).map(k=><option key={k} value={k}>{guides[k][0]}</option>)}
        </select></label>
        <svg role="img" aria-label="Front silhouette with landmark heights" viewBox="-80 0 160 100"
          style={{width:'100%',cursor:'crosshair',background:'#16222b'}} onClick={e=>{
            const box=e.currentTarget.getBoundingClientRect();
            const y=(e.clientY-box.top)/box.height;
            const [,min,max]=guides[selected];
            change('guides',{...options.guides,[selected]:Math.max(min,Math.min(max,Math.round(y*1000)/1000))});
          }}>
          {capture.silhouette.map((row,i)=>row.map(([a,b],j)=><line key={i+'-'+j} x1={100*a} x2={100*b} y1={i+.5} y2={i+.5} stroke="#b2c7d0" strokeWidth="1.15"/>))}
          {Object.keys(guides).slice(0,5).map(k=>{
            const y=100*(options.guides[k]??capture.measurements[k]);
            return <line key={k} x1="-67" x2="67" y1={y} y2={y} stroke={k===selected?'#ffbd5b':'#26a9ad'}/>;
          })}
        </svg>
        <small>Click to move the highlighted guide, or enter measurements above.</small>
      </>}
      {[...capture.suggestions,...(capture.corrections||[]),...(!job.rig?capture.warnings:[])].map(s=><p key={s}>{s}</p>)}
      {job.rig?.testsPerformed&&<p>{Object.keys(job.rig.testsPerformed.bends).length} bend checks passed, {Object.keys(job.rig.testsPerformed.fingerTests||{}).length} finger checks, {Object.keys(job.rig.testsPerformed.targetTravel||{}).length} deformation targets · {job.rig.testsPerformed.unweighted} unweighted vertices</p>}
    </div>}
  </details>;
}
