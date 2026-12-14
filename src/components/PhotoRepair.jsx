import React,{useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import names from '../../electron/shared/photoRepair.cjs';

export default function PhotoRepair({surface,w,h,recipe,setRecipe,apply,previewSelection}){
  const [mode,setMode]=useState('clone'),[radius,setRadius]=useState(.025),[hardness,setHardness]=useState(.8);
  const [sample,setSample]=useState(null),[origin,setOrigin]=useState(null),[picking,setPicking]=useState(false);
  const [strokes,setStrokes]=useState([]),[draft,setDraft]=useState([]),[cursor,setCursor]=useState(null);
  const [prompt,setPrompt]=useState(''),[backend,setBackend]=useState('forge'),[strength,setStrength]=useState(.65);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [backendHint,setBackendHint]=useState('');
  useEffect(()=>{
    if(mode!=='inpaint')return;
    let live=true;
    async function check(){
      setBackendHint('Local inpainting requires Forge or Automatic1111. Install one from the Store and launch it from Library.');
      try{
        const result=await window.localAIHub.editorProjects.inpaintStatus({backend});
        if(live&&result.ok)setBackendHint(result.data.message);
      }catch{ /* The Apply action checks readiness again. */ }
    }
    check();
    window.addEventListener('focus',check);
    return ()=>{live=false;window.removeEventListener('focus',check);};
  },[mode,backend,busy]);
  const drag=useRef(null),pending=useRef(false);
  const area=mode==='patch'||mode==='inpaint',sampled=['clone','heal','patch'].includes(mode);
  const maskId=useId(),[overlay,setOverlay]=useState('');
  const preview=useRef(previewSelection);preview.current=previewSelection;
  const owner=recipe.strokes.find(s=>s.id===recipe.selectionLayerId);
  const selectionKey=area&&recipe.selection&&JSON.stringify([recipe.selection,recipe.selectionLayerId,
    owner?.filePath,owner?.points,owner?.rotation,owner?.scale,owner?.layout]);
  useEffect(()=>{
    let live=true;setOverlay('');
    if(selectionKey)preview.current().then(url=>{if(live)setOverlay(url);}).catch(e=>{if(live)setMessage(e.message);});
    return ()=>{live=false;};
  },[selectionKey]);
  const units=pts=>pts.map(([x,y])=>[x*w,y*h].join(',')).join(' ');
  function changeMode(next){
    setMode(next);setStrokes([]);setDraft([]);setMessage('');setSample(null);setOrigin(null);setPicking(false);
    drag.current=null;
  }
  function point(e){
    const b=e.currentTarget.getBoundingClientRect(),clamp=n=>Math.min(1,Math.max(0,n));
    return [clamp((e.clientX-b.left)/b.width),clamp((e.clientY-b.top)/b.height)];
  }
  function down(e){
    if(pending.current||e.button!==0)return;
    const p=point(e);
    if(sampled&&(e.altKey||picking||(!sample&&!area))){
      setSample(p);setOrigin(null);setPicking(false);setStrokes([]);setMessage('Sample set.');return;
    }
    if(!area&&strokes.length>=100){setMessage('Apply these strokes before painting more.');return;}
    e.currentTarget.setPointerCapture(e.pointerId);drag.current=[p];setDraft([p]);setMessage('');
  }
  function extend(p){
    let points=drag.current;
    if(!points)return;
    const last=points.at(-1);
    if(p[0]===last[0]&&p[1]===last[1])return;
    const limit=area?256:Math.min(2048,8000-strokes.reduce((n,s)=>n+s.length,0));
    if(points.length>=limit)points=points.filter((_,i)=>i%2===0);
    drag.current=[...points,p];setDraft(drag.current);
  }
  function up(e){
    if(!drag.current)return;
    extend(point(e));
    const points=drag.current;drag.current=null;setDraft([]);
    if(area){
      if(points.length<3){setMessage('Draw around the repair area, or use the current selection.');return;}
      setRecipe(r=>({...r,selectionLayerId:undefined,selection:{shape:'freehand',points}}));
    }else{
      if(strokes.reduce((n,s)=>n+s.length,0)+points.length>8000){setMessage('Apply these strokes before painting more.');return;}
      if(!origin)setOrigin(points[0]);
      setStrokes([...strokes,points]);
    }
  }
  async function commit(){
    if(pending.current)return;
    pending.current=true;setBusy(true);setMessage(mode==='inpaint'?'Waiting for the local image backend…':'Rendering the repair…');
    try{
      const result=await apply({mode,...(!area?{radius,hardness,strokes,origin}:{}),...(sampled?{sample}:{}),
        ...(mode==='inpaint'?{prompt,backend,strength}:{})});
      if(result){setStrokes([]);setMessage('Repair added as a new layer.');}
      else setMessage('The repair was not applied. See the project message.');
    }catch(e){setMessage(e.message);}
    finally{pending.current=false;setBusy(false);}
  }
  const sel=area&&!recipe.selectionLayerId&&recipe.selection;
  const [a,b]=sel?.points||[];
  const usable=(!sampled||sample)&&(area?recipe.selection:strokes.length);
  const sampleCursor=!area&&sample&&origin&&cursor?[sample[0]+cursor[0]-origin[0],sample[1]+cursor[1]-origin[1]]:sample;
  return <fieldset className="photo-repair" disabled={busy}>
    <label>Repair tool<select value={mode} onChange={e=>changeMode(e.target.value)}>{Object.entries(names).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <small>{area?'Draw a closed area on the photo or use the current selection.':mode==='spot'?'Paint over damage to fill it from the surrounding pixels.':'Pick a sample, then paint over the damage. The sample follows the brush at a fixed offset.'}</small>
    {sampled&&<button aria-pressed={picking} onClick={()=>setPicking(!picking)}>{picking?'Click the sample on the photo':sample?'Pick new sample':'Pick sample'} (Alt-click)</button>}
    {mode==='patch'&&<small>Pick the donor point that should replace the center of the selection.</small>}
    {area&&recipe.selection&&<small>Current selection · {recipe.selection.shape}{recipe.selectionLayerId?' on image layer':''}</small>}
    {area&&recipe.selection&&recipe.strokes.some(s=>s.shape==='image')&&<label>Selection coordinates<select value={recipe.selectionLayerId||''}
      onChange={e=>{const id=e.target.value;setRecipe(r=>({...r,selectionLayerId:id||undefined}));}}>
      <option value="">Source photo</option>{recipe.strokes.filter(s=>s.shape==='image').map(s=><option key={s.id} value={s.id}>{s.filePath.split(/[\\/]/).pop()}</option>)}</select></label>}
    {!area&&<><label>Brush radius ({Math.max(1,Math.round(radius*w))} px)<input type="range" min=".001" max=".25" step=".001" value={radius} onChange={e=>setRadius(+e.target.value)}/></label>
      <label>Hardness ({Math.round(100*hardness)}%)<input type="range" min="0" max="1" step=".01" value={hardness} onChange={e=>setHardness(+e.target.value)}/></label>
      {!!strokes.length&&<button onClick={()=>setStrokes(strokes.slice(0,-1))}>Remove last stroke ({strokes.length})</button>}</>}
    {mode==='inpaint'&&<><label>Local backend<select value={backend} onChange={e=>setBackend(e.target.value)}><option value="forge">Forge</option><option value="automatic1111">Automatic1111</option></select></label>
      <small role="status">{backendHint}</small>
      <label>Inpainting prompt<textarea value={prompt} maxLength={4000} onChange={e=>setPrompt(e.target.value)}/></label>
      <label>Denoising strength ({strength})<input type="range" value={strength} min=".01" max="1" step=".01" onChange={e=>setStrength(+e.target.value)}/></label></>}
    <button disabled={!usable||busy} title={mode==='inpaint'?backendHint:undefined} onClick={commit}>Apply to new layer</button>
    {message&&<small role="status">{message}</small>}
    {surface&&createPortal(<svg aria-label="Photo repair canvas" className="photo-repair-surface" viewBox={'0 0 '+w+' '+h}
      onPointerDown={down} onPointerMove={e=>{const p=point(e);setCursor(p);extend(p);}}
      onPointerLeave={()=>setCursor(null)} onPointerUp={up} onPointerCancel={()=>{drag.current=null;setDraft([]);}}>
      {area&&overlay&&<><defs><mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
        <image href={overlay} width={w} height={h} preserveAspectRatio="none"/></mask></defs>
        <rect width={w} height={h} mask={'url(#'+maskId+')'} fill="#52d8e1" opacity=".3"/></>}
      {area&&<g stroke="#52d8e1" strokeWidth="2" fill="none">
        {sel?.shape==='freehand'&&<polygon points={units(sel.points)}/>}
        {sel?.shape==='rectangle'&&<rect x={w*Math.min(a[0],b[0])} y={h*Math.min(a[1],b[1])} width={w*Math.abs(b[0]-a[0])} height={h*Math.abs(b[1]-a[1])}/>}
        {sel?.shape==='ellipse'&&<ellipse cx={w*(a[0]+b[0])/2} cy={h*(a[1]+b[1])/2} rx={w*Math.abs(b[0]-a[0])/2} ry={h*Math.abs(b[1]-a[1])/2}/>}
        {draft.length>0&&<polyline points={units(draft)}/>}</g>}
      {!area&&[...strokes,draft].filter(s=>s.length).map((s,i)=>s.length===1?<circle key={i} cx={s[0][0]*w} cy={s[0][1]*h} r={radius*w} fill="#52d8e1" opacity=".45"/>:
        <polyline key={i} points={units(s)} fill="none" stroke="#52d8e1" strokeWidth={2*radius*w} strokeLinejoin="round" strokeLinecap="round" opacity=".45"/>)}
      {!area&&cursor&&<circle cx={cursor[0]*w} cy={cursor[1]*h} r={radius*w} stroke="white" fill="none" vectorEffect="non-scaling-stroke"/>}
      {sampled&&sampleCursor&&<circle cx={sampleCursor[0]*w} cy={sampleCursor[1]*h} r={Math.max(w,h)*.008} stroke="white" fill="#136b74" vectorEffect="non-scaling-stroke"/>}
    </svg>,surface)}
  </fieldset>;
}
