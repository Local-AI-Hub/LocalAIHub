import React from 'react';
import timeline from '../../electron/shared/editorTimeline.cjs';

export default function TimelineClipControls({t,track,clip,local,patch,seek,at}){
  const visual=track.kind==='visual',layer=timeline.layerTrack(track.kind);
  const keys=clip.keys||[],frame=Math.max(0,Math.min(clip.frames-1,local));
  const key=keys.find(k=>k.frame===frame);
  function writeKey(fields){
    const next={...timeline.motionDefault,...timeline.motionAt(clip,frame),...key,...fields,frame};
    const points=keys.length?keys:timeline.keysOf(clip);
    patch({keys:[...points.filter(k=>k.frame!==frame),next].sort((a,b)=>a.frame-b.frame)});
  }
  return <>
    {(visual||layer||track.kind==="picture")&&<details open><summary>Motion keys</summary>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Seek to motion key" value={key?frame:''} onChange={e=>seek(at+Number(e.target.value))}><option value="">Choose key</option>{keys.map(k=><option key={k.frame} value={k.frame}>Frame {k.frame}</option>)}</select>
        <button disabled={!!key||local!==frame} onClick={()=>writeKey({})}>Add key at playhead</button>
        {key&&<>{['x','y','scale','opacity'].map(k=><label key={k}>{k} <input type="number" className="store-input w-20" min={k==='scale'?visual?1:.02:0} max={k==='scale'?4:1} step=".01" value={key[k]} onChange={e=>writeKey({[k]:+e.target.value})}/></label>)}
        <label>Easing to next key <select value={key.ease} onChange={e=>writeKey({ease:e.target.value})}>{['linear','smooth','easeIn','easeOut','hold'].map(k=><option key={k}>{k}</option>)}</select></label>
        <button onClick={()=>patch({keys:keys.filter(k=>k!==key)})}>Remove key</button></>}
      </div></details>}
    {visual&&t.tracks[0].clips[0].id!==clip.id&&<TransitionFields clip={clip} patch={patch}/>}
    {track.kind==='title'&&<><textarea aria-label="Title text" key={clip.id+clip.text} defaultValue={clip.text} onBlur={e=>{if(e.target.value.trim())patch({text:e.target.value});}}/>
      <input type="color" aria-label="Title color" value={clip.color} onChange={e=>patch({color:e.target.value})}/>
      <label>Title size <input type="range" min=".01" max=".5" step=".01" value={clip.fontSize} onChange={e=>patch({fontSize:+e.target.value})}/></label></>}
    {!layer&&<><label>Clip gain <input type="number" className="store-input w-20" min="0" max="4" step=".05" value={clip.gain??1} onChange={e=>patch({gain:+e.target.value})}/></label>
      {['fadeIn','fadeOut'].map(k=><label key={k}>{k==='fadeIn'?'Fade in':'Fade out'} (frames) <input type="number" className="store-input w-20" value={clip[k]||0} min="0" max={clip.frames} onChange={e=>patch({[k]:+e.target.value})}/></label>)}</>}
    {track.kind==='music'&&<label><input type="checkbox" checked={!!clip.loop} onChange={e=>patch({loop:e.target.checked})}/> Loop source to clip length</label>}
    {track.kind==='effects'&&<><label>Attach sound to cut <select value={clip.cutId||''} onChange={e=>patch({cutId:e.target.value||undefined,offset:0,at:Math.max(0,at)})}><option value="">Unattached</option>
      {timeline.positions(t.tracks[0]).map(({c,at},i)=><option key={c.id} value={c.id}>Clip {i+1} · frame {at}</option>)}</select></label>
      {clip.cutId&&<label>Cut offset (frames) <input className="store-input w-20" type="number" value={clip.offset||0} onChange={e=>patch({offset:+e.target.value})}/></label>}</>}
  </>;
}

export function TransitionFields({clip,patch}){
  return <label>Transition into clip <select value={clip.transition?.type||''} onChange={e=>patch({transition:e.target.value?{type:e.target.value,frames:clip.transition?.frames||Math.min(clip.frames,10)}:undefined})}>
      <option value="">Cut</option>{timeline.transitions.map(v=><option key={v}>{v}</option>)}</select>
      {clip.transition&&<input aria-label="Transition frames" type="number" className="store-input w-20" min="1" max={clip.frames} value={clip.transition.frames} onChange={e=>patch({transition:{...clip.transition,frames:+e.target.value}})}/>}</label>;
}
