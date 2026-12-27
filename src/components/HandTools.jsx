import React,{useState} from 'react';
const names=['thumb','index','middle','ring','pinky'];
export function HandTools({invoke,project,object,range,setError,onDraft,reference,crop,smoothing}){
  const [side,choose]=useState('left'),[info,setInfo]=useState(null),[pending,wait]=useState(false);
  const [gesture,setGesture]=useState('grip'),[curls,setCurls]=useState({}),[axes,setAxes]=useState({});
  const [diameter,size]=useState(''),[closeFrames,close]=useState(0),[spread,fan]=useState(0),[segments,edit]=useState('');
  const [wrist,turn]=useState(true);
  const [mapping,map]=useState(''),[swap,flip]=useState(false),[gripId,target]=useState(''),[offset,shift]=useState('[0,0,0]'),[pole,bend]=useState('[0,1,0]');
  async function request(action,hand=side){
    wait(true);setError('');
    try{
      const options={action,side:hand,objectId:object.id,frame:range[0],end:range[1]};
      if(action!=='inspect'){
        Object.assign(options,{gesture,axes,curls,swap,wrist,smoothing,mapping:JSON.parse(mapping)});
        if(action==='gesture')Object.assign(options,{closeFrames,spread,jointCurls:JSON.parse(segments.trim()||'{}'),
          ...(gesture==='grip'&&diameter!==''?{diameter:+diameter/100}:{})});
        if(gripId)Object.assign(options,{gripId,offset:JSON.parse(offset),pole:JSON.parse(pole)});
        if(action==='capture'&&crop.trim())options.crop=JSON.parse(crop);
      }
      const result=await invoke('hand',{options});
      if(action==='inspect'){setInfo(result);map(JSON.stringify(result.suggested));setCurls({});setAxes({});}
      else onDraft(result);
    }catch(e){setError(e instanceof SyntaxError?'Check joint curls, mapping, crop and grip coordinates.':e.message);}
    finally{wait(false);}
  }
  return <details onToggle={e=>{if(e.target.open&&!info&&!pending)request('inspect');}}>
    <summary>Hands and grips</summary>
    <fieldset disabled={pending}>
      <select aria-label="Hand" value={side} onChange={e=>{choose(e.target.value);setInfo(null);request('inspect',e.target.value);}}>
        <option value="left">Left hand</option><option value="right">Right hand</option>
      </select>
      <button onClick={()=>request('inspect')}>Detect finger joints</button>
      {info&&<>
        <p>Joint IDs from base to tip. Use null for an absent segment.</p>
        <textarea rows={4} aria-label="Finger mapping" value={mapping} onChange={e=>map(e.target.value)}/>
        <div className="face-scroll">{info.bones.map(b=><div key={b.id}>{b.id} · {b.name}</div>)}</div>
        <select aria-label="Gesture" value={gesture} onChange={e=>{setGesture(e.target.value);setCurls({});}}>
          {Object.keys(info.gestures).map(n=><option key={n}>{n}</option>)}
        </select>
        {names.map((n,i)=><label key={n}>{n}
          <select aria-label={n+' bend axis'} value={axes[n]||'x'} onChange={e=>setAxes({...axes,[n]:e.target.value})}>
            {['x','-x','y','-y','z','-z'].map(v=><option key={v}>{v}</option>)}
          </select>
          <input aria-label={n+' curl'} type="range" min="0" max="1" step=".01" value={curls[n]??info.gestures[gesture][i]} onChange={e=>setCurls({...curls,[n]:+e.target.value})}/>
        </label>)}
        <select aria-label="Grip target" value={gripId} onChange={e=>target(e.target.value)}>
          <option value="">Free wrist</option>
          {project.objects.filter(o=>o.id!==object.id).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        {gripId&&<><label>Local grip offset<input value={offset} onChange={e=>shift(e.target.value)}/></label><label>Elbow pole<input value={pole} onChange={e=>bend(e.target.value)}/></label></>}
        {gesture==='grip'&&<label>Grip diameter (cm)<input type="number" min=".5" max="20" step=".5" placeholder="Preset" value={diameter} onChange={e=>size(e.target.value)}/></label>}
        <label>Frames to close from open<input type="number" min="0" max={range[1]-range[0]} value={closeFrames} onChange={e=>close(+e.target.value)}/></label>
        <label>Finger spread<input type="range" min="-1" max="1" step=".05" value={spread} onChange={e=>fan(+e.target.value)}/></label>
        <label>Joint overrides, base to tip<textarea value={segments} placeholder='{"index":[0,0.5,1]}' onChange={e=>edit(e.target.value)}/></label>
        <button onClick={()=>request('gesture')}>Draft gesture</button>
        <label><input type="checkbox" checked={swap} onChange={e=>flip(e.target.checked)}/>Swap detected hands</label>
        <label><input type="checkbox" checked={wrist} disabled={!!gripId} onChange={e=>turn(e.target.checked)}/>Track free wrist rotation</label>
        <p>Capture uses the crop and smoothing from body capture. Review missed frames before applying.</p>
        <button disabled={!reference} onClick={()=>request('capture')}>Capture hand motion</button>
      </>}
    </fieldset>
  </details>;
}
