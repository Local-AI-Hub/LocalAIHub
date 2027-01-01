import React,{useEffect,useRef,useState} from 'react';
import dialogue from '../../electron/shared/dialogue.cjs';

async function data(promise){
  const result=await promise;
  if(!result.ok)throw Error(result.message);
  return result.data;
}
async function finish(recording){
  const hub=window.localAIHub;
  const active=(await data(hub.getActiveRecording())).recording;
  if(!recording.id||active?.id!==recording.id)throw Error('Recording ended elsewhere. Choose the saved take from Recorder.');
  const saved=(await data(hub.stopRecording())).recording;
  if(saved?.status!=='completed')throw Error('Check the recording in Recorder before importing it.');
  return saved.outputPath||recording.outputPath;
}
const seconds=n=>n.toFixed(3)+' s';
export default function Dialogue({clip,t,at,fps,request,seek,info,prepareRange}){
  const [query,search]=useState(''),[match,select]=useState(null),[partial,limit]=useState(false);
  const [timing,setTiming]=useState('fit');
  const [text,write]=useState(''),[take,setTake]=useState(null),[fade,setFade]=useState(10);
  const [busy,working]=useState(false),[error,report]=useState(''),[review,show]=useState(null);
  const [retime,setRetime]=useState(false),[source,setSource]=useState(''),[mix,setMix]=useState('');
  const [devices,list]=useState([]),[mic,choose]=useState(''),[recording,record]=useState(null);
  const current=useRef(null),mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;if(current.current)finish(current.current).catch(()=>{});};
  },[]);
  const cues=(t.captions?.cues||[]).filter(c=>c.start>=at/fps-.000001&&c.end<=(at+clip.frames)/fps+.000001);
  const matches=dialogue.find(cues,query);
  const cue=cues.find(c=>c.id===match?.cueId);
  const range=partial?match:cue;
  const hub=window.localAIHub;
  const run=async fn=>{
    working(true);report('');
    try{await fn();}catch(e){report(e.message);}finally{working(false);}
  };
  const send=(mode,fields={},filePath)=>request('dialogue',{clipId:clip.id,...filePath&&{filePath},dialogue:{mode,...fields}});
  const pick=async()=> (await data(hub.pickPipelineFile({kind:'audio'})))?.filePath;
  async function load(filePath){
    if(filePath){show(null);setTake({filePath,url:(await info(filePath)).url});}
  }
  function edit(operation){
    const fields={operation,timing:operation==='remove'?'ripple':timing,cueId:cue.id,crossfadeMs:fade,text,retimeWithWhisper:retime,
      ...partial&&{from:match.from,to:match.to}};
    const file=operation==='replace'?take.filePath:undefined;
    run(async()=>{const result=await send('review',fields,file);if(result)show({result,fields,file});});
  }
  function focus(m,words=false){
    select(m);limit(words);setMix('');show(null);setTake(null);
    const c=cues.find(q=>q.id===m.cueId);
    write(words?c.words.slice(m.from,m.to).map(w=>w.word.trim()).join(' '):c.text);
    seek((words?m.start:c.start)*fps);
    run(async()=>setSource((await info(clip.filePath)).url));
  }
  const history=(t.dialogueEdits||[]).filter(e=>e.clipId===clip.id);
  return <details className="w-full rounded border border-white/10 p-2 text-sm" onToggle={e=>{if(recording)e.currentTarget.open=true;}}>
    <summary className="cursor-pointer font-semibold">Transcript and dialogue · {cues.length} lines</summary>
    <p className="my-2">Use Captions to add or import timed lines for this speaker. Edits move later narration on this track and all later captions. Picture and music stay in place.</p>
    {recording&&<button disabled={busy} className="text-red-300" onClick={()=>run(async()=>{
      const file=await finish(recording);current.current=null;record(null);await load(file);
    })}>● Recording · Stop and use take</button>}
    <fieldset disabled={busy||!!recording} className="flex min-w-0 flex-col gap-2" onChange={()=>show(null)}>
      <div className="flex flex-wrap gap-2">
        <input type="search" placeholder="Find a spoken phrase" value={query} onChange={e=>{search(e.target.value);select(null);}}/>
        <button onClick={()=>run(async()=>{
          if(!cues.length||window.confirm('Replace the captions inside this clip with a Whisper transcript?')){
            if(await send('transcribe')){select(null);search('');}
          }
        })}>Transcribe clip with Whisper</button>
      </div>
      <div className="max-h-48 overflow-auto">{matches.map((m,i)=><button key={i}
        className={'block w-full p-1 text-left '+(match?.cueId===m.cueId&&match?.start===m.start?'bg-sky-700/50':'hover:bg-white/10')}
        onClick={()=>focus(m,m.from!=null)}>{seconds(m.start)} · {m.text}</button>)}
        {!matches.length&&query&&'No matches in this clip.'}</div>
      {cue&&<>
        {match.from!=null&&<label><input type="checkbox" checked={partial} onChange={e=>focus(match,e.target.checked)}/> Edit matching words only</label>}
        <div>Original · {seconds(range.start)} – {seconds(range.end)}</div>
        {source&&<audio controls className="w-full" src={source+'#t='+(range.start+(clip.inFrame-at)/fps)+','+(range.end+(clip.inFrame-at)/fps)}/>}
        <button onClick={()=>run(async()=>{
          const startFrame=Math.floor(range.start*fps);
          const res=await prepareRange({startFrame,endFrame:Math.min(Math.ceil(range.end*fps),startFrame+Math.floor(30*fps))});
          setMix(res.url);
        })}>Audition mix · up to 30 s</button>
        {mix&&<video controls src={mix} className="max-h-48"/>}
        <div className="flex flex-wrap items-center gap-2">
          <label>Crossfade (ms) <input className="w-20" type="number" min="0" max="500" value={fade} onChange={e=>{show(null);setFade(Number(e.target.value))}}/></label>
          <button onClick={()=>edit('remove')}>Review cut</button>
        </div>
        <label>Replacement line<textarea className="w-full" value={text} onChange={e=>{show(null);write(e.target.value)}}/></label>
        <div className="flex flex-wrap gap-2">
          <button onClick={()=>run(async()=>load(await pick()))}>Choose audio</button>
          {!devices.length?<button onClick={()=>run(async()=>{
            const m=(await data(hub.listRecordingDevices(false))).microphones;
            if(!m.length)throw Error('No microphone found.');
            list(m);choose(m[0].id);
          })}>Find microphone</button>:<>
            <select aria-label="Microphone" value={mic} onChange={e=>choose(e.target.value)}>{devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select>
            <button onClick={()=>run(async()=>{
              const r=(await data(hub.startRecording({mode:'microphone',microphoneId:mic,systemAudio:false}))).recording;
              if(!mounted.current)return finish(r);
              current.current=r;record(r);
            })}>Record line</button>
          </>}
          <button onClick={()=>run(async()=>{
            const file=await pick();
            if(file&&window.confirm('Do you have permission to use this reference voice to generate the line with Chatterbox?')){
              const out=await send('generate',{cueId:cue.id,text,consent:true},file);await load(out?.filePath);
            }
          })}>Generate from voice reference…</button>
        </div>
        {take&&<>
          <audio controls src={take.url} className="w-full"/>
          <label><input type="checkbox" checked={retime} onChange={e=>{show(null);setRetime(e.target.checked)}}/> Use Whisper captions for this take instead of the entered line</label>
          <label>Take timing<select value={timing} onChange={e=>{show(null);setTiming(e.target.value)}}><option value="fit">Fit slot (preserve cuts and later sync)</option><option value="ripple">Ripple narration and captions</option></select></label>
          <button onClick={()=>edit('replace')}>Review replacement</button>
        </>}
        {review&&<div className="rounded bg-white/5 p-2">
          <p>{review.result.before} → {review.result.after||'Cut'}</p>
          <p>{seconds(review.result.sourceSeconds)} → {seconds(review.result.replacementSeconds)} · {review.result.crossfadeMs} ms fade · Net {seconds(review.result.delta)} · {review.result.moveFrames} frames</p>
          <p>Picture, markers and other tracks stay fixed. {review.result.recordingSeconds>0&&('Recording '+seconds(review.result.recordingSeconds)+'. ')} {review.result.timing} at {review.result.tempo.toFixed(3)}x. {review.result.narrationChanges.length} later clips move. {review.result.cueCount} cue changes. {review.result.whisperOnApply?'Whisper will recalculate replacement cues on apply.':''}</p>
          <details><summary>Timing changes (first 100 cues)</summary>
            {review.result.narrationChanges.map(p=><div key={p.id}>Narration frame {p.from} to {p.to}</div>)}
            {review.result.cueChanges.map(q=><div key={q.id}>{q.from?.map(seconds).join(' - ')||'New'} to {q.to?.map(seconds).join(' - ')||'Removed'}</div>)}
          </details>
          {review.result.extendsPicture&&<p>Narration extends beyond the main picture.</p>}
          {clip.takes&&<p>This creates a new source. Undo to return to the previous take list.</p>}
          <button onClick={()=>run(async()=>{if(await send('apply',review.fields,review.file))show(null);})}>Apply edit</button>
          <button onClick={()=>show(null)}>Cancel</button>
        </div>}
      </>}
    </fieldset>
    {busy&&<p role="status">Working…</p>}{error&&<p role="alert">{error}</p>}
    {!!history.length&&<details><summary>Edit history · {history.length}</summary>{history.map((e,i)=><p key={i}>{seconds(e.start)} · {e.before} → {e.after||'Cut'} · {seconds(e.delta)}</p>)}</details>}
  </details>;
}
