import operations from '../../electron/shared/editorOperations.cjs';
import {EffectImage} from './PhotoEffects';
import React from 'react';
import {PhotoIcon} from './PhotoRail';
import layout from '../../electron/shared/photoLayout.cjs';
import {LayerLayoutControls} from './StudioControls';
import repairNames from '../../electron/shared/photoRepair.cjs';
import {DesignFields} from './PhotoDesign';
import shapes from '../../electron/shared/photoGeometry.cjs';

export function CompositeOutline({layer:s,w,h}){
  if(!s||s.hidden||s.shape==='adjustment')return null;
  const f=layout.frame(s,w,h),m=layout.matrix(s,w,h),{center:[x,y]}=shapes.geometry(s,w,h);
  const transform=m?'matrix('+m.join(' ')+')':`translate(${x} ${y}) rotate(${s.rotation||0}) scale(${s.scale||1}) translate(${-x} ${-y})`;
  return <rect {...f} transform={transform} fill="none" stroke="#51dcdd" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" pointerEvents="none"/>;
}

export function LayerDrawing({layer:s,w,h,select,selected,endpoint}) {
  const clipId=React.useId();
  if(s.hidden||s.shape==='adjustment')return null;
  const textClip=s.shape==='text'&&s.layout?layout.frame(s,w,h):null;
  const {pts,center:[cx,cy]}=shapes.geometry(s,w,h);
  const matrix=layout.matrix(s,w,h);const transform=matrix?`matrix(${matrix.join(" ")})`:`translate(${cx} ${cy}) rotate(${s.rotation||0}) scale(${s.scale||1}) translate(${-cx} ${-cy})`;
  const fontSize=s.fontSize*w;
  let lines=[],alignX=cx;
  if(s.shape==='text'){
    const ctx=document.createElement('canvas').getContext('2d');ctx.font=fontSize+'px "'+s.font+'"';
    lines=layout.rows(s,t=>ctx.measureText(t).width);
    const block=s.wrapWidth||Math.max(...lines.map(line=>ctx.measureText(line).width+Math.max(0,Array.from(line).length-1)*(s.tracking||0)));
    alignX+=block*({center:.5,right:1}[s.align]||0);
  }
  const points=pts.map(p=>p.join(',')).join(' ');
  const x=Math.min(...pts.map(p=>p[0])),y=Math.min(...pts.map(p=>p[1]));
  const box={x,y,width:2*(cx-x),height:2*(cy-y)};
  const url=s.filePath&&'file:///'+s.filePath.replace(/\\/g,'/').split('/').map((v,i)=>i?encodeURIComponent(v):v).join('/');
  const pen={stroke:s.color,strokeWidth:s.width*w,strokeDasharray:s.dashed?[4*s.width*w,2*s.width*w].join(' '):undefined};
  return <g style={{mixBlendMode:s.effects?.blend||'normal'}} opacity={s.opacity??1} data-layer={s.id} className={selected?"photo-selected-object":undefined} transform={transform} onPointerDown={select}>
    {(s.shape==='linked'||s.shape==='path'||s.path)?<rect {...box} fill="transparent"/>:s.shape==='image'?<EffectImage effects={s.effects} href={url} {...box} preserveAspectRatio="none"/>:
      s.shape==='rectangle'?<rect {...box} fill="transparent" {...pen}/>:
      s.shape==='ellipse'?<ellipse cx={cx} cy={cy} rx={box.width/2} ry={box.height/2} fill="transparent" {...pen}/>:
      s.shape==='text'?<g clipPath={textClip?'url(#'+clipId+')':undefined}>
      {textClip&&<defs><clipPath id={clipId}><rect {...textClip}/></clipPath></defs>}
      <text stroke={s.outline} strokeWidth={fontSize*.09} paintOrder="stroke" style={{filter:s.shadow?'drop-shadow('+fontSize*.09+'px '+fontSize*.09+'px 0 '+s.shadow+')':undefined}} x={cx} y={cy} dominantBaseline="text-before-edge" fontFamily={s.font} fontWeight={s.bold?700:400} fontStyle={s.italic?'italic':'normal'} textDecoration={[s.underline?'underline':'',s.strikeout?'line-through':''].join(' ')} fontSize={fontSize} fill={s.color}>
      {lines.map((line,i)=><tspan key={i} x={alignX} y={cy+i*fontSize*(s.lineSpacing||1.2)} textAnchor={{center:'middle',right:'end'}[s.align]||'start'} letterSpacing={s.tracking||0}>{line}</tspan>)}</text></g>:
      <><polyline points={points} fill="none" stroke="transparent" strokeWidth={Math.max(w*.02,s.width*w)} />
      <polyline points={points} fill="none" {...pen} strokeLinecap="round" strokeLinejoin="round"/>
      {pts.length===1&&<circle cx={cx} cy={cy} r={s.width*w/2} fill={s.color}/>}</>}
    {selected&&!s.locked&&['line','arrow'].includes(s.shape)&&pts.slice(0,2).map(([x,y],i)=><circle key={i} cx={x} cy={y} r={w*.009} fill="white" stroke="#007d77" onPointerDown={e=>endpoint(e,i)}/>)}
  </g>;
}
export function LayersPanel({recipe,setRecipe,id,select,addImage,w,h,sourceUrl,makeLinked}) {
  const items=recipe.strokes,i=items.findIndex(x=>x.id===id),s=items[i];
  const [members,setMembers]=React.useState([]);
  function group(groupId){
    const chosen=items.filter(x=>members.includes(x.id)||x.id===id);
    const ids=new Set(chosen.map(x=>x.groupId).filter(Boolean));
    const affected=items.filter(x=>chosen.includes(x)||ids.has(x.groupId));
    if(affected.some(x=>x.locked))return;
    setRecipe({...recipe,strokes:items.map(x=>affected.includes(x)?{...x,groupId}:x)});
    setMembers([]);
  }
  const groups=[...new Set(items.map(x=>x.groupId).filter(Boolean))];
  const update=patch=>setRecipe(r=>{
    const next=structuredClone(r);
    operations.apply(next,{kind:'patchLayer',id,patch});
    return next;
  });
  function move(delta){
    const swap=[...items];
    [swap[i],swap[i+delta]]=[swap[i+delta],swap[i]];
    setRecipe({...recipe,strokes:swap});
  }
  function duplicate(){
    const copy={...s,id:crypto.randomUUID(),locked:false};
    setRecipe({...recipe,strokes:[...items.slice(0,i+1),copy,...items.slice(i+1)]});select(copy.id);
  }
  const list=React.useRef(null);
  React.useEffect(()=>{
    const row=list.current?.querySelector('[aria-current="true"]');
    if(!row)return;
    const top=row.offsetTop,box=list.current;
    if(top<box.scrollTop)box.scrollTop=top;
    else if(top+row.offsetHeight>box.scrollTop+box.clientHeight)box.scrollTop=top+row.offsetHeight-box.clientHeight;
  },[id]);
  function reorder(from,to){
    if(from<0||to<0||from===to||items.slice(Math.min(from,to),Math.max(from,to)+1).some(v=>v.locked))return;
    const next=[...items];next.splice(to,0,next.splice(from,1)[0]);setRecipe({...recipe,strokes:next});
  }
  function toggle(layer,patch){
    setRecipe(r=>({...r,strokes:r.strokes.map(x=>x.id===layer.id?{...x,...patch}:x)}));
  }
  function label(layer,index){
    if(layer.name)return layer.name;
    if(layer.repairMode)return repairNames[layer.repairMode]+' '+items.slice(0,index+1).filter(s=>s.repairMode===layer.repairMode).length;
    const kind=layer.shape||'brush';
    if(kind==='text'&&layer.text.trim())return layer.text.split('\n')[0];
    if(kind==='image')return layer.filePath.split(/[\\/]/).pop();
    return kind[0].toUpperCase()+kind.slice(1)+' '+items.slice(0,index+1).filter(v=>(v.shape||'brush')===kind).length;
  }
  return <section className="photo-layers">
    <header><h2>Layers</h2><button onClick={addImage}>+ Image layer</button></header>
    <div className="photo-layer-list" ref={list}>{[...items].reverse().map((layer,n)=>{
      const index=items.length-1-n,name=label(layer,index),kind=layer.shape||'brush';
      return <div className="photo-layer-row" key={layer.id} aria-current={layer.id===id} draggable={!layer.locked}
        onDragStart={e=>{e.dataTransfer.setData('application/x-hub-layer',layer.id);e.dataTransfer.effectAllowed='move';}}
        onDragOver={e=>{if(!layer.locked&&e.dataTransfer.types.includes('application/x-hub-layer'))e.preventDefault();}}
        onDrop={e=>{e.preventDefault();reorder(items.findIndex(x=>x.id===e.dataTransfer.getData('application/x-hub-layer')),index);}}>
        <button className="photo-layer-name" onClick={()=>select(layer.id)} title={name} aria-pressed={layer.id===id}><PhotoIcon name={kind[0].toUpperCase()+kind.slice(1)}/><span>{name}</span>{layer.groupId&&<small>G{groups.indexOf(layer.groupId)+1}</small>}</button>
        <button disabled={layer.locked} title={(layer.hidden?'Show ':'Hide ')+name} aria-label={(layer.hidden?'Show ':'Hide ')+name} onClick={()=>toggle(layer,{hidden:!layer.hidden})}><PhotoIcon name={layer.hidden?'Hidden':'Eye'}/></button>
        <button aria-label={(layer.locked?'Unlock ':'Lock ')+name} title={(layer.locked?'Unlock ':'Lock ')+name} onClick={()=>toggle(layer,{locked:!layer.locked})}><PhotoIcon name={layer.locked?'Lock':'Unlock'}/></button>
      </div>;
    })}<div className="photo-layer-row" aria-current={!s}><button className="photo-layer-name" aria-pressed={!s} onClick={()=>select('')}><img src={sourceUrl} alt=""/>Source image</button></div></div>
    <h3>{s?label(s,i):'Source image'}</h3>
    {!s&&<label className="photo-slider"><span>Source opacity</span><output>{Math.round((recipe.sourceOpacity??1)*100)}%</output><input type="range" min="0" max="1" step=".01" value={recipe.sourceOpacity??1} onChange={e=>setRecipe({...recipe,sourceOpacity:+e.target.value})}/></label>}
    {s&&<div className="space-y-2">
      <div className="flex flex-wrap gap-2">


        <button className="ghost-button" disabled={items.slice(i+1).some(x=>x.locked)} onClick={duplicate}>Duplicate</button>
        <button className="ghost-button" disabled={s.locked||!i||items[i-1].locked} onClick={()=>move(-1)}>Lower</button>
        <button className="ghost-button" disabled={s.locked||i===items.length-1||items[i+1].locked} onClick={()=>move(1)}>Raise</button>
        <button className="ghost-button" disabled={s.locked||items.slice(i+1).some(x=>x.locked)} onClick={()=>{setRecipe({...recipe,strokes:items.filter(x=>x.id!==id)});select('');}}>Delete</button>
      </div>
      {makeLinked&&<button disabled={s.locked} onClick={async()=>{
        const ids=[...new Set([id,...members])];const result=await makeLinked(ids,s.name||label(s,i));
        if(result?.affectedIds){setMembers([]);select(result.affectedIds[0]);}
      }}>Make selected layers a shared document</button>}
      <DesignFields key={s.id} s={s} items={items} patch={update}/>
      {s.shape!=='adjustment'&&<LayerLayoutControls layer={s} w={w} h={h} update={update} ids={[...new Set([id,...members])]} recipe={recipe} setRecipe={setRecipe}/>}<details><summary>Select and group layers</summary><div className="photo-group-members">
        {items.map((x,i)=><label key={x.id} className="mr-2"><input type="checkbox" disabled={x.locked||x.id===id} checked={members.includes(x.id)||x.id===id} onChange={e=>setMembers(e.target.checked?[...members,x.id]:members.filter(v=>v!==x.id))}/>{i+1}. {x.shape||'Brush'}</label>)}
        </div><div className="photo-actions"><button disabled={s.locked||!members.some(v=>v!==id&&items.some(x=>x.id===v))} onClick={()=>group(crypto.randomUUID())}>Group selected</button>
        {s.groupId&&<button disabled={items.some(x=>x.groupId===s.groupId&&x.locked)} onClick={()=>setRecipe({...recipe,strokes:items.map(x=>x.groupId===s.groupId?{...x,groupId:undefined}:x)})}>Ungroup</button>}</div>
      </details>
      <fieldset disabled={s.locked} className="flex flex-wrap items-center gap-2">
        <label className="photo-slider"><span>Opacity</span><output>{Math.round((s.opacity??1)*100)}%</output><input type="range" min="0" max="1" step=".01" value={s.opacity??1} onChange={e=>update({opacity:+e.target.value})}/></label>
        {s.shape!=='adjustment'&&<><label className="photo-slider"><span>Size</span><output>{Number((s.scale||1).toFixed(2))}×</output><input type="range" min=".05" max="5" step=".05" value={s.scale||1} onChange={e=>update({scale:+e.target.value})}/></label>
        <label className="photo-slider"><span>Rotation</span><output>{s.rotation||0}°</output><input type="range" min="-180" max="180" step="1" value={s.rotation||0} onChange={e=>update({rotation:+e.target.value})}/></label></>}
        {!['image','linked','adjustment'].includes(s.shape)&&<label>{s.shape==='text'?'Fill':'Stroke'} <input aria-label="Layer color" type="color" value={s.color} onChange={e=>update({color:e.target.value})}/></label>}
        {s.shape==='text'&&<label>Font size (px) <input type="number" className="store-input w-24" min={Math.ceil(.005*w)} max={Math.max(1,Math.floor(.5*w))} key={id+s.fontSize} defaultValue={Math.round(s.fontSize*w)} onBlur={e=>{if(e.target.value&&e.target.validity.valid)update({fontSize:Math.min(.5,Math.max(.005,+e.target.value/w))});}}/></label>}
        {!['image','text','linked','adjustment'].includes(s.shape)&&<label><input type="checkbox" checked={!!s.dashed} onChange={e=>update({dashed:e.target.checked})}/> Dashed</label>}
        {s.shape==='text'&&<><div className="photo-actions">{['bold','italic','underline','strikeout'].map(k=><label key={k}><input type="checkbox" checked={!!s[k]} onChange={e=>update({[k]:e.target.checked})}/>{k}</label>)}</div>
          <label>Highlight text (case sensitive)<input className="store-input" maxLength={100} disabled={!s.emphasis&&!!(s.path||s.tracking||s.kerning?.some(Boolean))} value={s.emphasis?.word||''} placeholder="One word" onChange={e=>{const word=e.target.value.replace(/\s/g,'');update({emphasis:word?{color:'#ffd244',bold:true,...s.emphasis,word}:undefined});}}/></label>
          {s.emphasis&&<><input type="color" aria-label="Highlight color" value={s.emphasis.color} onChange={e=>update({emphasis:{...s.emphasis,color:e.target.value}})}/>
            {['bold','italic'].map(k=><label key={k}><input type="checkbox" checked={!!s.emphasis[k]} onChange={e=>update({emphasis:{...s.emphasis,[k]:e.target.checked}})}/>Highlight {k}</label>)}</>}
          <label>Paragraph gap (px)<input type="number" min={0} max={1024} value={s.paragraphSpacing||0} onChange={e=>update({paragraphSpacing:+e.target.value})}/></label></>}
        {s.shape==='text'&&['outline','shadow'].map(k=><label key={k}><input type="checkbox" checked={!!s[k]} onChange={e=>update({[k]:e.target.checked?'#000000':undefined})}/> {k} <input type="color" disabled={!s[k]} value={s[k]||'#000000'} onChange={e=>update({[k]:e.target.value})}/></label>)}
        {s.shape==='text'&&<><textarea aria-label="Layer text" className="store-input" value={s.text} maxLength={2000} onChange={e=>update({text:e.target.value})}/>
          <label>Local font <input className="store-input" list="editor-fonts" defaultValue={s.font} key={id+s.font} onBlur={e=>{if(e.target.value.trim())update({font:e.target.value.trim()});}}/></label>
          <datalist id="editor-fonts">{['Segoe UI','Arial','Georgia','Times New Roman','Verdana','Consolas','Impact','Calibri'].map(f=><option key={f}>{f}</option>)}</datalist></>}
      </fieldset>
    </div>}
  </section>;
}
