import React,{useRef,useState} from 'react';
const stamp=s=>s.toFixed(3)+' s';
export default function Footage({project,action,busy}){
  const videos=project.media.filter(a=>a.kind==='video'&&!a.missing);
  const modal=useRef(),player=useRef(),picker=useRef();
  const [selected,select]=useState(''),[sheet,show]=useState(null),[query,type]=useState('');
  const [match,setMatch]=useState(null);
  const [results,setResults]=useState(null),[threshold,setThreshold]=useState(.3);
  const [range,mark]=useState(null),[scanning,scan]=useState(false),[status,message]=useState('');
  const assetId=videos.some(a=>a.id===selected)?selected:videos[0]?.id;
  if(!assetId)return null;
  const name=id=>videos.find(a=>a.id===id)?.filePath.split(/[\\/]/).pop();
  async function call(mode,extra={},id=assetId){
    message('');
    const result=await action('footage',{assetId:id,footage:{mode,...extra}});
    if(result?.error){message(result.error);return;}
    return result;
  }
  function clear(){setMatch(null);show(null);mark(null);message('');}
  async function load(mode,extra={},hit){
    clear();scan(mode==='index');
    if(mode==='index')setResults(null);
    try{
      const out=await call(mode,extra,hit?.assetId);
      if(out){
        select(out.assetId);show(out);setMatch(hit);mark(hit?.shot||out.shots[0]);
      }
    }finally{scan(false);}
  }
  async function search(offset=0){
    const out=await call('search',{query,offset});
    if(out)setResults({...out,offset});
  }
  async function cancel(){
    const res=await window.localAIHub.editorProjects.change({projectId:project.id,revision:project.revision,action:'footage',footage:{mode:'cancel'}});
    message(res.data?.canceled?'Canceling scan…':'No active scan.');
  }
  const page=(offset,total,size,go)=><div className="flex gap-2 items-center">
    <button disabled={offset===0} onClick={()=>go(offset-size)}>Previous</button>
    {total?offset+1:0}–{Math.min(offset+size,total)} of {total}
    <button disabled={offset+size>=total} onClick={()=>go(offset+size)}>Next</button>
  </div>;
  return <>
    <button disabled={busy} onClick={()=>{clear();setResults(null);modal.current.showModal();}}>Log and find footage</button>
    <dialog ref={modal} className="footage-log" onCancel={e=>{if(scanning)e.preventDefault();}} onClose={()=>player.current?.pause()}>
      <header className="flex justify-between"><strong>Footage logging and retrieval</strong>
        <button disabled={busy} onClick={()=>modal.current.close()}>Close</button></header>
      {scanning&&<button onClick={cancel}>Cancel indexing</button>}
      <p role="status">{status|| (scanning?'Detecting cuts and preparing the contact sheet…':'')}</p>
      <fieldset disabled={busy||scanning} className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <select aria-label="Video source" value={assetId} onChange={e=>{select(e.target.value);clear();}}>
            {videos.map(a=><option key={a.id} value={a.id} title={a.filePath}>{name(a.id)}</option>)}
          </select>
          <button onClick={()=>load('sheet')}>Open saved sheet</button>
          <label>Cut threshold <input type="number" min=".01" max="1" step=".01" value={threshold} onChange={e=>setThreshold(Number(e.target.value))}/></label>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={()=>load('index',{threshold})}>Index shots only</button>
          <button onClick={()=>load('index',{threshold,whisper:true})}>Index with Whisper</button>
          <button onClick={()=>picker.current.click()}>Index with transcript…</button>
          <input hidden type="file" ref={picker} accept=".json,.srt,.vtt" onChange={async e=>{
            const f=e.target.files[0];e.target.value='';if(!f)return;
            try{const text=await f.text();await load('index',{threshold,transcript:/\.json$/i.test(f.name)?JSON.parse(text):text});}
            catch{message('Choose a Whisper JSON, SRT or VTT transcript.');}
          }}/>
        </div>
        <small>Lower values detect smaller changes. Reindexing replaces this video’s sheet and speech index.</small>
        <div className="flex gap-2">
          <input value={query} placeholder="Phrase across indexed videos" onChange={e=>{type(e.target.value);setResults(null);}}/>
          <button disabled={!query.trim()} onClick={()=>search()}>Search speech</button>
        </div>
        {results&&<section className="max-h-44 overflow-auto">
          {page(results.offset,results.total,24,search)}
          {results.hits.map((h,i)=><button className="block text-left" key={i} onClick={()=>load('sheet',{offset:12*Math.floor(h.index/12),token:h.token},h)}>
            {name(h.assetId)} · {stamp(h.start)} · {h.text}</button>)}
        </section>}
        {sheet&&range&&<>
          <div>{sheet.total} shots · {sheet.audio?sheet.cues+' timed lines':'No audio stream'} · {sheet.fps.toFixed(3)} timeline fps</div>
          {page(sheet.shots[0].index,sheet.total,12,offset=>load('sheet',{offset,token:sheet.token}))}
          <div className="grid grid-cols-4 gap-2">{sheet.shots.map(s=><button key={s.index} onClick={()=>mark(s)}>
            <img alt={'Shot '+(s.index+1)} src={s.thumbnail} className="w-full object-contain h-20"/>
            {stamp(s.start)} – {stamp(s.end)}</button>)}</div>
          {match&&<div className="flex gap-2 items-center flex-wrap">
            <button onClick={()=>mark(match.shot)}>Matching shot</button>
            <button onClick={()=>mark(match)}>Speech only · {stamp(match.start)} – {stamp(match.end)}</button>
            <small>{match.text}</small>
          </div>}
          <video autoPlay={!!range.proxy} ref={player} className="w-full max-h-56" controls preload="metadata" key={sheet.token+'-'+range.start+'-'+range.end+'-'+range.proxy}
            src={range.proxy||sheet.url+'#t='+(range.inFrame/sheet.fps)+','+(range.endFrame/sheet.fps)}/>
          <div className="flex flex-wrap gap-2 items-center">
            {['inFrame','endFrame'].map(k=><label key={k}>{k==='inFrame'?'In frame':'Out (exclusive)'} <input type="number" min="0" value={range[k]}
              onChange={e=>{const n=Number(e.target.value);mark({...range,proxy:null,[k]:n,[k==='inFrame'?'start':'end']:n/sheet.fps});}}/></label>)}
            <button onClick={async()=>{
              const out=await call('preview',{token:sheet.token,inFrame:range.inFrame,endFrame:range.endFrame});
              if(out)mark({...range,proxy:out.url});
            }}>Render preview · up to 30 s</button>
            <button disabled={range.endFrame<=range.inFrame} onClick={async()=>{
              const out=await call('insert',{token:sheet.token,inFrame:range.inFrame,endFrame:range.endFrame});
              if(out?.recipe)modal.current.close();
            }}>Append {range.endFrame-range.inFrame} frames to picture</button>
          </div>
        </>}
      </fieldset>
    </dialog>
  </>;
}
