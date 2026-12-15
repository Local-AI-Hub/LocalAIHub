import React,{useRef,useState} from 'react';

export default function ShotBoard({project,action,busy}){
  const dialog=useRef(),picker=useRef(),player=useRef();
  const [rows,set]=useState([]),[index,focus]=useState(0),[notice,tell]=useState(''),[preview,show]=useState(null);
  const [outputs,setOutputs]=useState(null);
  const [dirty,mark]=useState(false);
  const fps=project.recipe.timeline.settings?.fps||30;
  const card=rows[index],bin=project.media.filter(a=>!project.blankCanvas||a.id!==project.asset.id);
  const name=a=>project.production?.[a.id]?.name||a.filePath.split(/[\\/]/).pop();
  const options=items=>items.map(a=><option key={a.id} value={a.id} disabled={a.missing} title={a.filePath}>{name(a)} {project.production?.[a.id]?.variant} {a.missing?'(missing)':''}</option>);
  function select(i){focus(i);show(null);tell('');}
  function update(next,i=index){set(next);mark(true);select(i);}
  function patch(fields){update(rows.map((s,i)=>i===index?{...s,...fields}:s));}
  function move(step){
    const next=rows.slice(),i=index+step;
    [next[index],next[i]]=[next[i],next[index]];update(next,i);
  }
  async function loadOutputs(){
    tell('Loading saved outputs…');
    const res=await window.localAIHub.listPipelineOutputs();
    if(!res.ok){tell(res.message);return;}
    const choices=res.data.outputs.filter(o=>o.artifact?.plan?.scenes||/\.(png|jpe?g|gif|webp|avif|bmp|tiff?|mp4|m4v|mov|webm|avi|mkv|wmv|mpe?g)$/i.test(o.outputPath));
    setOutputs(choices);tell(choices.length?'':'No saved takes or scene plans found.');
  }
  async function useOutput(o){
    if(o.artifact?.plan?.scenes)return submit('save',o.artifact.plan);
    if(!card){tell('Add a shot before choosing a take.');return;}
    let asset=bin.find(a=>a.filePath===o.outputPath);
    if(!asset){
      const result=await action('importMedia',{files:[o.outputPath]});
      asset=result?.media.find(a=>a.filePath.toLowerCase()===o.outputPath.toLowerCase());
    }
    if(!asset){tell('Could not import this output. Check that the file is still available.');return;}
    patch({takes:[...new Set([...card.takes,asset.id])],selected:asset.id,approved:false});
  }
  async function submit(mode,plan){
    show(null);tell('Working…');
    const out=await action('shotBoard',{board:{mode,cards:rows,shotId:card?.id,plan}});
    if(!out||out.error){tell(out?.error||'Could not finish the shot board change.');return;}
    if(mode==='audition'){tell('Take preview · up to 30 seconds');show(out.url);return;}
    set(out.shotBoard);mark(false);
    if(plan)focus(rows.length);
    tell(mode==='build'?'Appended new shots.':mode==='replace'?'Replaced the selected placement.':'Board saved.');
  }
  function close(){
    if(!busy&&(!dirty||window.confirm('Discard unsaved shot board changes?')))dialog.current.close();
  }
  const add=(field,items,label)=><label>{label}
    <select value="" onChange={e=>patch({[field]:[...card[field],e.target.value]})}>
      <option value="" disabled>Choose from Media…</option>{options(items.filter(a=>!card[field].includes(a.id)))}
    </select></label>;
  const remove=(field,id)=>patch({[field]:card[field].filter(x=>x!==id),...(field==='takes'&&card.selected===id?{selected:'',approved:false}:{})});
  return <>
    <button disabled={busy} onClick={()=>{setOutputs(null);set(project.shotBoard||[]);select(0);mark(false);dialog.current.showModal();}}>Shot board</button>
    <dialog className="footage-log shot-board" ref={dialog} onCancel={e=>{e.preventDefault();close();}} onClose={()=>player.current?.pause()}>
      <fieldset disabled={busy}>
        <div className="flex flex-wrap items-center gap-2">
          <strong>Shot board · {(rows.reduce((n,s)=>n+s.frames,0)/fps).toFixed(2)} s</strong>
          <button onClick={()=>update([...rows,{id:crypto.randomUUID(),title:'Shot '+(rows.length+1),frames:Math.round(3*fps),takes:[],references:[],narration:'',voice:'',fit:'exact'}],rows.length)}>Add shot</button>
          <button onClick={loadOutputs}>Browse outputs</button>
          <button onClick={()=>picker.current.click()}>Append scene plan…</button>
          <input ref={picker} type="file" hidden accept=".json" onChange={async e=>{
            const file=e.target.files[0];e.target.value='';if(!file)return;
            try{const data=JSON.parse(await file.text());await submit('save',data.plan||data);}
            catch{tell('Choose a JSON scene plan.');}
          }}/>
          <button onClick={()=>submit('save')}>Save board{dirty?' *':''}</button>
          <button onClick={()=>submit('build')}>Append animatic</button>
          <button onClick={close}>Close</button>
        </div>
        <p role="status" className="my-2 text-cyan-200">{notice}</p>
        {!!outputs?.length&&<select className="w-full" value="" onChange={e=>useOutput(outputs[Number(e.target.value)])}>
          <option value="" disabled>Choose an output as a take or append a saved plan…</option>
          {outputs.map((o,i)=><option key={i} value={i}>{o.artifact?.plan?.scenes?'Plan · ':''}{o.outputPath}</option>)}
        </select>}
        {!card?<p>Add a shot or load a scene plan. Import takes, references and audio through Media.</p>:
          <div className="grid gap-3" style={{gridTemplateColumns:'minmax(145px,1fr) minmax(0,3fr)'}}>
            <div className="space-y-1 max-h-96 overflow-auto">{rows.map((s,i)=><button key={s.id} className="w-full text-left" aria-pressed={index===i} onClick={()=>select(i)}>
              {i+1}. {s.title}<br/><small>{s.frames} f · {s.approved?'Approved':'Draft'} {s.placementId?'· Placed':''}</small>
            </button>)}</div>
            <div className="space-y-2">
              <div className="flex gap-2">
                <button disabled={!!card.placementId||!index||!!rows[index-1]?.placementId} onClick={()=>move(-1)}>Earlier</button>
                <button disabled={!!card.placementId||index===rows.length-1} onClick={()=>move(1)}>Later</button>
                <button disabled={!!card.placementId} onClick={()=>update(rows.filter(s=>s!==card),Math.max(0,index-1))}>Remove card</button>
              </div>
              <label>Shot <input value={card.title} onChange={e=>patch({title:e.target.value})}/></label>
              <label>Target frames <input disabled={!!card.placementId} type="number" min="1" value={card.frames} onChange={e=>patch({frames:Number(e.target.value),approved:false})}/> {(card.frames/fps).toFixed(3)} s</label>
              <label>Narration line<textarea value={card.narration} onChange={e=>patch({narration:e.target.value})}/></label>
              <label>Linked narration <select disabled={!!card.placementId} value={card.voice} onChange={e=>patch({voice:e.target.value})}><option value="">Script only</option>{options(bin.filter(a=>a.kind==='audio'))}</select></label>
              {add('references',bin,'Add reference')}
              {card.references.map(k=><button key={k} title="Remove reference" onClick={()=>remove('references',k)}>{name(bin.find(a=>a.id===k)||{filePath:'Missing'})} ×</button>)}
              {add('takes',bin.filter(a=>a.kind!=='audio'),'Add take')}
              {card.takes.map(k=><div key={k} className="flex justify-between gap-2">
                <label><input type="radio" checked={card.selected===k} onChange={()=>patch({selected:k,approved:false})}/> {name(bin.find(a=>a.id===k)||{filePath:'Missing'})} {k===card.placed?'· on timeline':''}</label>
                <button disabled={card.placed===k} onClick={()=>remove('takes',k)}>Remove</button>
              </div>)}
              <label>Video length <select value={card.fit} onChange={e=>patch({fit:e.target.value,approved:false})}>
                <option value="exact">Require exact length</option><option value="trim">Trim longer take from start</option>
                <option value="retime">Retime to fit (0.25–4×)</option><option value="freeze">Freeze first frame</option>
              </select></label>
              <div className="flex flex-wrap gap-2">
                <button disabled={!card.selected} onClick={()=>submit('audition')}>Audition take</button>
                <label><input type="checkbox" disabled={!card.selected} checked={!!card.approved} onChange={e=>patch({approved:e.target.checked})}/> Approve take</label>
                {card.placementId&&<button disabled={!card.approved} onClick={()=>submit('replace')}>Replace on timeline</button>}
              </div>
              {preview&&<video ref={player} src={preview} className="w-full max-h-56" autoPlay controls/>}
              <small>Append adds all new approved shots in order. After placement, edit timing on the timeline. Replacement keeps the current cut length.</small>
            </div>
          </div>}
      </fieldset>
    </dialog>
  </>;
}
