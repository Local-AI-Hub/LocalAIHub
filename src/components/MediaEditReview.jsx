import PhotoRepair from './PhotoRepair';
import PhotoAuthoring from './PhotoAuthoring';
import PhotoComposite,{GroupControls,useCompositePreview} from './PhotoComposite';
import compositeSpec from '../../electron/shared/photoComposite.cjs';
import PhotoEffects from './PhotoEffects';
import {assetDrag} from './EditorMediaBin';
import photoLayout from '../../electron/shared/photoLayout.cjs';
import {PhotoInspection} from './StudioControls';
import React, { useEffect, useRef, useState } from 'react';
import mediaEdits from '../../electron/shared/mediaEdits.cjs';

import {PhotoRail} from './PhotoRail';
import {DesignTools,BrushPanel,DesignGuides} from './PhotoDesign';
import design from '../../electron/shared/photoDesign.cjs';
import {LayerDrawing,LayersPanel,CompositeOutline} from './PhotoLayers';
import geometry from '../../electron/shared/photoGeometry.cjs';
import PhotoLayout,{cropFromCorners} from './PhotoLayout';
import {DeliveryControls,FinishControls,FinishedSource} from './EditorDelivery';
import SceneTimeline from './SceneTimeline';

export default function MediaEditReview({ saving, review, recipe, setRecipe, onGesture, project, onImportPhoto, cutout, repair, previewSelection, openChild, makeLinked, maskForSelection, analyze, precision, grading, interview, repairCopy, prepareRange, prepareProxy, prepareFrame }) {
  const { editorType } = review.reviewContext;
  const photo = editorType === 'photoEditor';
  const video = review.artifact.kind === 'video';
  const complex=photo&&(compositeSpec.advanced(recipe)||recipe.strokes?.some(s=>design.special(s)||s.shape==='text'||s.effects?.mask||s.effects?.blend)||recipe.sourceEffects?.mask);
  const [cropError,setCropError]=useState('');
  React.useEffect(()=>setCropError(''),[project?.id,recipe.crop]);
  const compositePreview=useCompositePreview(project,complex,saving);
  const [panel,setPanel]=useState('Layers');
  const [tool, setTool] = useState('Select');
  const [color, setColor] = useState('#378a84');
  const [width, setWidth] = useState(0.008);
  const [brush,setBrush]=useState({...design.defaults,opacity:1});
  const samples=useRef(null);
  const [nodes,setNodes]=useState([]),penDown=useRef(false);
  function finishPath(closed){
    if(nodes.length<(closed?3:2))return;
    const all=nodes.flatMap(n=>[n.anchor,n.incoming,n.outgoing]);
    const lo=[0,1].map(i=>Math.max(0,Math.min(...all.map(p=>p[i]))-.02));
    const hi=[0,1].map(i=>Math.min(1,Math.max(...all.map(p=>p[i]))+.02));
    const normalize=p=>p.map((v,i)=>(v-lo[i])/(hi[i]-lo[i]));
    const path={closed,nodes:nodes.map(n=>({anchor:normalize(n.anchor),incoming:normalize(n.incoming),outgoing:normalize(n.outgoing)}))};
    const id=crypto.randomUUID(),next={...recipe,strokes:[...recipe.strokes,{id,shape:'path',path,points:[lo,hi],color,width}]};
    try{mediaEdits.validateRecipe('photoEditor',next);setRecipe(next);setNodes([]);selectLayer(id);}catch(e){setError(e.message);}
  }
  const [gesture, setGesture] = useState(null);
  const [size, setSize] = useState([16, 9]);
  const [sourceDuration, setSourceDuration] = useState(Infinity);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [key, setKey] = useState('end');
  const [error, setError] = useState('');
  const [radius,setRadius]=useState(.08),[light,setLight]=useState(false);
  const backgroundColor=light?'#eeeeee':'#181818';
  const player = useRef(null);
  const [selected,select]=useState('');
  const drag=useRef(null);
  const viewport=useRef(null),art=useRef(null),pan=useRef(null);
  const [viewWidth,setViewWidth]=useState(null);
  const ratio=recipe.cropAspect||0,snap=recipe.snapToGuides!==false;
  const setRatio=cropAspect=>setRecipe(r=>({...r,cropAspect}));
  const setSnap=snapToGuides=>setRecipe(r=>({...r,snapToGuides}));
  const [resultView,setResultView]=useState(false);
  useEffect(()=>{
    const box=viewport.current;
    if(!photo||!box||resultView)return;
    function wheel(e){
      e.preventDefault();
      const old=art.current.getBoundingClientRect(),x=(e.clientX-old.left)/old.width,y=(e.clientY-old.top)/old.height;
      setViewWidth(Math.max(32,Math.min(32000,old.width*Math.exp(-e.deltaY*.002))));
      requestAnimationFrame(()=>{if(!art.current)return;const rect=art.current.getBoundingClientRect();box.scrollBy(rect.left+x*rect.width-e.clientX,rect.top+y*rect.height-e.clientY);});
    }
    box.addEventListener('wheel',wheel,{passive:false});
    return ()=>box.removeEventListener('wheel',wheel);
  },[photo,resultView]);
  function snapped(v,axis,extent){
    if(!snap)return v;
    const stops=[0,.5,1,...(recipe.guides||[]).filter(g=>g.axis===axis).map(g=>g.position)];
    const close=stops.reduce((a,b)=>Math.abs(v-a)<Math.abs(v-b)?a:b);
    return Math.abs(v-close)*extent<=6?close:v;
  }
  function align(which){
    const layer=recipe.strokes.find(v=>v.id===selected);
    if(!layer||layer.locked)return setError('Select an unlocked layer to align.');
    const item=art.current?.querySelector('[data-layer="'+selected+'"]');
    if(!item||resultView)return;
    const bounds=item.getBoundingClientRect(),box=art.current.getBoundingClientRect(),c=recipe.crop;
    const horizontal=['left','horizontal center','right'].includes(which),axis=horizontal?0:1;
    const first=horizontal?'left':'top',span=horizontal?'width':'height';
    const fraction=which.includes('center')?0.5:['right','bottom'].includes(which)?1:0;
    const offset=(horizontal?c.x:c.y)+fraction*c[span]-(bounds[first]-box[first]+fraction*bounds[span])/box[span];
    const ids=recipe.strokes.filter(s=>s.id===selected||(layer.groupId&&s.groupId===layer.groupId)).map(s=>s.id);
    try{setRecipe({...recipe,strokes:geometry.translateLayers(recipe.strokes,ids,horizontal?offset:0,horizontal?0:offset,...size)});}
    catch(e){setError(e.message);}
  }
  async function addImage(paths){
    try{
      if(!paths){
      const picked=await window.localAIHub.pickPipelineFile({kind:'image'});
      if(!picked.ok)throw Error(picked.message);
      if(!picked.data?.filePath)return;paths=[picked.data.filePath];
      }
      const added=[];
      for(const filePath of paths){
      const result=await window.localAIHub.editorProjects.clipInfo({filePath});
      if(!result.ok)throw Error(result.message);
      const meta=result.data,k=Math.min(size[0]*.7/meta.width,size[1]*.7/meta.height);
      const dx=meta.width*k/size[0]/2,dy=meta.height*k/size[1]/2;
      const layer={id:crypto.randomUUID(),shape:'image',filePath,color,width,points:[[.5-dx,.5-dy],[.5+dx,.5+dy]]};
      added.push(layer);
      }
      mediaEdits.validateRecipe('photoEditor',{...recipe,strokes:[...recipe.strokes,...added]});
      setRecipe(r=>({...r,strokes:[...r.strokes,...added]}));selectLayer(added[added.length-1].id);
    }catch(e){setError(e.message);}
  }
  const cursor=useRef(null);
  const [zoomPercent,setZoomPercent]=useState(100),[showMask,setShowMask]=useState(true);
  useEffect(()=>{
    if(!photo||!art.current||resultView)return;
    const observer=new ResizeObserver(([entry])=>setZoomPercent(Math.round(100*entry.contentRect.width/size[0])));
    observer.observe(art.current);return ()=>observer.disconnect();
  },[photo,resultView,size]);
  function choose(tool){
    if(drag.current||pan.current||gesture)return;
    setTool(tool);setResultView(false);setError('');
    if(tool==='Path')setPanel('Layers');
    if(tool==='Repair')setPanel('Repair');else if(tool==='Brush'||panel==='Repair')setPanel('Layers');
  }
  function selectLayer(id){setPanel('Layers');select(id);setResultView(false);setTool('Select');}
  async function eyedropper(){
    try{
      const result=await new window.EyeDropper().open();setColor(result.sRGBHex);
      if(tool==='Select')setRecipe(r=>({...r,strokes:r.strokes.map(s=>s.id===selected&&!s.locked?{...s,color:result.sRGBHex}:s)}));
    }catch(e){if(e.name!=='AbortError')setError('The eyedropper could not sample this screen.');}
  }
  function startMove(e,s,endpoint){
    if(tool!=='Select')return;
    e.stopPropagation();select(s.id);
    if(s.locked)return;
    const svg=e.currentTarget.ownerSVGElement;
    svg.setPointerCapture(e.pointerId);
    const box=svg.getBoundingClientRect();
    const members=endpoint==null&&s.groupId?recipe.strokes.filter(v=>v.groupId===s.groupId):[s];
    if(members.some(v=>v.locked)){setError('Unlock all group members before moving the group.');return;}
    drag.current={members,s,endpoint,x:e.clientX,y:e.clientY,box};
    onGesture(true);
  }
  function moveLayer(e){
    const {s,endpoint,x,y,box}=drag.current;
    const dx=(e.clientX-x)/box.width,dy=(e.clientY-y)/box.height;
    const clamp=v=>Math.max(0,Math.min(1,v));
    let points;
    let extra={};
    if(endpoint!=null){
      const [a,b]=s.points;
      const cx=(a[0]+b[0])/2,cy=(a[1]+b[1])/2;
      const angle=(s.rotation||0)*Math.PI/180,k=s.scale||1;
      points=s.points.map(([px,py],i)=>{
        if(s.layout){
          const [a,b,c,d,e,f]=photoLayout.matrix(s,...size);
          return [clamp((a*px*size[0]+c*py*size[1]+e)/size[0]+(i===endpoint?dx:0)),clamp((b*px*size[0]+d*py*size[1]+f)/size[1]+(i===endpoint?dy:0))];
        }
        const x=(px-cx)*size[0],y=(py-cy)*size[1];
        return [clamp(cx+k*(x*Math.cos(angle)-y*Math.sin(angle))/size[0]+(i===endpoint?dx:0)),clamp(cy+k*(x*Math.sin(angle)+y*Math.cos(angle))/size[1]+(i===endpoint?dy:0))];
      });
      extra={rotation:0,scale:1,layout:undefined};
    }else{
      const originals=drag.current.members.flatMap(v=>v.points);const xs=originals.map(p=>p[0]),ys=originals.map(p=>p[1]);
      const sx=(Math.min(...xs)+Math.max(...xs))/2,sy=(Math.min(...ys)+Math.max(...ys))/2;
      const tx=Math.max(-Math.min(...xs),Math.min(1-Math.max(...xs),snapped(sx+dx,"x",box.width)-sx)),ty=Math.max(-Math.min(...ys),Math.min(1-Math.max(...ys),snapped(sy+dy,"y",box.height)-sy));
      const moved=new Map(drag.current.members.map(v=>[v.id,v.layout?{layout:{...v.layout,x:v.layout.x+dx*size[0],y:v.layout.y+dy*size[1]}}:{points:v.points.map(([px,py])=>[px+tx,py+ty])}]));
      setRecipe(r=>({...r,strokes:r.strokes.map(v=>moved.has(v.id)?{...v,...moved.get(v.id)}:v)}));
      return;
    }
    setRecipe(r=>({...r,strokes:r.strokes.map(v=>v.id===s.id?{...v,...extra,points}:v)}));
  }
  const duration = photo ? 0 : Math.max(0, Math.min(recipe.duration, sourceDuration - recipe.startSeconds));
  useEffect(() => {
    if (!playing) return;
    const started = performance.now() - time * 1000;
    let id;
    function tick(now) {
      const t = Math.min(duration, (now - started) / 1000);
      setTime(t);
      if (t < duration) id = requestAnimationFrame(tick);
      else setPlaying(false);
    }
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, duration]);
  useEffect(() => {
    if (player.current && Number.isFinite(player.current.duration) && Math.abs(player.current.currentTime - recipe.startSeconds - time) > 0.035)
      player.current.currentTime = Math.min(player.current.duration, recipe.startSeconds + time);
  }, [recipe.startSeconds, time, sourceDuration]);
  function point(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const clamp = x => Math.min(1, Math.max(0, x));
    return [clamp((e.clientX-box.left)/box.width), clamp((e.clientY-box.top)/box.height)];
  }
  function endGesture(e) {
    if(tool==='Path'){penDown.current=false;return;}
    if(pan.current){pan.current=null;return;}
    if(drag.current){drag.current=null;onGesture(false);return;}
    if (!gesture) return;
    const last = point(e);
    if (tool === 'Crop') {
      const [x,y] = gesture[0];
      if (Math.abs(x-last[0]) *size[0] >= 1 && Math.abs(y-last[1])*size[1] >= 1)
        {const crop=cropFromCorners([x,y],last,size,ratio);if(crop.width*size[0]>=1&&crop.height*size[1]>=1)setRecipe(r=>({...r,crop}));}
    } else if(tool==='Mask'){
      const points=[...gesture,last];
      setRecipe(r=>({...r,adjustments:{...r.adjustments,mask:[...(r.adjustments?.mask||[]),{radius,points}]}}));
    } else {
      const points = tool==='Text'?[last]:['Arrow','Line','Rectangle','Ellipse'].includes(tool)?[gesture[0],last]:[...gesture,last];
      const id=crypto.randomUUID();
      const layer={id,shape:tool.toLowerCase(),points,color,width,...(tool==='Text'?{text:'Text',font:'Segoe UI',fontSize:0.05}:{})};
      if(tool==='Brush'){
        layer.brush=design.brush(brush);
        layer.opacity=brush.opacity;
        if(samples.current)layer.pressures=points.map((_,i)=>samples.current[i]??samples.current.at(-1));
        samples.current=null;
      }
      try{mediaEdits.validateRecipe('photoEditor',{...recipe,strokes:[...recipe.strokes,layer]});}
      catch(err){setError(err.message);setGesture(null);return;}
      setRecipe(r => ({ ...r, strokes: [...r.strokes,layer] }));
      select(id);if(tool==='Text')setTool('Select');
    }
    setGesture(null);
  }
  function range(label, value, min, max, step, change) {
    return <label className="flex items-center gap-3">{label}<input aria-label={label} type="range" onPointerDown={()=>onGesture(true)} onPointerUp={()=>onGesture(false)} onPointerCancel={()=>onGesture(false)} onBlur={()=>onGesture(false)} min={min} max={max} step={step} value={value} onChange={e => change(Number(e.target.value))}/><output>{Number(value.toFixed(3))}</output></label>;
  }
  const layer=recipe.strokes?.find(s=>s.id===selected);
  const [w,h] = size;
  const k = Math.min(1,time/(duration || 1));
  const blend = field => recipe.start[field]*(1-k)+recipe.end[field]*k;
  const style = photo ? {opacity:recipe.sourceOpacity??1} : { transform: 'scale('+blend('zoom')+')', transformOrigin: (blend('x')*100)+'% '+(blend('y')*100)+'%' };
  const crop = gesture && tool === 'Crop' ? cropFromCorners(gesture[0],gesture.at(-1),size,ratio) : recipe.crop;
  const drawing=['Brush','Line','Arrow','Rectangle','Ellipse'].includes(tool);
  const draft=gesture&&drawing?{shape:tool.toLowerCase(),points:tool==='Brush'?gesture:[gesture[0],gesture.at(-1)],color,width}:null;
  const strokes=photo&&draft?[...recipe.strokes,draft]:recipe.strokes;
  const layoutProps={recipe,setRecipe,w,h,ratio,setRatio,snap,setSnap,align,report:setError};
  if(!photo && recipe.timeline)return <SceneTimeline key={project?.id} interview={interview} repairCopy={repairCopy} grading={grading} precision={precision} prepareRange={prepareRange} recipe={recipe} setRecipe={setRecipe} project={project} prepareProxy={prepareProxy} prepareFrame={prepareFrame}/>;
  function dropImages(event,layersOnly=false){
    const asset=project?.media?.find(a=>a.id===event.dataTransfer.getData(assetDrag));
    if(!photo||(!asset&&!event.dataTransfer.files.length))return;
    event.preventDefault();event.stopPropagation();
    const paths=asset?[asset.filePath]:Array.from(event.dataTransfer.files,file=>file.path);
    if(!layersOnly&&project?.blankCanvas&&!recipe.strokes.length&&paths.length===1)onImportPhoto(paths[0]);
    else addImage(paths);
  }
  const allowFiles=e=>{if(photo&&(e.dataTransfer.types.includes('Files')||e.dataTransfer.types.includes(assetDrag)))e.preventDefault();};
  return <div className="editor-docks text-sm text-slate-100">
    <section className={photo?'editor-stage photo-stage':'editor-stage'} aria-label="Canvas" onDragOver={allowFiles} onDrop={e=>dropImages(e)}>
      {photo&&<>
        <PhotoRail repair={!!repair} tool={tool} choose={choose} eyedropper={eyedropper}/>
        <div className="photo-tool-options">
          {project?.blankCanvas&&<button className="editor-primary" onClick={()=>onImportPhoto()}>Import photo</button>}
          {tool==='Crop'?<><PhotoLayout {...layoutProps} cropOnly report={setCropError}/>{cropError&&<span role="alert">{cropError}</span>}<button onClick={()=>{setCropError('');setRecipe(r=>({...r,crop:mediaEdits.defaults.photoEditor.crop}));}}>Reset crop</button></>:
            <strong>{tool==='Pan'?'Hand':tool}</strong>}
          {tool==='Path'&&<><small>Click to add an anchor. Drag for handles.</small>
            <button disabled={nodes.length<2} onClick={()=>finishPath(false)}>Finish open</button>
            <button disabled={nodes.length<3} onClick={()=>finishPath(true)}>Close path</button>
            <button disabled={!nodes.length} onClick={()=>setNodes(nodes.slice(0,-1))}>Back</button>
            <button onClick={()=>{setNodes([]);choose('Select');}}>Cancel</button></>}
          {(drawing||tool==='Text'||tool==='Path')&&<label>{tool==='Text'?'Fill':'Color'} <input type="color" aria-label="Drawing color" value={color} onChange={e=>setColor(e.target.value)}/></label>}
          {(drawing||tool==='Mask')&&<label>{tool==='Mask'?'Radius':'Width'} <input aria-label={tool==='Mask'?'Mask radius in pixels':'Stroke width in pixels'} type="range" min={tool==='Mask'?.005:.001} max={tool==='Mask'?.5:.05} step=".001" value={tool==='Mask'?radius:width} onChange={e=>(tool==='Mask'?setRadius:setWidth)(+e.target.value)}/> <output>{Number(((tool==='Mask'?radius:width)*w).toFixed(1))} px</output></label>}
          {tool==='Mask'&&<label><input type="checkbox" checked={showMask} onChange={e=>setShowMask(e.target.checked)}/> Show mask</label>}
        </div>
        <div className="photo-view-controls">
          <button aria-pressed={!viewWidth&&!resultView} onClick={()=>{setViewWidth(null);setResultView(false);}}>Fit</button>
          <button title="Actual pixels" onClick={()=>{setViewWidth(w);setResultView(false);requestAnimationFrame(()=>{const v=viewport.current;if(v)v.scrollTo((v.scrollWidth-v.clientWidth)/2,(v.scrollHeight-v.clientHeight)/2);});}}>100%</button>
          {!resultView&&<output aria-label="Canvas zoom">{zoomPercent}%</output>}
          <button aria-pressed={light} onClick={()=>setLight(!light)}>{light?'Light':'Dark'} backdrop</button>
          <button disabled={tool==='Repair'} aria-pressed={resultView} onClick={()=>setResultView(!resultView)}>Output layout</button>
        </div></>}
      {complex&&(compositePreview.error||compositePreview.pending)&&<small className="preview-state" role="status">{compositePreview.error||'Preparing composite…'} {compositePreview.partial?'Partial stack '+compositePreview.partial+' (640 px limit).':compositePreview.url?'Showing previous preview.':'Showing base layers.'}</small>}
      <div ref={viewport} className="editor-viewport">
      <div style={photo&&viewWidth&&!resultView?{width:'max-content',boxSizing:'content-box',padding:'25vh 50%'}:undefined}>
      <div ref={art} hidden={photo&&resultView} className="relative mx-auto overflow-hidden bg-black" style={{ backgroundColor:photo?backgroundColor:undefined,aspectRatio: w+'/'+h, width:photo&&viewWidth?viewWidth:'min(100%, '+(100*w/h)+'cqh)' }}>
        {video ? <video className="block h-full w-full" style={style} ref={player} src={review.artifact.fileUrl} muted onLoadedMetadata={e => { const v=e.currentTarget; setSize([v.videoWidth,v.videoHeight]); setSourceDuration(v.duration); }} onError={() => setError('The source video could not be previewed.')} /> :
          <img className="block h-full w-full" style={photo?{visibility:'hidden'}:style} src={review.artifact.fileUrl} alt="Source framing" onLoad={e => setSize([e.target.naturalWidth,e.target.naturalHeight])} onError={() => setError('The source image could not be previewed.')} />}
        {photo && <svg className="absolute inset-0 h-full w-full touch-none" viewBox={'0 0 '+w+' '+h}
          onPointerDown={e => { if(tool==='Path'){
            if(nodes.length>=256){setError('Finish this path before adding more anchors.');return;}
            const anchor=point(e);penDown.current=true;e.currentTarget.setPointerCapture(e.pointerId);
            setNodes([...nodes,{anchor,incoming:anchor,outgoing:anchor}]);return;
          } if(tool==='Pan'){e.currentTarget.setPointerCapture(e.pointerId);pan.current={x:e.clientX,y:e.clientY,left:viewport.current.scrollLeft,top:viewport.current.scrollTop};return;} if(tool==='Select'){select('');return;} e.currentTarget.setPointerCapture(e.pointerId); const pressure=design.sample(e);samples.current=tool==='Brush'&&pressure!=null?[pressure]:null; setGesture([point(e)]); }}
          onPointerLeave={()=>{if(cursor.current)cursor.current.style.visibility='hidden';}}
          onPointerMove={e => { if(tool==='Path'&&penDown.current){
            const outgoing=point(e);
            setNodes(list=>{const anchor=list.at(-1)?.anchor;if(!anchor)return list;
              const incoming=anchor.map((v,i)=>Math.min(1,Math.max(0,2*v-outgoing[i])));
              return [...list.slice(0,-1),{anchor,incoming,outgoing}];});return;
          } if(cursor.current){const [x,y]=point(e);cursor.current.setAttribute('cx',x*w);cursor.current.setAttribute('cy',y*h);cursor.current.style.visibility='visible';} if(pan.current){viewport.current.scrollTo(pan.current.left+pan.current.x-e.clientX,pan.current.top+pan.current.y-e.clientY);return;} if(drag.current){moveLayer(e);return;} if (gesture) { const p=point(e);if(samples.current)samples.current.push(design.sample(e)??1); setGesture(g => !g ? null : ['Brush','Mask'].includes(tool) ? [...g,p] : [g[0],p]); } }}
          onPointerCancel={() => {penDown.current=false;pan.current=null;drag.current=null;onGesture(false);setGesture(null);}} onPointerUp={endGesture}>
          {complex&&compositePreview.url&&<image href={compositePreview.url} width={w} height={h} preserveAspectRatio="none"/>}
          <g style={{isolation:'isolate'}} opacity={complex&&compositePreview.url?0:1}>
          <FinishedSource showMask={tool==='Mask'&&showMask} url={review.artifact.fileUrl} w={w} h={h} adjustments={recipe.adjustments} effects={recipe.sourceEffects} opacity={recipe.sourceOpacity??1}/>
          {strokes.map((s,i)=><LayerDrawing key={s.id||i} layer={s} w={w} h={h} selected={selected===s.id&&tool==='Select'} select={e=>startMove(e,s)} endpoint={(e,n)=>startMove(e,s,n)}/>)}
          </g>
          {complex&&tool==='Select'&&<CompositeOutline layer={layer} w={w} h={h}/>}
          {complex&&draft&&<LayerDrawing layer={draft} w={w} h={h}/>}
          {tool==='Mask'&&gesture&&<polyline fill="none" stroke="#33babb" opacity=".4" strokeLinecap="round" strokeLinejoin="round" strokeWidth={radius*2*w} points={gesture.map(([x,y])=>x*w+','+y*h).join(' ')}/>}
          <path pointerEvents="none" fill="black" opacity=".55" fillRule="evenodd" d={`M0 0H${w}V${h}H0Z M${crop.x*w} ${crop.y*h}h${crop.width*w}v${crop.height*h}h${-crop.width*w}Z`}/>
          <rect pointerEvents="none" x={crop.x*w} y={crop.y*h} width={crop.width*w} height={crop.height*h} fill="none" stroke="white" vectorEffect="non-scaling-stroke"/>
          {(recipe.guides||[]).map((g,i)=><line key={i} pointerEvents="none" x1={g.axis==='x'?g.position*w:0} x2={g.axis==='x'?g.position*w:w} y1={g.axis==='y'?g.position*h:0} y2={g.axis==='y'?g.position*h:h} stroke="cyan" vectorEffect="non-scaling-stroke"/>)}
          {['Brush','Mask'].includes(tool)&&<circle key={tool} ref={cursor} style={{visibility:'hidden'}} pointerEvents="none" r={w*(tool==='Mask'?radius:width/2)} fill="none" stroke="white" vectorEffect="non-scaling-stroke" className="photo-brush-cursor"/>}
          {tool==='Path'&&nodes.length>0&&<g pointerEvents="none">
            <polyline points={design.pathPixels({path:{nodes,closed:false},points:[[0,0],[1,1]]},w,h).join(' ')} stroke={color} strokeWidth={w*width} fill="none"/>
            {nodes.map((n,i)=><g key={i}><line x1={n.incoming[0]*w} y1={n.incoming[1]*h} x2={n.outgoing[0]*w} y2={n.outgoing[1]*h} stroke="white" vectorEffect="non-scaling-stroke"/>
            <circle cx={n.anchor[0]*w} cy={n.anchor[1]*h} r={w*.006} fill="cyan" stroke="black" vectorEffect="non-scaling-stroke"/></g>)}</g>}
          {tool==='Select'&&<DesignGuides s={layer} w={w} h={h} onGesture={onGesture} patch={delta=>setRecipe(r=>({...r,strokes:r.strokes.map(v=>v.id===selected?{...v,...delta}:v)}))}/>}
          {tool==='Crop'&&[0,1].flatMap(i=>[0,1].map(j=><circle key={i+'-'+j} cx={(crop.x+i*crop.width)*w} cy={(crop.y+j*crop.height)*h} r={Math.max(w,h)*.009} fill="white" stroke="black" onPointerDown={e=>{
            e.stopPropagation();e.currentTarget.ownerSVGElement.setPointerCapture(e.pointerId);
            setGesture([[crop.x+(1-i)*crop.width,crop.y+(1-j)*crop.height],[crop.x+i*crop.width,crop.y+j*crop.height]]);
          }}/>))}
        </svg>}
      </div>
      </div>{photo&&resultView&&(()=>{
        const c=recipe.crop,image=recipe.imageSize||{width:Math.max(1,Math.round(c.width*w)),height:Math.max(1,Math.round(c.height*h))},canvas=recipe.canvasSize||image;
        return <svg style={{backgroundColor:recipe.delivery?.format==='jpeg'?'white':backgroundColor,aspectRatio:(recipe.delivery?.width??canvas.width)+'/'+(recipe.delivery?.height??canvas.height)}} className="mx-auto max-h-[100cqh] max-w-full" width={recipe.delivery?.width??canvas.width} height={recipe.delivery?.height??canvas.height} preserveAspectRatio="none" viewBox={'0 0 '+canvas.width+' '+canvas.height}>
          <svg x={(canvas.width-image.width)/2} y={(canvas.height-image.height)/2} width={image.width} height={image.height} viewBox={[c.x*w,c.y*h,c.width*w,c.height*h].join(' ')} preserveAspectRatio="none" overflow="hidden">
            {complex&&compositePreview.url&&<image href={compositePreview.url} width={w} height={h} preserveAspectRatio="none"/>}
            <g style={{isolation:'isolate'}} opacity={complex&&compositePreview.url?0:1}><FinishedSource url={review.artifact.fileUrl} w={w} h={h} adjustments={recipe.adjustments} effects={recipe.sourceEffects} opacity={recipe.sourceOpacity??1}/>{recipe.strokes.map(s=><LayerDrawing key={s.id} layer={s} w={w} h={h}/>)}</g></svg></svg>;
      })()}</div>
    </section><aside className="editor-properties" data-photo-panel={photo?panel:undefined} aria-label="Properties" onDragOver={allowFiles} onDrop={e=>dropImages(e,true)}>{!photo&&<h2>Properties</h2>}
      {photo ? <><nav className="inspector-tabs" aria-label="Photo properties">{(repair?['Layers','Repair','Canvas','Export']:['Layers','Canvas','Export']).map(k=><button key={k} aria-pressed={panel===k} onClick={()=>{if(k==='Repair')choose('Repair');else{if(tool==='Repair')choose('Select');setPanel(k);}}}>{k}</button>)}</nav>
        {panel==='Repair'&&repair&&<PhotoRepair surface={art.current} w={w} h={h} recipe={recipe} setRecipe={setRecipe} apply={repair} previewSelection={previewSelection}/>}
        {panel==='Layers'&&<>
         {tool==='Brush'&&<BrushPanel settings={{...brush,width}} apply={delta=>{
           if(delta.width)setWidth(delta.width);
           setBrush(old=>({...old,...delta}));
         }}/>}
         <DesignTools color={color} width={width} add={fields=>{
           const id=crypto.randomUUID(),next={...recipe,strokes:[...recipe.strokes,{id,...fields}]};
           try{mediaEdits.validateRecipe('photoEditor',next);setRecipe(next);selectLayer(id);}catch(e){setError(e.message);}
         }}/>
         <LayersPanel makeLinked={makeLinked} recipe={recipe} setRecipe={setRecipe} id={selected} select={selectLayer} addImage={()=>addImage()} sourceUrl={review.artifact.fileUrl} w={w} h={h}/>
         {project&&layer?.groupId&&<GroupControls key={layer.groupId} {...{recipe,setRecipe,project,layer,maskForSelection,w,h}} sourceUrl={review.artifact.fileUrl}/>}
         {project&&<PhotoAuthoring {...{recipe,setRecipe,layer}}/>}
         {project&&<PhotoComposite {...{recipe,setRecipe,project,layer,openChild,maskForSelection,w,h}} select={selectLayer}/>}
         {<PhotoEffects cutout={cutout} key={selected||'source'} recipe={recipe} setRecipe={setRecipe} layer={layer} sourceUrl={review.artifact.fileUrl}/>}
        <PhotoInspection analyze={analyze} layerId={selected} revision={project?.revision}/><FinishControls recipe={recipe} setRecipe={setRecipe} range={range} setTool={choose}/>
        </>}{panel==='Canvas'&&<PhotoLayout {...layoutProps}/>}{panel==='Export'&&<DeliveryControls photo recipe={recipe} setRecipe={setRecipe}/>}</> : <>
        {project&&<button className="primary-button" onClick={()=>{
          const sequence=project.sequence, first=sequence.tracks[0];
          const frames=Math.max(1,Math.round(duration*30));
          const clip={id:first.clips[0].id,filePath:null,inFrame:Math.round(recipe.startSeconds*30),frames,start:recipe.start,end:recipe.end};
          setRecipe({...recipe,timeline:{id:sequence.id,tracks:[{id:first.id,kind:'visual',clips:[clip]},...['narration','music'].map(kind=>({id:crypto.randomUUID(),kind,clips:[]}))]}});
        }}>Open multi-track timeline</button>}
        <div className="flex flex-wrap items-center gap-4">
          {video && <label>Source start (s) <input className="store-input" type="number" min="0" step="0.1" value={recipe.startSeconds} onChange={e=>{setTime(0);setRecipe({...recipe,startSeconds:Number(e.target.value)});}}/></label>}
          <label>Duration (s) <input className="store-input" type="number" min=".1" max="600" step=".1" value={recipe.duration} onChange={e=>{setTime(0);setRecipe({...recipe,duration:Number(e.target.value)});}}/></label>
          <label>Frame <select className="store-input" value={key} onChange={e=>{setPlaying(false);setKey(e.target.value);setTime(e.target.value==='start'?0:duration);}}><option value="start">Start</option><option value="end">End</option></select></label>
        </div>
        <div className="flex flex-wrap gap-4">{['zoom','x','y'].map((field,i)=><div key={field}>{range(['Zoom','Horizontal','Vertical'][i],recipe[key][field],i?0:1,i?1:4,0.01,v=>{
          setPlaying(false);setTime(key==='start'?0:duration);setRecipe({...recipe,[key]:{...recipe[key],[field]:v}});
        })}</div>)}</div>
        <div className="flex gap-4"><button className="ghost-button" onClick={()=>{if(time>=duration)setTime(0);setPlaying(!playing);}}>{playing?'Pause':'Play motion'}</button>
          {range('Timeline (s)',time,0,duration,0.033,v=>{setPlaying(false);setTime(v);})}</div>
      </>}
    </aside>
      {error && <p className="editor-notice" role="alert">{error}</p>}
  </div>;
}
