import React,{useEffect,useRef,useState} from 'react';
import processing from '../../electron/shared/layerEffects.cjs';
import geometry from '../../electron/shared/cutout.cjs';

const localUrl=file=>'file:///'+file.replace(/\\/g,'/').split('/').map((s,i)=>i?encodeURIComponent(s):s).join('/');
async function thumbnail(url){
  const result=await window.localAIHub.editorProjects.photoThumbnail({url});
  if(!result.ok)throw Error(result.message);
  const img=new Image();img.src=result.data;await img.decode();return img;
}
export async function loadMatte(filePath,width,height){
  const img=await thumbnail(localUrl(filePath));
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,width,height);
  const rgba=ctx.getImageData(0,0,width,height).data,pixels=new Uint8Array(width*height);
  for(let i=0;i<pixels.length;i++)pixels[i]=rgba[i*4];
  return {filePath,width,height,pixels};
}
export function usePreviewMask(mask,image){
  const paths=[mask,...(mask?.combine||[]).map(v=>v.selection)].filter(m=>m?.shape==='matte').map(m=>m.filePath);
  const key=JSON.stringify([paths,image?.width,image?.height]);
  const [cache,setCache]=useState(null);
  useEffect(()=>{
    if(!image||!paths.length)return;
    let live=true;
    async function read(){
      const planes=new Map();
      for(const file of new Set(paths)){
        if(!live)return;
        planes.set(file,await loadMatte(file,image.width,image.height));
      }
      if(live)setCache({key,planes});
    }
    read().catch(e=>{if(live)setCache({key,error:e.message});});
    return ()=>{live=false;};
  },[key]);
  return React.useMemo(()=>{
    if(!paths.length)return {mask};
    if(cache?.key!==key||!cache.planes)return {error:cache?.key===key&&cache.error};
    const load=m=>m.shape==='matte'?{...m,plane:cache.planes.get(m.filePath)}:m;
    return {mask:{...load(mask),combine:mask.combine?.map(step=>({...step,selection:load(step.selection)}))}};
  },[mask,key,cache]);
}
function pathData(contour){
  if(!contour.length)return '';
  let d='M'+contour[0].anchor.join(' ');
  contour.forEach((n,i)=>{
    const next=contour[(i+1)%contour.length];
    if(i+1<contour.length||contour.length>=3)d+=' C'+[...n.outgoing,...next.incoming,...next.anchor].join(' ');
  });
  return d+(contour.length>=3?' Z':'');
}
function nodeAt(p){return {anchor:p,incoming:[...p],outgoing:[...p]};}
const bounded=x=>Math.max(0,Math.min(1,x));
export default function CutoutPanel({recipe,setRecipe,layer,url,fx,cutout}){
  const [open,setOpen]=useState(false),[mode,setMode]=useState('subject'),[method,setMethod]=useState('auto');
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[back,setBack]=useState('checker');
  const [box,setBox]=useState(null),[seed,setSeed]=useState(null),[tolerance,setTolerance]=useState(.12);
  const [contours,setContours]=useState([[]]),[ci,setCi]=useState(0),[ni,setNi]=useState(0);
  const [brush,setBrush]=useState(.04),[stroke,setStroke]=useState(null);
  const [pathName,setPathName]=useState(''),[savedPath,setSavedPath]=useState('');
  const [name,setName]=useState(''),[channel,setChannel]=useState('');
  const [useSelection,setUseSelection]=useState(false);
  const [source,setSource]=useState(null),[preview,setPreview]=useState('');
  const [zoom,setZoom]=useState(1);
  const active=useRef(null),pad=useRef(null),mounted=useRef(true);
  const current=contours[ci]||[],channels=recipe.alphaChannels||[];
  const paths=recipe.cutoutPaths||[],chosenPath=paths.find(p=>p.name===savedPath)||paths[0];
  const selected=channels.find(ch=>ch.name===channel)?.name||channels[0]?.name||'';
  const edge={radius:.008,strength:0,decontaminate:0,...fx.refine};
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    if(!open)return;
    let live=true;setSource(null);setPreview('');
    thumbnail(url).then(img=>{if(live)setSource(img);}).catch(e=>{if(live)setStatus(e.message);});
    return ()=>{live=false;};
  },[open,url]);
  const {mask:loadedMask,error:maskError}=usePreviewMask(fx.mask,open?source:null);
  useEffect(()=>{
    if(!open||!source)return;
    if(maskError)setStatus(maskError);
    if(fx.mask&&!loadedMask){setPreview('');return;}
    const canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(source,0,0);
    if(fx.mask && back!=='original'){
      const rgba=ctx.getImageData(0,0,canvas.width,canvas.height);
      processing.processBand(rgba.data,canvas.width,canvas.height,0,{mask:loadedMask,refine:fx.refine});
      if(back==='alpha')for(let i=0;i<rgba.data.length;i+=4){rgba.data[i]=rgba.data[i+1]=rgba.data[i+2]=rgba.data[i+3];rgba.data[i+3]=255;}
      ctx.putImageData(rgba,0,0);
    }
    setPreview(canvas.toDataURL());
  },[open,source,loadedMask,fx.mask,fx.refine,back,maskError]);
  function setEffect(change,selection){
    setRecipe(r=>{
      const delta=selection?{selection,selectionLayerId:layer?.id}:{};
      return layer?{...r,...delta,strokes:r.strokes.map(s=>s.id===layer.id?{...s,effects:{...s.effects,...change}}:s)}:
        {...r,...delta,sourceEffects:{...r.sourceEffects,...change}};
    });
  }
  async function run(operation,fields={}){
    if(busy)return;setBusy(true);setStatus('Working…');
    try{
      const result=await cutout({operation,...(layer?{layerId:layer.id}:{}),...fields});
      if(mounted.current)setStatus(result?(result.canceled?'Export canceled.':result.filePath?'Exported '+result.filePath:result.cutoutMethod?'Mask created with '+result.cutoutMethod+'.':'Done.'):'See the project message above.');
    }catch(e){if(mounted.current)setStatus(e.message);}
    finally{if(mounted.current)setBusy(false);}
  }
  function position(e){
    const b=pad.current.getBoundingClientRect();
    return [bounded((e.clientX-b.left)/b.width),bounded((e.clientY-b.top)/b.height)];
  }
  function replaceCurrent(nodes){setContours(old=>old.map((c,i)=>i===ci?nodes:c));}
  function restorePath(){
    const path=[fx.mask,recipe.selection].find(s=>s?.shape==='bezier');
    if(path){setContours(structuredClone(path.contours));setCi(0);setNi(0);}
  }
  function switchMode(next){active.current=null;setMode(next);setStatus('');if(next==='path')restorePath();}
  function down(e){
    if(busy||layer?.locked)return;
    const p=position(e);
    if(mode==='connected'){setSeed(p);return;}
    if(mode==='refine'){active.current={points:[p]};setStroke([p]);}
    else if(mode==='object'){active.current={box:p};setBox([p,p]);}
    else if(mode==='path'){
      const target=e.target.closest('[data-part]');
      if(target){
        const index=Number(target.dataset.node);setNi(index);
        active.current={part:target.dataset.part,index,node:structuredClone(current[index])};
      }else{
        if(contours.reduce((n,c)=>n+c.length,0)>=256)return;
        const node=nodeAt(p);replaceCurrent([...current,node]);setNi(current.length);
        active.current={part:'new',index:current.length,node};
      }
    }else return;
    pad.current.setPointerCapture(e.pointerId);
  }
  function move(e){
    const drag=active.current;if(!drag)return;
    const p=position(e);
    if(drag.points){if(drag.points.length<2048)drag.points.push(p);setStroke([...drag.points]);return;}
    if(drag.box){setBox([drag.box,p]);return;}
    const {node,index,part}=drag;
    let next;
    if(part==='anchor'){
      const shifted=xy=>xy.map((v,k)=>bounded(v+p[k]-node.anchor[k]));
      next={anchor:p,incoming:shifted(node.incoming),outgoing:shifted(node.outgoing)};
    }else if(part==='new')next={...node,outgoing:p,incoming:p.map((v,k)=>bounded(2*node.anchor[k]-v))};
    else next={...node,[part]:p};
    setContours(old=>old.map((c,i)=>i===ci?c.map((n,j)=>j===index?next:n):c));
  }
  function insert(){
    const next=(ni+1)%current.length,a=current[ni],b=current[next];
    const [ab,abc,m,bcd,cd]=geometry.split(a.anchor,a.outgoing,b.incoming,b.anchor);
    const nodes=current.map((n,i)=>i===ni?{...n,outgoing:ab}:i===next?{...n,incoming:cd}:n);
    nodes.splice(ni+1,0,{anchor:m,incoming:abc,outgoing:bcd});replaceCurrent(nodes);setNi(ni+1);
  }
  async function installAI(){
    setBusy(true);setStatus('Preparing the local subject model and CPU runtime…');
    try{
      const result=await window.localAIHub.editorProjects.installCutout({});
      if(!result.ok)throw Error(result.message);
      if(mounted.current){setMethod('ai');setStatus('The local subject model is ready.');}
    }catch(e){if(mounted.current)setStatus(e.message);}
    finally{if(mounted.current)setBusy(false);}
  }
  const slider=(label,val,min,max,step,change)=><label className="photo-slider"><span>{label}</span><output>{Number(val.toFixed(3))}</output><input type="range" min={min} max={max} step={step} value={val} onChange={e=>change(+e.target.value)}/></label>;
  return <details className="photo-effects" onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}}><summary>Cut out a subject</summary>
    {open&&<fieldset disabled={!!layer?.locked||busy} aria-busy={busy}>
      <label>Selection tool<select value={mode} onChange={e=>switchMode(e.target.value)}>
        <option value="subject">Select subject</option><option value="object">Object in a box</option><option value="connected">Contiguous color wand</option><option value="path">Bézier pen</option><option value="refine">Refine edge brush</option></select></label>
      <label>Preview<select value={back} onChange={e=>setBack(e.target.value)}>{['original','checker','black','white','alpha'].map(v=><option key={v}>{v}</option>)}</select></label>
      <label>Magnification<select value={zoom} onChange={e=>setZoom(+e.target.value)}>{[1,2,4].map(v=><option value={v} key={v}>{v}×</option>)}</select></label>
      <small>{mode==='path'?'Click for a corner or drag for a curve. Drag an anchor or either handle to reshape it.':mode==='object'?'Drag a box around one object with a margin of background.':mode==='connected'?'Click a color. The wand follows matching, touching pixels.':''}</small>
      <div className="cutout-scroll"><div className={'cutout-pad cutout-'+back} style={{width:zoom*100+'%',aspectRatio:(source?.width||4)+'/'+(source?.height||3)}} ref={pad}
        onPointerDown={down} onPointerMove={move} onPointerUp={e=>{
          if(active.current)move(e);
          if(active.current?.points)setEffect({refine:{...edge,strength:edge.strength||.8,regions:[...(edge.regions||[]),{radius:brush,points:active.current.points}]}});
          active.current=null;setStroke(null);
        }} onPointerCancel={()=>{active.current=null;setStroke(null);}}>
        {preview&&<img src={preview} alt="Cutout preview" draggable={false}/>}
        <svg viewBox="0 0 1 1" preserveAspectRatio="none">
          {mode==='object'&&box&&<rect x={Math.min(box[0][0],box[1][0])} y={Math.min(box[0][1],box[1][1])} width={Math.abs(box[1][0]-box[0][0])} height={Math.abs(box[1][1]-box[0][1])}/>}
          {stroke&&<polyline fill="none" points={stroke.map(p=>p.join(',')).join(' ')}/>}
          {mode==='connected'&&seed&&<circle cx={seed[0]} cy={seed[1]} r=".012"/>}
          {mode==='path'&&<>{contours.map((c,i)=><path key={i} d={pathData(c)}/>)}{current.map((n,i)=><React.Fragment key={i}>
            {i===ni&&['incoming','outgoing'].map(k=><React.Fragment key={k}><line x1={n.anchor[0]} y1={n.anchor[1]} x2={n[k][0]} y2={n[k][1]}/><circle data-node={i} data-part={k} cx={n[k][0]} cy={n[k][1]} r=".013"/></React.Fragment>)}
            <rect data-node={i} data-part="anchor" x={n.anchor[0]-.009} y={n.anchor[1]-.009} width=".018" height=".018" fill={i===ni?'white':'#0c665f'}/>
          </React.Fragment>)}</>}
        </svg></div></div>
      {(mode==='subject'||mode==='object')&&<><label>Detection method<select value={method} onChange={e=>setMethod(e.target.value)}><option value="auto">Automatic</option><option value="ai">Local U-2-Net</option><option value="contrast">Background contrast</option></select></label>
        <button onClick={installAI}>Install or check local AI model</button>
        <button disabled={!source||(mode==='object'&&!box)} onClick={()=>run('subject',{method,...(mode==='object'?{box}:{})})}>{mode==='object'?'Mask boxed object':'Mask subject'}</button></>}
      {mode==='connected'&&<>{slider('Wand tolerance',tolerance,0,1,.005,setTolerance)}<button disabled={!seed} onClick={()=>run('connected',{seed,tolerance})}>Mask connected color</button></>}
      {mode==='refine'&&<>{slider('Brush radius (% width)',brush*100,.2,25,.2,v=>setBrush(v/100))}<small>Paint over hair or a translucent boundary to restrict refinement to those areas.</small><button disabled={!edge.regions?.length} onClick={()=>setEffect({refine:{...edge,regions:undefined}})}>Refine all edges</button></>}
      {mode==='path'&&<><label>Contour<select value={ci} onChange={e=>{setCi(+e.target.value);setNi(0);}}>{contours.map((c,i)=><option key={i} value={i}>{i+1}</option>)}</select></label>
        <div className="photo-actions"><button disabled={current.length<3||contours.length>=32} onClick={()=>{setContours([...contours,[]]);setCi(contours.length);setNi(0);}}>Add contour or hole</button>
        <button onClick={()=>{const next=contours.filter((_,i)=>i!==ci);setContours(next.length?next:[[]]);setCi(0);setNi(0);}}>Clear contour</button>
        <button disabled={current.length<2||contours.reduce((n,c)=>n+c.length,0)>=256} onClick={insert}>Split segment</button><button disabled={!current.length} onClick={()=>{replaceCurrent(current.filter((_,i)=>i!==ni));setNi(0);}}>Remove anchor</button>
        <button disabled={contours.some(c=>c.length<3)} onClick={()=>{const mask={shape:'bezier',contours:structuredClone(contours)};setEffect({mask},mask);setStatus('Path applied.');}}>Apply path as mask</button></div>
        <label>Path name<input value={pathName} maxLength={80} onChange={e=>setPathName(e.target.value)}/></label>
        <button disabled={!pathName.trim()||paths.length>=32||paths.some(p=>p.name.toLowerCase()===pathName.trim().toLowerCase())||contours.some(c=>c.length<3)} onClick={()=>{const name=pathName.trim();setRecipe(r=>({...r,cutoutPaths:[...(r.cutoutPaths||[]),{name,contours:structuredClone(contours)}]}));setSavedPath(name);}}>Save editable path</button>
        {chosenPath&&<><label>Saved paths<select value={chosenPath.name} onChange={e=>setSavedPath(e.target.value)}>{paths.map(p=><option key={p.name}>{p.name}</option>)}</select></label>
        <div className="photo-actions"><button onClick={()=>{setContours(structuredClone(chosenPath.contours));setCi(0);setNi(0);}}>Load path</button><button onClick={()=>setRecipe(r=>({...r,cutoutPaths:r.cutoutPaths.filter(p=>p.name!==chosenPath.name)}))}>Remove saved path</button></div></>}
      </>}
      <details><summary>Refine hair and edges</summary><fieldset disabled={!fx.mask}>
        {slider('Edge radius (% width)',edge.radius*100,.01,10,.01,v=>setEffect({refine:{...edge,radius:v/100}}))}
        {slider('Color-guided refinement',edge.strength,0,1,.01,v=>setEffect({refine:{...edge,strength:v}}))}
        {slider('Remove fringe color',edge.decontaminate,0,1,.01,v=>setEffect({refine:{...edge,decontaminate:v}}))}
      </fieldset></details>
      <details><summary>Saved alpha channels</summary><label>Channel name<input maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
        <label><input type="checkbox" checked={useSelection} onChange={e=>setUseSelection(e.target.checked)}/> Save current selection instead of applied mask</label>
        <button disabled={!name.trim()||!(useSelection?recipe.selection:fx.mask||recipe.selection)} onClick={()=>run('saveChannel',{name,from:useSelection?'selection':'mask'})}>Save alpha channel</button>
        <label>Import grayscale PNG<input type="file" accept=".png,image/png" disabled={!name.trim()} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)run('importChannel',{name,filePath:file.path});}}/></label>
        {!!channels.length&&<><label>Saved channel<select value={selected} onChange={e=>setChannel(e.target.value)}>{channels.map(ch=><option key={ch.name}>{ch.name}</option>)}</select></label>
        <div className="photo-actions"><button onClick={()=>run('loadChannel',{name:selected})}>Load as mask</button><button onClick={()=>run('exportChannel',{name:selected})}>Export channel PNG</button><button onClick={()=>run('deleteChannel',{name:selected})}>Remove channel</button></div></>}
      </details>
      {status&&<output role="status">{status}</output>}
    </fieldset>}</details>;
}
