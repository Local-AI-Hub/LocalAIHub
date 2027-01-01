import React,{useState,useEffect,useRef} from 'react';
import design from '../../electron/shared/photoDesign.cjs';
import cutout from '../../electron/shared/cutout.cjs';
import layout from '../../electron/shared/photoLayout.cjs';
import geometry from '../../electron/shared/photoGeometry.cjs';

const initial=()=>({closed:false,nodes:[{anchor:[.08,.7],outgoing:[.26,.15]},{anchor:[.92,.7],incoming:[.74,.15]}]});
const gradient=(type,color)=>({type,from:type==='linear'?[0,.5]:[.5,.5],to:[1,.5],stops:[{at:0,color},{at:1,color:'#fac861'}]});
const replace=(a,i,v)=>a.map((item,j)=>i===j?v:item);
function Range({label,value,min=0,max=1,step=.01,change}){
  return <label className="photo-slider"><span>{label}</span><output>{Number(value.toFixed(3))}</output><input type="range" min={min} max={max} step={step} value={value} onChange={e=>change(+e.target.value)}/></label>;
}
function BrushFields({brush,patch}){
  return <><Range label="Dab spacing" value={brush.spacing} min={.05} max={2} change={spacing=>patch({spacing})}/>
    <Range label="Hardness" value={brush.hardness} change={hardness=>patch({hardness})}/>
    <Range label="Flow" min={.01} value={brush.flow} change={flow=>patch({flow})}/>
    <label>Pen pressure<select value={brush.pressure} onChange={e=>patch({pressure:e.target.value})}>{['off','size','opacity','both'].map(k=><option key={k}>{k}</option>)}</select></label></>;
}
export function BrushPanel({settings,apply}){
  const [name,setName]=useState(''),[items,setItems]=useState([]),[message,setMessage]=useState('');
  async function run(action){
    const result=await window.localAIHub.editorProjects.presets({type:'brush',action,name,brush:settings});
    if(result.ok){setItems(result.data.presets);setMessage(action==='save'?'Brush saved.':'');}
    else setMessage(result.message);
  }
  useEffect(()=>{run('list');},[]);
  return <details open className="design-controls"><summary>Brush settings</summary>
    <Range label="Width (% of image)" min={.1} max={5} step={.1} value={settings.width*100} change={v=>apply({width:v/100})}/>
    <Range label="Opacity" value={settings.opacity} change={opacity=>apply({opacity})}/>
    <BrushFields brush={settings} patch={apply}/>
    <small>Pressure uses pen samples only. Mouse strokes use full size and opacity.</small>
    <select aria-label="Load brush" value="" onChange={e=>{const item=items[+e.target.value];if(item){apply(item.brush);setName(item.name);}}}><option value="" disabled>Load brush…</option>{items.map((p,i)=><option value={i} key={p.name}>{p.name}</option>)}</select>
    <input className="store-input" aria-label="Brush name" placeholder="Brush name" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/>
    <div className="photo-actions"><button disabled={!name.trim()} onClick={()=>run('save')}>Save brush</button><button disabled={!items.some(p=>p.name===name)} onClick={()=>run('remove')}>Remove</button></div>{message&&<small>{message}</small>}
  </details>;
}
export function DesignTools({add,color,width}){
  return <div className="photo-actions"><button onClick={()=>add({shape:'path',color,width,points:[[.1,.1],[.9,.9]],path:initial()})}>+ Pen path</button>
    <button onClick={()=>add({shape:'rectangle',color,width,points:[[0,0],[1,1]],fill:gradient('linear',color),noStroke:true})}>+ Gradient</button></div>;
}
function Fill({s,patch}){
  const f=s.fill,type=f?.type||(f?'solid':'none');
  const set=changes=>patch({fill:{...f,...changes}});
  function insert(){
    const stops=f.stops.slice();
    let gap=0,index=0;
    for(let i=1;i<stops.length;i++)if(stops[i].at-stops[i-1].at>gap){gap=stops[i].at-stops[i-1].at;index=i;}
    stops.splice(index,0,{at:(stops[index-1].at+stops[index].at)/2,color:'#ffffff',opacity:1});set({stops});
  }
  return <>
    <label>Fill<select value={type} onChange={e=>{
      const t=e.target.value;
      patch({noStroke:t==='none'?false:s.noStroke,fill:t==='none'?undefined:t==='solid'?s.color:f?.type?{...f,type:t}:gradient(t,s.color)});
    }}>{['none','solid','linear','radial'].map(t=><option key={t}>{t}</option>)}</select></label>
    {f&&<label><input type="checkbox" checked={!s.noStroke} onChange={e=>patch({noStroke:!e.target.checked})}/> Stroke outline</label>}
    {type==='solid'&&<input aria-label="Fill color" type="color" value={f} onChange={e=>patch({fill:e.target.value})}/>}
    {f?.type&&<><small>Drag the two gold handles on the canvas to set the gradient.</small>
      {f.stops.map((stop,i)=>{
        const edit=delta=>set({stops:replace(f.stops,i,{...stop,...delta})});
        return <div key={i} className="design-stop"><label>Stop {i+1} <input type="color" value={stop.color} onChange={e=>edit({color:e.target.value})}/></label>
          <button disabled={f.stops.length<=2} onClick={()=>set({stops:f.stops.filter((_,j)=>j!==i)})}>Remove</button>
          <Range label="Position" value={stop.at} step={.001} min={i?f.stops[i-1].at+.001:0} max={i+1<f.stops.length?f.stops[i+1].at-.001:1} change={at=>edit({at})}/>
          <Range label="Opacity" value={stop.opacity??1} change={opacity=>edit({opacity})}/></div>;
      })}<button disabled={f.stops.length>=16} onClick={insert}>Add stop</button></>}
  </>;
}
function PathFields({s,patch}){
  const p=s.path,n=p.nodes;
  const [pick,setPick]=useState(0),i=Math.min(pick,n.length-1);
  const change=delta=>patch({path:{...p,...delta}});
  function split(){
    const j=(i+1)%n.length,a=n[i],b=n[j];
    const [outgoing,incoming,anchor,right,left]=cutout.split(a.anchor,a.outgoing||a.anchor,b.incoming||b.anchor,b.anchor);
    const nodes=n.slice();nodes[i]={...a,outgoing};nodes[j]={...b,incoming:left};
    nodes.splice(i+1,0,{anchor,incoming,outgoing:right});change({nodes});setPick(i+1);
  }
  return <><small>Drag cyan anchors and white handles. Select a point below to split its next segment or extend the path.</small>
    <label>Anchor<select value={i} onChange={e=>setPick(+e.target.value)}>{n.map((_,j)=><option key={j} value={j}>{j+1}</option>)}</select></label>
    <div className="photo-actions">
      <button disabled={n.length===256||(!p.closed&&i===n.length-1)} onClick={split}>Split</button>
      <button disabled={n.length===256} onClick={()=>{change({nodes:[...n,{anchor:[.5,.9],incoming:[.4,.9],outgoing:[.6,.9]}]});setPick(n.length);}}>Extend</button>
      <button disabled={n.length<=(p.closed?3:2)} onClick={()=>change({nodes:n.filter((_,j)=>j!==i)})}>Remove</button>
      <button onClick={()=>{const [x,y]=n[i].anchor;change({nodes:replace(n,i,{anchor:[x,y],incoming:[Math.max(0,x-.1),y],outgoing:[Math.min(1,x+.1),y]})});}}>Reset handles</button>
    </div>
    <label><input type="checkbox" disabled={n.length<3} checked={p.closed} onChange={e=>patch({path:{...p,closed:e.target.checked},noStroke:e.target.checked?s.noStroke:false})}/> Closed path</label>
    {s.shape==='text'&&<><Range label="Start offset" value={p.offset||0} change={offset=>change({offset})}/>
      <label><input type="checkbox" checked={!!p.reverse} onChange={e=>change({reverse:e.target.checked})}/> Reverse direction</label>
      <button onClick={()=>patch({path:undefined,points:[s.points[0]]})}>Return to straight text</button></>}
  </>;
}
function Glyphs({s,patch}){
  const [page,setPage]=useState(0),[font,setFont]=useState(null),[at,setAt]=useState(0);
  const glyphs=Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(s.text),v=>v.segment);
  const i=Math.min(at,glyphs.length-1);
  useEffect(()=>{
    let active=true;
    window.localAIHub.editorProjects.glyphs({font:s.font,offset:page*96}).then(r=>{if(active)setFont(r.ok?r.data:{error:r.message});});
    return ()=>{active=false;};
  },[page,s.font]);
  function insert(code){
    const list=glyphs.slice();list.splice(i+1,0,String.fromCodePoint(code));
    const kerning=glyphs.map((_,j)=>s.kerning?.[j]||0);kerning.splice(i+1,0,0);
    patch({text:list.join(''),kerning});setAt(i+1);
  }
  return <>
    {font?.missing&&<p role="alert">Font unavailable. Rendering in Segoe UI until you choose another installed font.</p>}
    <Range label="Baseline shift (px)" min={-256} max={256} step={1} value={s.baseline||0} change={baseline=>patch({baseline})}/>
    <label>Glyph<select value={i} onChange={e=>setAt(+e.target.value)}>{glyphs.map((g,j)=><option value={j} key={j}>{j+1} · {g}</option>)}</select></label>
    <Range label="Kern before (px)" min={-100} max={100} step={1} value={s.kerning?.[i]||0} change={v=>patch({kerning:glyphs.map((_,j)=>j===i?v:s.kerning?.[j]||0)})}/>
    <details><summary>Insert after glyph</summary>{font?.error}
      <div className="design-glyphs">{font?.codes?.map(code=><button key={code} disabled={s.text.length>1998} style={{fontFamily:font.missing?'Segoe UI':s.font}} title={'U+'+code.toString(16).toUpperCase()} onClick={()=>insert(code)}>{String.fromCodePoint(code)}</button>)}</div>
      <button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> <button disabled={!font||96*(page+1)>=font.total} onClick={()=>setPage(page+1)}>Next</button>
    </details>
  </>;
}
export function DesignFields({s,patch,items}){
  if(!['path','text','brush','image','ellipse','rectangle'].includes(s.shape||'brush'))return null;
  return <fieldset disabled={s.locked} className="design-controls">
    {s.shape==='image'&&<label>Warp<select value={s.warp?.mode||'none'} onChange={e=>{const mode=e.target.value;patch({warp:mode==='none'?undefined:{mode,points:design.grid(mode)}});}}>{['none','perspective','mesh'].map(v=><option key={v}>{v}</option>)}</select></label>}
    {s.warp?.mode==='mesh'&&['columns','rows'].map(axis=>{
      const cols=s.warp.columns??Math.sqrt(s.warp.points.length),rows=s.warp.points.length/cols;
      return <label key={axis}>Reset mesh {axis}<select value={axis==='columns'?cols:rows} onChange={e=>{
        const n=axis==='columns'?+e.target.value:cols,m=axis==='rows'?+e.target.value:rows;
        patch({warp:{mode:'mesh',columns:n,points:Array.from({length:n*m},(_,i)=>[i%n/(n-1),Math.floor(i/n)/(m-1)])}});
      }}>{[3,4,5,6,7,8,9].map(n=><option key={n}>{n}</option>)}</select></label>;
    })}
    {s.warp&&<><small>Drag the grid points inside the image. Folded cells are blocked.</small><button onClick={()=>patch({warp:{mode:s.warp.mode,points:design.grid(s.warp.mode)}})}>Reset grid</button></>}
    {s.shape==='text'&&<><Glyphs key={s.font} s={s} patch={patch}/>
      {!s.path&&<select aria-label="Text on path" value="" onChange={e=>{
        const source=items.find(l=>l.id===e.target.value);
        patch({path:source?.path||initial(),points:source?.points||[[.1,.1],[.9,.9]],layout:source?.layout,rotation:source?.rotation,scale:source?.scale});
      }}><option value="" disabled>Text on path…</option><option value="new">New curve</option>{items.filter(v=>v.shape==='path').map((v,j)=><option key={v.id} value={v.id}>Copy {v.name||'path '+(j+1)}</option>)}</select>}</>}
    {s.path&&<PathFields s={s} patch={patch}/>}
    {(s.shape==='rectangle'||s.shape==='ellipse'||s.shape==='path'&&s.path.closed)&&<Fill s={s} patch={patch}/>}
    {(!s.shape||s.shape==='brush')&&<BrushFields brush={s.brush||design.defaults} patch={delta=>patch({brush:{...design.defaults,...s.brush,...delta}})}/>}
  </fieldset>;
}

export function DesignGuides({s,w,h,patch,onGesture}){
  const drag=useRef(null);
  if(!s||s.hidden||s.locked||!(s.path||s.warp||s.fill?.type))return null;
  const f=layout.frame(s,w,h),m=layout.matrix(s,w,h),{center:[x,y]}=geometry.geometry(s,w,h);
  const transform=m?'matrix('+m.join(' ')+')':'translate('+x+' '+y+') rotate('+(s.rotation||0)+') scale('+(s.scale||1)+') translate('+(-x)+' '+(-y)+')';
  const xy=([u,v])=>[f.x+f.width*u,f.y+f.height*v];
  const line=(a,b,key,color='#b6efff')=><polyline key={key} points={[xy(a),xy(b)].join(' ')} stroke={color} vectorEffect="non-scaling-stroke" pointerEvents="none"/>;
  function dot(p,key,change,fill='#53e4ea'){
    const [cx,cy]=xy(p);
    return <circle key={key} cx={cx} cy={cy} r={Math.max(w,h)*.008} fill={fill} stroke="#17212c" vectorEffect="non-scaling-stroke" style={{cursor:'crosshair'}}
      onPointerDown={e=>{e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);drag.current={key,change};onGesture(true);}}
      onPointerMove={e=>{
        if(drag.current?.key!==key)return;
        e.stopPropagation();
        const pos=new DOMPoint(e.clientX,e.clientY).matrixTransform(e.currentTarget.getScreenCTM().inverse());
        const point=[(pos.x-f.x)/f.width,(pos.y-f.y)/f.height].map(v=>Math.min(1,Math.max(0,v)));
        const delta=drag.current.change(point);
        try{design.validate({...s,...delta},s.shape);}catch{return;}
        patch(delta);
      }}
      onLostPointerCapture={()=>{drag.current=null;onGesture(false);}}/>;
  }
  const path=s.path,warp=s.warp,fill=s.fill,grid=warp?.points,n=warp?.columns??Math.sqrt(grid?.length||0);
  return <g transform={transform}>
    {path&&<><polyline points={design.pathPixels(s,w,h).join(' ')} stroke="#66ebf2" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" fill="none" pointerEvents="none"/>
      {path.nodes.map((node,i)=><g key={i}>
        {['incoming','outgoing'].map(k=>node[k]&&<g key={k}>{line(node.anchor,node[k],k)}{dot(node[k],k+i,p=>({path:{...path,nodes:replace(path.nodes,i,{...node,[k]:p})}}),'white')}</g>)}
        {dot(node.anchor,'a'+i,p=>{
          const moved={anchor:p};
          for(const k of ['incoming','outgoing'])if(node[k])moved[k]=node[k].map((v,j)=>Math.max(0,Math.min(1,v+p[j]-node.anchor[j])));
          return {path:{...path,nodes:replace(path.nodes,i,moved)}};
        })}
      </g>)}</>}
    {warp&&grid.map((p,i)=><g key={i}>{i%n>0&&line(grid[i-1],p,'h')}{i>=n&&line(grid[i-n],p,'v')}{dot(p,'w'+i,point=>({warp:{...warp,points:replace(grid,i,point)}}))}</g>)}
    {fill?.type&&<>{line(fill.from,fill.to,'gradient','#ffd669')}{['from','to'].map(k=>dot(fill[k],k,point=>({fill:{...fill,[k]:point}}),'#ffd669'))}</>}
  </g>;
}
