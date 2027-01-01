import React,{useState} from 'react';
import timeline from '../../electron/shared/editorTimeline.cjs';
import {DataField} from './FinishingStack';
const id=()=>crypto.randomUUID();

export default function ProductionControls({t,frame,project,clip,track,change,interview,grading,precision}){
  const [error,report]=useState(''),[projects,list]=useState([]),[frames,length]=useState(24);
  const [tracks,choose]=useState([]),[delta,shift]=useState(1),[name,label]=useState('Look 1'),[ref,reference]=useState(0);
  const [cameras,pick]=useState([]),[recorder,record]=useState(''),[codes,setCodes]=useState(''),[plan,review]=useState(null);
  const {library=[],adjustmentClips=[],subtitleTracks=[]}=t;
  const title=track.kind==='title',picture=clip&&!clip.gap&&['picture','overlay','visual'].includes(track.kind);
  const media=project.media||[];
  function update(fields){
    try{change(timeline.validate({...t,...fields}));report('');}catch(e){report(e.message);}
  }
  function patch(fields){
    if(track.locked)return report('Unlock the selected track first.');
    update({tracks:t.tracks.map(tr=>tr===track?{...tr,clips:tr.clips.map(c=>c.id===clip.id?{...c,...fields}:c)}:tr)});
  }
  async function run(fn){report('');try{await fn();}catch(e){report(e.message);}}
  function check(ids,set,v,text){
    return <label key={v}><input type="checkbox" checked={ids.includes(v)} onChange={()=>set(ids.includes(v)?ids.filter(x=>x!==v):[...ids,v])}/>{text}</label>;
  }
  function align(method){
    review(null);
    run(async()=>review({t,result:await interview({action:'alignMany',cameras,recorder,method,...(codes?{codes:codes.split(',').map(s=>s.trim())}:{})})}));
  }
  return <>
    <details><summary>Live sequences and track editing</summary>
      <label>OTIO start time in frames<input type="number" min="0" defaultValue={t.startTimecode||0} onBlur={e=>update({startTimecode:+e.target.value})}/></label>
      <DataField label="Multichannel WAV stereo bus order" value={t.busPairs||['dialogue','music','effects']} change={busPairs=>update({busPairs})}/>
      <label>Length in frames <input type="number" min="1" value={frames} onChange={e=>length(+e.target.value)}/></label>
      <button onClick={()=>run(async()=>list((await interview({action:'projects'})).filter(v=>v.type==='sceneEditor'&&!v.draft&&v.id!==project.id)))}>Find saved sequences</button>
      {projects.map(p=><button key={p.id} onClick={()=>update({tracks:[...t.tracks,{kind:'picture',name:p.name.slice(0,40),id:id(),clips:[{id:id(),at:frame,inFrame:0,frames,nestedId:p.id}]}]})}>Place {p.name} at {frame}</button>)}
      <p>Edit the child in its own project. Playback uses its latest saved project revision.</p>
      {t.tracks.slice(1).map((tr,i)=>check(tracks,choose,tr.id,(i+1)+' '+(tr.name||tr.kind)))}
      <label>Offset in frames <input type="number" value={delta} onChange={e=>shift(+e.target.value)}/></label>
      <button onClick={()=>run(()=>precision({kind:'shiftTracks',frame,delta,trackIds:tracks}))}>Shift starts and angle cuts from {frame}</button>
      <button onClick={()=>update({adjustmentClips:[...adjustmentClips,{at:frame,frames,id:id(),grade:clip?.grade||{gain:[0,0,0]}}]})}>Add adjustment from selected grade</button>
      <DataField value={adjustmentClips} label="Adjustment clips in render order" change={adjustmentClips=>update({adjustmentClips})}/>
    </details>
    <details><summary>Camera group alignment</summary>
      <select aria-label="Recorder" value={recorder} onChange={e=>{record(e.target.value);review(null);}}><option value="">Select continuous recorder</option>
        {media.filter(m=>m.kind==='audio'&&!m.missing).map(m=><option key={m.id} value={m.id}>{m.name||m.filePath}</option>)}</select>
      {media.filter(m=>m.kind==='video'&&!m.missing).map(m=>check(cameras,v=>{pick(v);review(null);},m.id,m.name||m.filePath))}
      <label>Timecode overrides, recorder then cameras in selection order<input value={codes} placeholder="00:00:00:00, …" onChange={e=>{setCodes(e.target.value);review(null);}}/></label>
      <button onClick={()=>align('waveform')}>Analyze waveform and drift</button><button onClick={()=>align('timecode')}>Read timecodes</button>
      {plan?.result?.cameras.map((v,i)=><p key={i}>{media.find(m=>m.id===cameras[i])?.filePath} · {v.offset} frames · {v.reliable?'matched':'uncertain'} {v.confidence!=null?v.confidence+'%':''} · {v.driftAccepted?v.ppm+' ppm, residual '+v.maxErrorMs.toFixed(2)+' ms':'fixed speed'}</p>)}
      {!!plan?.result?.tracks.length&&<button disabled={plan.t!==t&&JSON.stringify(plan.t)!==JSON.stringify(t)} onClick={()=>{update({autoLength:true,tracks:t.tracks.concat(plan.result.tracks)});review(null);}}>Add at start with automatic length and camera audio muted</button>}
    </details>
    <details><summary>Subtitle languages and cue formatting</summary>
      <p>Use the captions lane to edit the primary track. Each cue accepts speaker and style overrides. Set burn or sidecar to false to exclude a language.</p>
      {t.captions&&<>
        <button onClick={()=>update({subtitleTracks:[...subtitleTracks,{...t.captions,id:id(),cues:t.captions.cues.map(v=>({...v,id:id()}))}]})}>Duplicate primary for translation</button>
        <DataField label="Primary language, style and cues" value={t.captions} change={captions=>update({captions})}/>
      </>}
      {subtitleTracks.map((s,i)=><button key={s.id} onClick={()=>update({captions:s,subtitleTracks:subtitleTracks.map(v=>v===s?t.captions:v).filter(Boolean)})}>Make {s.language||i+1} primary</button>)}
      <DataField label="Additional tracks" value={subtitleTracks} change={subtitleTracks=>update({subtitleTracks})}/>
    </details>
    <details><summary>Looks, titles and clip routing</summary>
      <input aria-label="Preset name" value={name} onChange={e=>label(e.target.value)}/>
      {clip&&(title||clip.grade)&&<button onClick={()=>update({library:[...library,title?{name,id:id(),title:{...clip,at:0,syncId:undefined}}:{name,grade:clip.grade}]})}>Save selected {title?'title':'grade'}</button>}
      {library.map((v,i)=><div key={i}><button disabled={!clip||(v.grade?!picture:!title)} onClick={()=>{
        if(v.grade)return patch({grade:v.grade});
        const {text,color,fontSize,design,keys}=v.title;patch({text,color,fontSize,design,keys});
      }}>Apply {v.name}</button><button onClick={()=>update({library:library.filter(x=>x!==v)})}>Remove</button></div>)}
      {clip&&title&&<DataField label="Title box and font" value={clip.design||{font:'Arial',box:'#000000',opacity:.6,padding:1}} change={design=>patch({design})}/>}
      {picture&&<>
        <label>Reference frame<input type="number" min="0" value={ref} onChange={e=>reference(+e.target.value)}/></label>
        <button onClick={()=>run(async()=>{
          const r=await grading({action:'match',frame,referenceFrame:ref});
          const gain=r.gain.map((x,i)=>Math.max(-1,Math.min(1,x+(clip.grade?.gain?.[i]||0))));
          if(window.confirm('Apply RGB gains in stops '+gain.map(v=>v.toFixed(3)).join(', ')+' to this clip?'))patch({grade:{...clip.grade,gain}});
        })}>Match playhead to reference</button>
        <DataField label="Lens and scan skew" value={clip.fx?.lens||{radial:0,skew:0,crop:1}} change={lens=>patch({fx:{...clip.fx,lens}})}/>
        {track.kind!=='visual'&&<select aria-label="Blend mode" value={clip.fx?.blend||''} onChange={e=>patch({fx:{...clip.fx,blend:e.target.value||undefined}})}><option value="">Normal</option>{['multiply','screen','addition','difference'].map(v=><option key={v}>{v}</option>)}</select>}
      </>}
      {clip&&!clip.gap&&!timeline.layerTrack(track.kind)&&<DataField label="Source L/R channels [0,1] or null for automatic" value={clip.channels||null} change={channels=>patch({channels})}/>}
    </details>
    {error&&<p role="alert">{error}</p>}
  </>;
}
