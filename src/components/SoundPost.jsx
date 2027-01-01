import React,{useState} from 'react';
import {DataField} from './FinishingStack';
import sound from '../../electron/shared/editorSound.cjs';

const groups=[['Stereo balance',['pan','Left / right']],
  ['Noise gate',['gate','Threshold dB']],['Low-pass',['lowpass','Cutoff Hz']],['Stereo width',['width','Width']],
  ['High-pass',['highpass','Cutoff Hz']],['Remove hum',['hum','Mains Hz']],
  ['Spectral denoise',['noise','Reduction dB'],['floor','Noise floor dB']],
  ['Equalizer',['bass','Low shelf dB'],['mid','Mid dB'],['frequency','Center Hz'],['treble','High shelf dB']],
  ['De-esser',['deess','Intensity %']],
  ['Compressor',['threshold','Threshold dB'],['ratio','Ratio'],['attack','Attack ms'],['release','Release ms']]
];
export function Inserts({value={},patch}){
  const change=next=>patch({sound:Object.keys(next).length?next:undefined});
  return <details className="w-full"><summary>Sound processing {value.bypass?'(bypassed)':''}</summary>
    <label><input type="checkbox" checked={!!value.bypass} onChange={e=>change({...value,bypass:e.target.checked})}/> Bypass all inserts</label>
    {groups.map(([name,...params])=>{
      const enabled=params.some(([k])=>value[k]!=null);
      return <div key={name} className="py-1"><label><input type="checkbox" checked={enabled} onChange={()=>{
        const next={...value};
        for(const [k] of params)if(enabled)delete next[k];else next[k]=sound.controls[k][2];
        change(next);
      }}/> {name}</label>
      {enabled&&params.map(([k,label])=>{
        const [min,max,initial]=sound.controls[k],v=value[k]??initial;
        return <label className="flex items-center justify-between gap-2" key={k}>{label}
          <input type="range" min={min} max={max} step={['width','pan'].includes(k)?.01:k==='hum'?10:k==='ratio'?0.5:1} value={v}
            onChange={e=>change({...value,[k]:+e.target.value})}/><output>{v}</output></label>;
      })}</div>;
    })}
    <button onClick={()=>change({})}>Reset processing</button>
  </details>;
}
export function Routing({track,patch,buses}){
  return <><label>Output bus <select value={sound.route(track)} onChange={e=>patch({bus:e.target.value})}>
    {sound.names(buses).map(name=><option key={name}>{name}</option>)}</select></label>
    {sound.names(buses).filter(b=>b!==sound.route(track)).map(b=><label key={b}>Send to {b}
      <input type="range" min="0" max="2" step=".01" value={track.sends?.[b]??0} onChange={e=>patch({sends:{...track.sends,[b]:+e.target.value}})}/>{track.sends?.[b]??0}
    </label>)}
    <Inserts value={track.sound} patch={patch}/></>;
}
export function BusMixer({value={},onChange}){
  const [name,setName]=useState("aux_voice");
  return <details><summary>Sound buses</summary>
    <input aria-label="Bus name" value={name} onChange={e=>setName(e.target.value)}/>
    <button onClick={()=>{
      if(name)try{const next={...value,[name]:value[name]||{}};onChange(sound.busMix(next));}catch(e){window.alert(e.message);}
    }}>Add bus</button>
    {sound.names(value).map(name=>{
      const bus=value[name]||{};
      const update=fields=>onChange({...value,[name]:{...bus,...fields}});
      return <fieldset key={name}><legend>{name}</legend><Inserts value={bus.sound} patch={update}/>
        <DataField label='Automation at 48 kHz [{ "sample":0, "gain":1 }]' value={bus.automation||[]} change={automation=>{sound.busMix({[name]:{automation}});update({automation});}}/>
        <label>Level <input type="range" min="0" max="4" step=".01" value={bus.volume??1} onChange={e=>update({volume:+e.target.value})}/> {Math.round((bus.volume??1)*100)}%</label>
        {['mute','solo'].map(k=><label key={k}><input type="checkbox" checked={!!bus[k]} onChange={e=>update({[k]:e.target.checked})}/> {k}</label>)}
      </fieldset>;
    })}
    <p>Music ducking follows narration tracks before bus mute and solo. Export sound stems to hear each bus after its fader and before master limiting.</p>
  </details>;
}
export function RepairTake({clip,copy,source,info,fps}){
  const [pending,setPending]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [selection,setSelection]=useState(false),[start,setStart]=useState(0),[end,setEnd]=useState(clip.frames);
  const [working,setWorking]=useState('');
  const range=selection&&!clip.loop?{startFrame:start,endFrame:end}:undefined;
  const fields={clipId:clip.id,...(range?{repairRange:range}:{})};
  const lo=range?start:0,hi=range?end:clip.frames;
  const heights=Array.from({length:180},(_,i)=>{
    const pos=(clip.inFrame+i*clip.frames/180)/fps/(source?.durationSeconds||1);
    return Math.max(1,Math.sqrt(source?.peaks?.[Math.floor(pos*(source.peaks?.length||0))]||0)*29);
  });
  async function run(fn){
    setError('');setBusy(true);
    try{await fn();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function choose(saved){
    setPending(null);
    let filePath=saved;
    if(!filePath){
      const picked=await window.localAIHub.pickPipelineFile({kind:'audio'});
      if(!picked.ok)throw Error(picked.message);
      filePath=picked.data?.filePath;
      if(!filePath)return;
    }
    const args={...(saved?{clipId:clip.id}:fields),filePath};
    const review=await copy('reviewAudioTake',args);
    if(review)setPending({args,review,url:(await info(filePath)).url});
  }
  const description=s=>s.rate+' Hz, '+s.channels+' ch, '+s.samples+' samples';
  const r=pending?.review;
  if(!copy)return null;
  return <details className="w-full"><summary>Waveform restoration and takes</summary>
    <fieldset disabled={busy||!!pending} className="min-w-0 w-full">
      <p>Audacity opens a separate WAV. Export the repair as a new WAV with the same sample rate and channels.</p>
      <label>Working copy <select value={range?'range':'full'} onChange={e=>setSelection(e.target.value==='range')}>
        <option value="full">Full source with handles</option>
        {!clip.loop&&<option value="range">Clip or selected frames</option>}
      </select></label>
      <svg viewBox="0 0 180 60" className="w-full bg-slate-950" aria-label="Clip waveform">
        <rect x={180*lo/clip.frames} width={180*(hi-lo)/clip.frames} height="60" fill="#164e63"/>
        {heights.map((h,i)=><path key={i} d={'M'+i+' '+(30-h)+'v'+2*h} stroke="#67e8f9" strokeWidth=".8"/>)}
      </svg>
      {range&&<>
        <label>First frame - {start}<input type="range" min="0" max={end-1} value={start} onChange={e=>setStart(+e.target.value)}/></label>
        <label>End, exclusive - {end}<input type="range" min={start+1} max={clip.frames} value={end} onChange={e=>setEnd(+e.target.value)}/></label>
        <p>{((end-start)/fps).toFixed(4)} s. The edited selection must keep its exact sample count. Audio outside it is retained.</p>
      </>}
      {source?.url&&<audio key={lo+'-'+hi} className="w-full" controls preload="metadata" src={source.url+'#t='+(clip.inFrame+lo)/fps+','+(clip.inFrame+hi)/fps}/>}
      <button onClick={()=>run(async()=>{
        const result=await copy('exportRepairCopy',{...fields,openInAudacity:true});
        if(result?.filePath)setWorking(result.filePath);
      })}>Open copy in Audacity</button>
      <button onClick={()=>run(()=>copy('exportRepairCopy',fields))}>Export working WAV</button>
      {working&&<p className="break-all">{working}</p>}
      <button onClick={()=>run(()=>choose())}>Import repaired {range?'selection':'take'}</button>
      {(clip.takes||[]).map(t=><button key={t.filePath} title={t.filePath} onClick={()=>run(()=>choose(t.filePath))}>Review {t.filePath.split(/[\\/]/).pop()}</button>)}
    </fieldset>
    {r&&<div>
      <p>Expected {description({...r.placement.source,samples:r.expected})}</p>
      <p>Selected {description(r.edited)}</p>
      <p>Length change {(r.deltaSeconds*1000).toFixed(3)} ms. Timeline placement and trim stay fixed.</p>
      <audio className="w-full" src={pending.url} controls preload="metadata"/>
      {r.issue&&<p role="alert">{r.issue}</p>}
      <button disabled={busy||!!r.issue} onClick={()=>run(()=>copy('importAudioTake',pending.args))}>Use selected take</button>
      <button disabled={busy} onClick={()=>setPending(null)}>Cancel</button>
    </div>}
    {busy&&<p>Preparing audio...</p>}{error&&<p role="alert">{error}</p>}
  </details>;
}
