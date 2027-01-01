import IntegerField from './IntegerField';
import React,{useEffect,useRef,useState} from 'react';

export function Audition({frame,length,fps,quality,prepare,pause,report,revision}){
  const [start,setStart]=useState(null),[end,setEnd]=useState(null),[loading,setLoading]=useState(false),[result,setResult]=useState(null);
  const dialog=useRef(null),player=useRef(null),latest=useRef(revision);
  latest.current=revision;
  useEffect(()=>{
    if(!result||!player.current||!dialog.current?.open)return;
    player.current.currentTime=0;player.current.play().catch(()=>{});
  },[result]);
  const first=start??Math.max(0,frame-Math.round(fps)),last=end??Math.min(length,frame+Math.round(fps)+1);
  const valid=first>=0&&last<=length&&last>first&&last-first<=30*fps;
  async function play(){
    pause();setLoading(true);
    try{
      const res=await prepare({startFrame:first,endFrame:last,size:quality});
      if(latest.current!==res.revision&&latest.current!==revision)return;
      setResult(res);dialog.current?.showModal();
    }catch(e){report(e.message);}finally{setLoading(false);}
  }
  return <><details className="editor-project-menu"><summary>Audition range</summary><div className="editor-popover audition-menu">
    <label>From frame<input type="number" min="0" max={length-1} value={first} onChange={e=>setStart(+e.target.value)}/></label>
    <button onClick={()=>setStart(frame)}>Mark in at playhead</button>
    <label>To frame (exclusive)<input type="number" min="1" max={length} value={last} onChange={e=>setEnd(+e.target.value)}/></label>
    <button onClick={()=>setEnd(frame+1)}>Mark out after playhead</button>
    <button onClick={()=>{setStart(null);setEnd(null);}}>Around playhead</button>
    <button disabled={!valid||loading} onClick={play}>{loading?'Preparing range…':'Play mixed range'}</button>
    {!valid&&<small>Select up to 30 seconds inside the timeline.</small>}
  </div></details><dialog ref={dialog} className="audition-dialog" onClose={()=>player.current?.pause()}>
    {result&&<><header><strong>Frames {result.startFrame}–{result.endFrame-1}</strong><button onClick={()=>dialog.current.close()}>Close</button></header>
    <video controls autoPlay ref={player} key={result.url+':'+result.revision} src={result.url} onLoadedMetadata={e=>e.currentTarget.play().catch(()=>{})}/>
    <svg aria-label="Mixed stereo peak waveform" viewBox="0 0 256 48" preserveAspectRatio="none">{result.waveform.map((v,i)=><rect key={i} x={256*i/result.waveform.length} y={24-24*Math.min(1,v)} width={256/result.waveform.length} height={48*Math.min(1,v)} fill="currentColor"/>)}</svg>
    {result.channelPeakDbfs&&<p>L/R peak {result.channelPeakDbfs.join(' / ')} dBFS · RMS {result.channelRmsDbfs.join(' / ')} dBFS · correlation {result.correlation??'—'}</p>}
    <p>Peak {result.samplePeakDbfs??'−∞'} dBFS · True peak {result.truePeakDbtp??'−∞'} dBTP · Loudness {result.integratedLufs??'unmeasurable'} LUFS</p>
    <p>{result.clippedSamples} clipped output samples · {result.preLimiterOverloadSamples} samples at or above full scale before limiting</p></>}
  </dialog></>;
}
export function CameraSync({t,frame,apply}){
  const [marks,setMarks]=useState({});
  const angles=t.tracks.filter(tr=>tr.kind==='picture');
  if(angles.length<2)return null;
  const selected=angles.map(tr=>marks[tr.id]).filter(Boolean);
  return <details className="editor-project-menu"><summary>Camera sync</summary><div className="editor-popover">
    <small>Park on the same event in each angle and mark it. Choose a common timeline frame before aligning.</small>
    {angles.map(tr=>{
      const c=tr.clips.findLast(x=>x.at<=frame&&frame<x.at+x.frames);
      return <div key={tr.id}>
        <button disabled={!c||tr.locked} onClick={()=>setMarks({...marks,[tr.id]:{id:c.id,sourceFrame:c.inFrame+frame-c.at}})}>Mark {tr.name||tr.id.slice(0,6)} {marks[tr.id]?.sourceFrame}</button>
        <button disabled={!c||tr.locked} onClick={()=>apply({kind:'switchCamera',trackId:tr.id,frame})}>Cut here</button>
      </div>;
    })}
    <button disabled={selected.length<2} onClick={()=>apply({kind:'syncCameras',frame,marks:selected})}>Align at frame {frame}</button>
    <button onClick={()=>setMarks({})}>Reset marks</button>
  </div></details>;
}
export function PictureEdit({t,project,frame,apply,locked}){
  const [target,setTarget]=useState('');
  const lane=t.tracks.find(tr=>tr.id===target)||t.tracks[0];
  locked=lane.locked;
  const [length,setLength]=useState(1),[source,setSource]=useState(''),[sourceIn,setSourceIn]=useState(0);
  const media=project.media?.filter(a=>!a.missing&&a.kind!=='audio'&&!(project.blankCanvas&&a.id===project.asset.id))||[];
  const edit=kind=>apply({kind,trackId:lane.id,frame,frames:length,assetId:source,inFrame:kind==='insertGap'?0:sourceIn});
  return <details className="editor-project-menu"><summary>Picture edit</summary><div className="editor-popover">
    <label>Destination<select value={lane.id} onChange={e=>setTarget(e.target.value)}>{t.tracks.filter(tr=>['picture','visual'].includes(tr.kind)).map(tr=><option key={tr.id} value={tr.id}>{tr.name||tr.kind}</option>)}</select></label>
    <label>Source<select value={source} onChange={e=>setSource(e.target.value)}><option value="">Choose media</option>{media.map(a=><option key={a.id} value={a.id}>{a.filePath.split(/[\\/]/).pop()}</option>)}</select></label>
    <label>Source in (frames)<input type="number" min="0" value={sourceIn} onChange={e=>setSourceIn(+e.target.value)}/></label>
    <label>Source out (exclusive)<input type="number" min={sourceIn+1} value={sourceIn+length} onChange={e=>{if(e.target.value)setLength(Math.max(1,+e.target.value-sourceIn));}}/></label>
    <label>Length (frames)<input type="number" min="1" value={length} onChange={e=>setLength(+e.target.value)}/></label>
    <button disabled={locked||!source} onClick={()=>edit('insertClip')}>Insert at playhead</button>
    <button disabled={locked||!source} onClick={()=>edit('overwriteClip')}>Overwrite at playhead</button>
    <button disabled={locked} onClick={()=>edit('insertGap')}>Insert gap</button>
  </div></details>;
}
export function ClipPrecision({t,track,clip,label,apply}){
  const [delta,setDelta]=useState(1);
  const main=t.tracks[0];
  return <details open><summary>Precision trim and sync</summary>
    <label>Offset (frames)<IntegerField value={delta} onCommit={setDelta}/></label>
    <button disabled={!delta||clip.gap||track.kind==='title'||!!clip.syncId} onClick={()=>apply({kind:'slipClip',id:clip.id,deltaFrames:delta})}>Slip source</button>
    {(track===main||track.kind==="picture")&&<button disabled={!delta||main.clips[0]===clip} onClick={()=>apply({kind:'rollEdit',id:clip.id,deltaFrames:delta})}>Roll incoming cut</button>}
    {track!==main&&track.kind!=="picture"&&!clip.cutId&&<label>Sync to picture<select value={clip.syncId||''} onChange={e=>apply(e.target.value?{kind:'linkClip',id:clip.id,anchorId:e.target.value}:{kind:'unlinkClip',id:clip.id})}>
      <option value="">Unlinked</option>{t.tracks.filter(tr=>tr===main||tr.kind==="picture").flatMap(tr=>tr.clips).map((c,i)=>!c.gap&&<option key={c.id} value={c.id}>{i+1}. {label(c,main,i)}</option>)}</select></label>}
  </details>;
}

