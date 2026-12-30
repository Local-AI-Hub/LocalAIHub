import React,{useState} from 'react';

const actions={walk:'Walk',run:'Run',turn:'Turn',sit:'Sit down',stand:'Stand up',reach:'Reach',carry:'Pick up and move',idle:'Idle',gesture:'Gesture',capture:'One camera',stereo:'Two cameras',refine:'Correct current plan'};
const cameras=[{position:[0,-4,1],lookAt:[0,0,1],fov:60,fovAxis:"vertical"},{position:[4,0,1],lookAt:[0,0,1],fov:60,fovAxis:"vertical"}];
export function BodyDirector({project,object,range,draft,perform,setError,crop,smoothing,pending}){
  const [motion,choose]=useState('walk'),[opts,set]=useState({style:'normal',side:'right',distance:1,expressiveness:.7,breathing:.35,balance:.5,confidence:.55,scale:1});
  const [path,route]=useState(''),[hand,grip]=useState(''),[emotion,feel]=useState(''),[advanced,configure]=useState('');
  const [views,calibrate]=useState(cameras),[corrections,correct]=useState('');
  const field=(name,v)=>set(old=>({...old,[name]:v}));
  const number=(name,label,min,max,step=.01,placeholder='Auto')=><label>{label}<input type="number" min={min} max={max} step={step} value={opts[name]??''} placeholder={placeholder} onChange={e=>field(name,e.target.value===''?undefined:+e.target.value)}/></label>;
  const flag=(name,label,initial=false)=><label><input type="checkbox" checked={opts[name]??initial} onChange={e=>field(name,e.target.checked)}/>{label}</label>;
  const select=(label,value,change,items)=><label>{label}<select value={value} onChange={e=>change(e.target.value)}>{items.map(n=><option key={n} value={n}>{n||'Off'}</option>)}</select></label>;
  const [estimate,setEstimate]=useState(null),[checking,setChecking]=useState(false);
  async function checkAudio(){
    setChecking(true);setEstimate(null);
    try{
      const result=await window.localAIHub.editorProjects.performance({action:'checkAudioSync',cameras:views,strict:opts.clapSync==='clap'});
      if(!result.ok)throw Error(result.message);
      setEstimate({...result.data,views,mode:opts.clapSync});
    }catch(error){setError(error.message);}
    finally{setChecking(false);}
  }
  function camera(i,patch){calibrate(v=>v.map((c,j)=>i===j?{...c,...patch}:c));}
  async function pick(i){
    try{
      const result=await window.localAIHub.editorProjects.performance({action:'cameraFile'});
      if(!result.ok)throw Error(result.message);
      if(result.data?.filePath)camera(i,{filePath:result.data.filePath});
    }catch(e){setError(e.message);}
  }
  const [takes,setTakes]=useState([]);
  async function refreshTakes(){
    const result=await window.localAIHub.listRecordings({limit:250});
    if(!result.ok)return setError(result.message);
    setTakes(result.data.recordings.filter(r=>r.status==='completed'&&r.fileExists&&['webcam','webcamMic'].includes(r.mode)));
  }
  function chooseTake(id){
    const phone=takes.find(r=>r.id===id);
    if(!phone)return;
    const pc=takes.find(r=>r.id===phone.phone?.pc);
    camera(0,{filePath:phone.outputPath,inSeconds:0});
    if(motion==='stereo'&&pc){
      const gap=(Date.parse(phone.startedAt)+phone.phone.offsetMs-Date.parse(pc.startedAt))/1000;
      camera(0,{inSeconds:Math.max(0,-gap)});
      camera(1,{filePath:pc.outputPath,inSeconds:Math.max(0,gap)});
      field('clapSync',pc.mode==='webcamMic'&&phone.mode==='webcamMic'?'audio':'hands');
    }else if(motion==='stereo'){
      camera(1,{filePath:'',inSeconds:0});
      setError('Choose the second recording and match the in-points manually.');
    }
  }
  function generate(){
    try{
      const body={...opts,motion};
      if(!['capture','stereo'].includes(motion))delete body.backend;
      if(motion==='carry'){delete body.blendIn;delete body.blendOut;}
      if(!['reach','carry'].includes(motion))delete body.targetId;
      if(path.trim()&&['walk','run','carry'].includes(motion))body.path=JSON.parse(path);
      if(motion==='capture'&&crop.trim())body.crop=JSON.parse(crop);
      if(motion==='stereo')body.cameras=views;
      if(motion==='capture'&&views[0].filePath)body.cameras=[views[0]];
      if(['stereo','capture'].includes(motion))body.smoothing=smoothing;
      if(corrections.trim())body.corrections=JSON.parse(corrections);
      if(hand)body.hands=[hand==='capture'?{side:opts.side,capture:true}:{side:opts.side,gesture:hand}];
      if(emotion)body.face={emotion};
      if(advanced.trim())Object.assign(body,JSON.parse(advanced));
      perform('body',{body,frame:range[0],end:range[1],objectId:object.id,...(motion==='refine'?{plan:JSON.parse(draft)}:{})});
    }catch{setError('Check the path, crop, corrections, current plan and advanced JSON.');}
  }
  return <details><summary>Full-body performance</summary>
    <fieldset disabled={pending}>
      <label>Action<select value={motion} onChange={e=>{choose(e.target.value);field('yaw',undefined);}}>{Object.entries(actions).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <p>Frames {range[0]}–{range[1]} · Set timing with In and Out. Check the draft below before applying.</p>
      {!['capture','stereo','refine'].includes(motion)&&select('Root at start',opts.origin||'continue',v=>field('origin',v),['continue','absolute'])}
      {select('Style',opts.style,v=>field('style',v),['normal','slow','heavy','energetic'])}
      {['walk','run','carry'].includes(motion)&&<>
        {number('distance','Forward meters',-100,100)}
        <label>Optional world offsets in meters<textarea value={path} rows={3} onChange={e=>route(e.target.value)} placeholder="[[0,0,0],[0,-1,0],[1,-2,0]]"/></label>
      </>}
      {['walk','run','turn'].includes(motion)&&<>
        {number('steps','Steps',1,120,1)}{number('yaw','Turn degrees',-720,720,1,motion==='turn'?'90':'0')}
        {flag('follow','Face along path',true)}
      </>}
      {['sit','stand'].includes(motion)&&number('seatHeight','Seated hip height above ankles (m)',.01,3)}
      {motion==='reach'&&number('contactFrame','Contact frame',range[0],range[1],1)}
      {select('Hand',opts.side,v=>field('side',v),['left','right'])}
      {['reach','carry'].includes(motion)&&<label>Target<select value={opts.targetId||''} onChange={e=>field('targetId',e.target.value)}>
        <option value="">Choose object</option>{project.objects.filter(o=>o.id!==object.id&&(motion!=='carry'||!o.parent)).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
      {['capture','stereo'].includes(motion)&&<>
        <button onClick={refreshTakes}>Load recent webcam and phone takes</button>
        {takes.length>0&&<label>Recorder take<select value={takes.find(r=>r.outputPath===views[0].filePath)?.id||''} onChange={e=>e.target.value?chooseTake(e.target.value):camera(0,{filePath:'',inSeconds:0})}>
          <option value="">Scene reference</option>
          {takes.map(r=><option key={r.id} value={r.id}>{r.backend} · {new Date(r.startedAt).toLocaleString()} {r.phone?.pc?'· linked webcam · clock ±'+r.phone.uncertaintyMs+' ms':''}</option>)}
        </select></label>}
        {motion==='stereo'&&<p>Clock estimates exclude camera startup latency. Verify the clap and in-points. Measure the baseline for scale.</p>}
        <label>Tracking backend<select value={opts.backend||'mediapipe'} onChange={e=>field('backend',e.target.value)}>
          <option value="mediapipe">MediaPipe · fast CPU</option><option value="sam">SAM 3D Body · local CUDA</option></select></label>
        {opts.backend==='sam'&&<>
          <p>One subject, fixed cameras. Use the uncropped recording. Estimated depth and occluded joints need review.</p>
          {number('heightMeters','Measured height (m)',.3,3)}
          {flag('trackHands','Estimate wrist and finger movement',true)}
          {flag('clearance','Apply wrist clearance',true)}
        </>}
        <p>Use a frame with visible hips and shoulders. Smoothing and single-camera crop are under Body and face capture.</p>
        {number('calibrationFrame','Calibration frame',range[0],range[1],1)}
        {number('confidence','Minimum confidence',.01,1)}{number('maxGap','Fill gaps up to frames',0,30,1,'4')}
        {number('scale','Motion scale',.01,10)}{number('yaw','Camera yaw degrees',-720,720,1)}
        {flag('root','Include root travel',true)}
      </>}
      {motion==='stereo'&&<>
        {flag('selfCalibrate','Estimate camera poses from synchronized upright motion')}
        {opts.selfCalibrate&&number('baselineMeters','Measured lens separation (m)',.1,30)}
        <label>Synchronization<select value={opts.clapSync||''} onChange={e=>{setEstimate(null);field('clapSync',e.target.value);}}>
          <option value="">Manual in-points</option><option value="audio">Automatic audio</option>
          <option value="clap">Single audio clap only</option><option value="hands">Visible clap</option>
        </select></label>
        {['audio','clap'].includes(opts.clapSync)&&<>
          <button disabled={checking} onClick={checkAudio}>{checking?'Checking timing…':'Check audio alignment'}</button>
          {estimate?.views===views&&estimate.mode===opts.clapSync&&<>
            <p>{estimate.method==='clap'?'Single clap':'Multiple events · '+estimate.confidence+' confidence · ±'+estimate.uncertaintyMs+' ms window estimate'} · Camera in-points {estimate.inPoints.map(t=>t.toFixed(3)).join(' / ')} s · {estimate.overlapSeconds.toFixed(3)} s video overlap</p>
            <p>{estimate.warning}</p>
            <button onClick={()=>{calibrate(views.map((v,i)=>({...v,inSeconds:estimate.inPoints[i]})));field('clapSync','');}}>Use these manual in-points</button>
          </>}
        </>}
        <p>Use vertical fields of view. {opts.clapSync==='audio'?'Use a clear clap or several matching sounds near the start.':opts.clapSync?'Include one clap within the first eight seconds.':'Match both in-points to the same instant.'} {opts.selfCalibrate?'Start upright and move through depth. Position and aim are estimated.':'Enter camera locations and aim points in world meters.'}</p>
        {views.map((c,i)=><details key={i}><summary>Camera {i+1}</summary>
          <button onClick={()=>pick(i)}>Choose video</button><p>{c.filePath}</p>
          {['inSeconds','fov'].map(k=><label key={k}>{k==='fov'?'Vertical FOV degrees':'Sync seconds'}<input type="number" step=".001" value={c[k]??0} onChange={e=>camera(i,{[k]:+e.target.value})}/></label>)}
          {['position','lookAt'].map(k=><div key={k}>{c[k].map((v,j)=><label key={j}>{k} {'XYZ'[j]}<input type="number" step=".01" value={v} onChange={e=>camera(i,{[k]:c[k].map((x,a)=>a===j?+e.target.value:x)})}/></label>)}</div>)}
        </details>)}
      </>}
      {['capture','stereo','refine','idle'].includes(motion)&&flag('plant','Plant low feet',true)}
      {number('balance','Weight transfer',0,1)}{number('breathing','Breathing',0,1)}
      {motion!=='carry'&&<>
        {number('blendIn','Blend in frames',0,599,1,'0')}{number('blendOut','Blend back to original frames',0,599,1,'0')}
      </>}
      {flag('gestures','Add arm gesture')}
      {flag('natural','Natural gait and gesture timing',true)}
      {flag('assist','Limit poses and correct contact',['walk','run','turn','gesture','reach'].includes(motion))}
      {flag('coordinated','Coordinate face, gaze and posture')}
      {number('expressiveness','Expressiveness',0,1)}
      {select('Fingers',hand,grip,['','relaxed','grip','point','pinch','peace','open','fist','capture'])}
      {select('Expression',emotion,feel,['','neutral','warm','concerned','focused','surprised'])}
      <details><summary>Corrections and combined performance</summary>
        <p>Use a reference sheet or render comparison to locate errors. Choose Correct current plan to adjust the draft. Radius fades the adjustment over adjacent frames.</p>
        {number('spikeDegrees','Repair isolated spikes above degrees',0,180,1,'0 off, capture 45')}
        <textarea rows={4} aria-label="Body corrections" value={corrections} onChange={e=>correct(e.target.value)} placeholder='[{"frame":12,"radius":4,"offset":[0,0,-0.03],"rotations":{"spine":[5,0,0]}}]'/>
        <label>Advanced body options (JSON)<textarea rows={4} value={advanced} onChange={e=>configure(e.target.value)} placeholder='{"face":{"emotion":"warm","capture":true},"hands":[{"side":"right","gesture":"point"}]}'/></label>
      </details>
      <button disabled={motion==='refine'&&!draft} onClick={generate}>Draft full-body performance</button>
    </fieldset>
  </details>;
}
