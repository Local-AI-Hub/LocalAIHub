import React,{useState} from 'react';
import captions from '../../electron/shared/editorCaptions.cjs';

const newId=()=>crypto.randomUUID();
export default function CaptionTrack({track,change,frame,fps,total,seek,report,selected,select,mode}){
  const [word,setWord]=useState(1);
  const [outputs,setOutputs]=useState(null);
  const cues=track?.cues||[],index=Math.max(0,cues.findIndex(c=>c.id===selected)),cue=cues[index];
  const next=cues[index+1],style=track?.style||captions.defaults;
  function update(items,appearance=style){
    try{change(captions.validate({id:track?.id||newId(),style:appearance,cues:items}));}
    catch(e){report(e.message);}
  }
  const patch=fields=>update(cues.map(c=>c.id===cue.id?{...c,...fields}:c));
  async function load(file){
    if(!file)return;
    try{
      if(file.size>1048576)throw Error('Choose a caption file under 1 MB.');
      const raw=await file.text();
      const imported=captions.importTrack(/\.json$/i.test(file.name)?JSON.parse(raw):raw,newId);
      update([...cues,...imported.cues]);select(imported.cues[0].id);
    }catch(e){report(e.message);}
  }
  function dragBoundary(e,c,key){
    e.preventDefault();e.stopPropagation();
    const rail=e.currentTarget.parentElement.parentElement.getBoundingClientRect();
    const handle=e.currentTarget;handle.setPointerCapture(e.pointerId);
    const at=event=>Math.max(0,Math.min(total,Math.round((event.clientX-rail.left)*total/rail.width)))/fps;
    handle.onpointermove=event=>{handle.title=at(event).toFixed(3)+' s';handle.style.transform='translateX('+(event.clientX-e.clientX)+'px)';};
    const done=()=>{handle.onpointerup=null;handle.onpointermove=null;handle.onpointercancel=null;handle.style.transform='';};
    handle.onpointercancel=done;
    handle.onpointerup=event=>{
      const time=at(event);done();
      if(key==='start'?time<c.end:time>c.start)update(cues.map(v=>v.id===c.id?{...c,[key]:time}:v));
    };
  }
  const tokens=cue?.text.trim().split(/\s+/)||[];
  const timed=cue?.words?.length===tokens.length&&cue.words.every((w,i)=>w.word.trim()===tokens[i]);
  function split(){
    try{
      const parts=captions.splitCue(cue,word,timed?cue.words[word].start:frame/fps,newId);
      update(cues.flatMap(c=>c.id===cue.id?parts:[c]));select(parts[1].id);
    }catch(e){report(e.message);}
  }
  if(mode==='lane')return <div className="caption-lane relative h-8 overflow-hidden bg-slate-900">{cues.map(c=><div key={c.id} data-selected={selected===c.id} className="absolute h-full border bg-cyan-900 text-xs" style={{left:100*c.start*fps/total+'%',width:100*(c.end-c.start)*fps/total+'%'}}>
      <button className="h-full w-full overflow-hidden" onClick={()=>{select(c.id);setWord(1);seek(Math.ceil(c.start*fps-1e-8));}}>{c.text}</button>
      {['start','end'].map(k=><span key={k} title={'Drag cue '+k} className="absolute inset-y-0 w-1.5 cursor-ew-resize touch-none bg-cyan-400" style={{[k==='start'?'left':'right']:0}} onPointerDown={e=>dragBoundary(e,c,k)}/>)}
    </div>)}</div>;
  return <section className="space-y-2"><div className="flex flex-wrap items-center gap-3"><strong>Captions</strong>
    <label>Import SRT, VTT or Whisper JSON <input type="file" accept=".srt,.vtt,.json" onChange={e=>{load(e.target.files[0]);e.target.value='';}}/></label>
    <button onClick={async()=>{try{const res=await window.localAIHub.listPipelineOutputs();if(!res.ok)throw Error(res.message);
      const rows=(res.data.outputs||res.data).filter(o=>o.artifact?.transcription?.segments?.length);setOutputs(rows);
      if(!rows.length)report('No saved Whisper outputs with timed segments were found.');
    }catch(e){report(e.message);}}}>Browse Whisper outputs</button>
    {!!outputs?.length&&<select aria-label="Import Whisper output" value="" onChange={e=>{try{const source=outputs.find(o=>o.id===e.target.value);const imported=captions.importTrack(source.artifact,newId);update([...cues,...imported.cues]);select(imported.cues[0].id);}catch(err){report(err.message);}}}><option value="">Choose transcript</option>{outputs.map(o=><option key={o.id} value={o.id}>{o.displayName||o.outputPath}</option>)}</select>}
    <button onClick={()=>{const id=newId();update([...cues,{id,start:frame/fps,end:Math.min(total/fps,(frame+Math.round(fps))/fps),text:'Caption'}]);select(id);}}>Add cue</button></div>
    {cue&&<div className="flex flex-wrap items-center gap-3">
      <select aria-label="Caption cue" value={cue.id} onChange={e=>{select(e.target.value);setWord(1);}}>{cues.map(c=><option key={c.id} value={c.id}>{c.start.toFixed(2)} s Â· {c.text.slice(0,45)}</option>)}</select>
      <textarea aria-label="Caption wording" className="store-input" key={cue.id+cue.text} defaultValue={cue.text} onBlur={e=>{if(e.target.value!==cue.text)patch({text:e.target.value});}}/>
      {['start','end'].map(k=><label key={k}>{k} {cue[k].toFixed(3)} s <input type="range" min={k==='start'?0:Math.floor(cue.start*fps)+1} max={k==='end'?Math.max(total,Math.ceil(cue.end*fps-1e-8)):Math.ceil(cue.end*fps-1e-8)-1} value={Math.round(cue[k]*fps)} onChange={e=>patch({[k]:+e.target.value/fps})}/></label>)}
      {tokens.length>1&&<><label>Split before <select value={word} onChange={e=>setWord(+e.target.value)}>{tokens.slice(1).map((v,i)=><option key={i} value={i+1}>{v}</option>)}</select></label>
      <button onClick={split}>{timed?'Split at word timing':'Split at playhead'}</button></>}
      <button disabled={!next} onClick={()=>update(cues.flatMap(c=>c===next?[]:c===cue?[{...c,end:Math.max(c.end,next.end),text:c.text+' '+next.text,words:[...c.words,...next.words]}]:[c]))}>Merge with next</button>
      <button onClick={()=>update(cues.filter(c=>c!==cue))}>Delete cue</button>
      <label>Font <input className="store-input w-28" defaultValue={style.font} key={style.font} onBlur={e=>update(cues,{...style,font:e.target.value})}/></label>
      <label>Size (%) <input type="number" min="1" max="18" value={style.size} onChange={e=>update(cues,{...style,size:+e.target.value})}/></label>
      <input aria-label="Caption color" type="color" value={style.color} onChange={e=>update(cues,{...style,color:e.target.value})}/>
      <select aria-label="Caption position" value={style.position} onChange={e=>update(cues,{...style,position:e.target.value})}>{['top','middle','bottom'].map(x=><option key={x}>{x}</option>)}</select>
    </div>}
  </section>;
}
