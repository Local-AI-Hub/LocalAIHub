import React,{useEffect,useState} from 'react';

export function FaceDirector({project,object,mapping,setMapping,query,onDraft,setError,voice,offset,cues,setCues,range,
  reload,targetId,x,y,crop,smoothing}){
  const [frame,end]=range;
  const [rig,inspect]=useState(),[channel,select]=useState('jawOpen'),[bone,joint]=useState(''),[angles,rotate]=useState([20,0,0]);
  const [morph,shape]=useState(''),[gain,amplify]=useState(1),[threshold,trigger]=useState(0);
  const [lead,anticipate]=useState(1),[model,choose]=useState('base'),[timing,setTiming]=useState('');
  const [emotion,feel]=useState('warm'),[response,react]=useState('focused'),[mix,blend]=useState(.65);
  const [listener,listen]=useState(''),[lines,write]=useState('[]'),[status,report]=useState(''),[busy,wait]=useState(false);
  useEffect(()=>setTiming(''),[frame,end,voice,offset]);
  useEffect(()=>setCues([]),[offset]);
  const map=()=>JSON.parse(mapping.trim()||'{}');
  const audio=voice?{filePath:voice.filePath,inSeconds:offset}:{};
  function speech(){
    if(!timing.trim())return cues.length?{cues}:audio;
    const rows=JSON.parse(timing);
    if(!Array.isArray(rows)||!rows.length)throw Error('Enter a list of timed words or phonemes.');
    return rows[0]?.phone?{phonemes:rows,lead}:{words:rows,lead};
  }
  async function run(action){
    wait(true);setError('');report('');
    try{
      if(action==='queue'){
        const list=JSON.parse(lines);
        list.push({speaker:object.id,listener:listener||undefined,frame,end,emotion,response,...speech()});
        write(JSON.stringify(list,null,2));return;
      }
      const batch=['previewDialogue','dialogue'].includes(action);
      const args=batch?{lines:JSON.parse(lines)}:action==='recognize'?{...audio,model,lead}:
        ['controls','bind'].includes(action)?{expressionMap:map()}:
        {expressionMap:map(),...speech(),emotion,x,y,targetId:targetId||undefined,
          ...(action==='combine'?{captureMix:mix,smoothing,crop:crop.trim()?JSON.parse(crop):undefined}:{})};
      const result=await query(action,args);
      if(result.words)setTiming(JSON.stringify(result.words,null,2));
      if(result.cues)setCues(result.cues);
      if(result.plan)onDraft(result);
      if(action==='controls')inspect(result);
      if(action==='bind'||action==='dialogue')await reload();
      if(result.summary)report((action==='dialogue'?'Applied':'Preview')+' · '+result.summary.map(s=>s.objectId+' '+s.start+'–'+s.end+(s.unmapped.length?' missing '+s.unmapped.join(', '):'')).join(' / '));
      else if(result.missing?.length)report('Missing face samples at '+result.missing.slice(0,20).join(', '));
      else if(action==='bind')report('Saved bindings on this character.');
    }catch(e){setError(e instanceof SyntaxError?'Check the JSON in mappings, timing, crop or turns.':e.message);}
    finally{wait(false);}
  }
  function assign(value,add=false){
    try{
      const current=map(),prior=current[channel];
      setMapping(JSON.stringify({...current,[channel]:add&&prior?[...[prior].flat(),value]:value},null,2));
    }catch{setError('Check the facial mapping JSON.');}
  }
  const mood=(label,value,set)=><label>{label}<select value={value} onChange={e=>set(e.target.value)}>
    {['neutral','warm','focused','concerned','surprised'].map(n=><option key={n}>{n}</option>)}</select></label>;
  return <fieldset disabled={busy}>
    <details><summary>Face rig and secondary controls</summary>
      <button onClick={()=>run('controls')}>Inspect controls</button>
      {rig&&<>
        <p>Review suggested axes before saving. Add destinations for detail shapes or separate teeth. Child bones inherit jaw motion.</p>
        <button onClick={()=>setMapping(JSON.stringify({...rig.suggestions,...rig.saved},null,2))}>Load suggestions with saved overrides</button>
        <label>Control<input list="face-channels" value={channel} onChange={e=>select(e.target.value)}/></label>
        <datalist id="face-channels">{[...new Set([...Object.keys(rig.suggestions),...rig.morphs,'jawOpen','lowerTeeth','tongueUp','tongueOut','browInnerUp','wrinkleBrow','headYaw','headPitch','neckYaw','neckPitch'])].map(n=><option key={n}>{n}</option>)}</datalist>
        <select aria-label="Assign morph" value={morph} onChange={e=>shape(e.target.value)}><option value="" disabled>Assign morph</option>{rig.morphs.map(n=><option key={n}>{n}</option>)}</select>
        <label>Morph gain<input type="number" min="0" max="3" step=".05" value={gain} onChange={e=>amplify(+e.target.value)}/></label>
        <label>Activation threshold<input type="number" min="0" max=".99" step=".05" value={threshold} onChange={e=>trigger(+e.target.value)}/></label>
        <button disabled={!morph} onClick={()=>assign({morph,gain,threshold})}>Assign morph</button>
        <button disabled={!morph} onClick={()=>assign({morph,gain,threshold},true)}>Add detail morph</button>
        <select aria-label="Facial joint" value={bone} onChange={e=>joint(e.target.value)}><option value="">Choose joint</option>{rig.bones.map(b=><option value={b.id} key={b.id}>{b.id} · {b.name}</option>)}</select>
        {angles.map((v,i)=><label key={i}>{'XYZ'[i]} degrees<input type="number" min="-180" max="180" value={v} onChange={e=>rotate(angles.map((a,j)=>i===j?+e.target.value:a))}/></label>)}
        <button disabled={!bone} onClick={()=>assign({bone:+bone,degrees:angles})}>Assign bone</button>
        <button disabled={!bone} onClick={()=>assign({bone:+bone,degrees:angles},true)}>Add bone</button>
        <button onClick={()=>assign(null)}>Disable control</button>
      </>}
      <button onClick={()=>run('bind')}>Save mapping on character</button>
    </details>
    <details><summary>Speech timing and performance</summary>
      <p>Choose dialogue below or use the linked video for combined capture. Recognition uses a cached English Whisper model. Estimated sounds can be corrected below.</p>
      <select aria-label="Whisper model" value={model} onChange={e=>choose(e.target.value)}>{['tiny','base','small'].map(n=><option key={n}>{n}</option>)}</select>
      <label>Lead frames<input type="number" min="-12" max="12" value={lead} onChange={e=>anticipate(+e.target.value)}/></label>
      <button disabled={!voice} onClick={()=>run('recognize')}>Recognize selected audio</button>
      <textarea aria-label="Timed words or phonemes" rows={4} value={timing} onChange={e=>setTiming(e.target.value)} placeholder='[{"phone":"TH","frame":0},{"phone":"AH","frame":2}]'/>
      <p>Word seconds start at audio in. Phoneme frames use scene time. Clear timing to use edited cues, then clear cues to use audio.</p>
      <button onClick={()=>setTiming('')}>Clear timing</button><button onClick={()=>setCues([])}>Clear cues</button>
      <button disabled={!timing.trim()} onClick={()=>run('speech')}>Draft timed speech</button>
      {mood('Emotion',emotion,feel)}
      <p>Uses the target and offsets under Blinks and gaze. Combined capture uses the crop and smoothing under Body and face capture.</p>
      <label>Capture mix {mix}<input type="range" min="0" max="1" step=".05" value={mix} onChange={e=>blend(+e.target.value)}/></label>
      <button onClick={()=>run('perform')}>Draft coordinated performance</button>
      <button disabled={!project.reference} onClick={()=>run('combine')}>Draft voice and face</button>
    </details>
    <details><summary>Direct dialogue</summary>
      <p>Queue the current range and speech timing. Change speaker IDs and ranges in the list for replies. Save each character’s mapping first.</p>
      <p>{project.objects.filter(o=>['asset','skeleton'].includes(o.type)&&o.clip===-1).map(o=>o.name+' ('+o.id+')').join(' · ')}</p>
      <label>Listener<select value={listener} onChange={e=>listen(e.target.value)}><option value="">None</option>{project.objects.filter(o=>o.id!==object.id&&['asset','skeleton'].includes(o.type)&&o.clip===-1).map(o=><option value={o.id} key={o.id}>{o.name}</option>)}</select></label>
      {mood('Speaker',emotion,feel)}{mood('Response',response,react)}
      <button onClick={()=>run('queue')}>Queue turn</button>
      <textarea aria-label="Dialogue turns" rows={7} value={lines} onChange={e=>write(e.target.value)}/>
      <button onClick={()=>run('previewDialogue')}>Check turns</button>
      <button onClick={()=>run('dialogue')}>Apply turns together</button>
    </details>
    <p role="status">{busy?'Processing locally…':status}</p>
  </fieldset>;
}
