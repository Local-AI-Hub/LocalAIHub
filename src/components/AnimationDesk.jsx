import React,{useState,useRef} from 'react';
import anim from '../../electron/shared/animation.cjs';
import character from '../../electron/shared/character.cjs';

const channels=['position','rotation','scale'],zero=[0,0,0];
const time=anim.frame;
const tag=(lane,f)=>lane.uid+':'+f;
function lanes(o){
  const rows=[];
  function add(root,layer,channel,keys){
    rows.push({uid:[o.id,layer?.id||'',channel].join(':'),o,root,layer,channel,keys:keys||[]});
  }
  for(const root of [o,o.rig].filter(Boolean)){
    for(const l of [null,...(root.layers||[])]){
      const source=l||root;
      if(root===o)for(const c of channels)add(root,l,c,source.tracks[c]);
      else add(root,l,'pose',source.keys);
    }
  }
  return rows;
}
function saveLane(lane,keys,edit){
  const {o,root,layer,channel}=lane;
  const patch=channel==='pose'?{keys}:{tracks:{...(layer||o).tracks,[channel]:keys}};
  saveRoot(o,root,layer?{layers:root.layers.map(l=>l===layer?{...l,...patch}:l)}:patch,edit);
}
function saveRoot(o,root,patch,edit){
  edit(o.id,root===o?patch:{rig:{...root,...patch},clip:-1});
}
function Layers({o,edit,Field,frame,end,focus}){
  return [o,o.rig].filter(Boolean).map((root,i)=>{
    const list=root.layers||[],save=layers=>saveRoot(o,root,{layers},edit);
    function add(){
      const l={id:crypto.randomUUID(),name:(i?'Body ':'Motion ')+(list.length+1),weight:1,mode:'add',enabled:true,
        start:0,end:Math.max(frame,end),fadeIn:0,fadeOut:0,...(i?{keys:[]}:{tracks:{}})};
      save([...list,l]);focus(o.id+':'+l.id+':'+(i?'pose':'position'));
    }
    return <div key={i}><button onClick={add}>+ {i?'Pose':'Transform'} layer</button>
      {list.map((l,j)=>{
        const patch=p=>save(list.map(v=>v===l?{...v,...p}:v));
        const shift=d=>{const a=list.slice();a.splice(j,1);a.splice(j+d,0,l);save(a);};
        return <div className="ad-bar" key={l.id}>
          <button aria-pressed={l.enabled} onClick={()=>patch({enabled:!l.enabled})}>{l.enabled?'On':'Muted'}</button>
          {i===1&&<button aria-pressed={l.includeOffset!==false} onClick={()=>patch({includeOffset:l.includeOffset===false})}>Hip travel {l.includeOffset===false?'off':'on'}</button>}
          <Field aria-label="Layer name" value={l.name} save={name=>patch({name})}/>
          <select aria-label="Blend mode" value={l.mode} onChange={e=>patch({mode:e.target.value})}><option value="add">Add</option><option value="replace">Replace</option></select>
          {['weight','start','end','fadeIn','fadeOut'].map(k=><label key={k}>{k} <Field type="number" min={0} max={k==='weight'?1:100000} step={k==='weight'?.05:1} value={l[k]} save={v=>patch({[k]:v})}/></label>)}
          <button disabled={!j} onClick={()=>shift(-1)}>Earlier</button><button disabled={j===list.length-1} onClick={()=>shift(1)}>Later</button>
          <button onClick={()=>save(list.filter(v=>v!==l))}>Delete layer</button>
        </div>;
      })}</div>;
  });
}
export default function AnimationDesk({project,id,pick,frame,end,jump,update,edit,Field,busy,info}){
  const [all,showAll]=useState(false),[selection,select]=useState([]),[uid,focus]=useState(''),[tab,setTab]=useState('Sheet');
  const [delta,offset]=useState(1),[factor,scale]=useState(2),[snap,setSnap]=useState(1),[span,zoom]=useState(0),[left,pan]=useState(0);
  const [controls,setControls]=useState([.2,.8]),[axis,setAxis]=useState(0),[joint,setJoint]=useState('offset');
  const graphDrag=useRef(null),[dragValue,preview]=useState(null);
  const drag=useRef(null),o=project.objects.find(v=>v.id===id);
  const rows=React.useMemo(()=>project.objects.filter(v=>all||!id||v===o).flatMap(lanes),[project,all,id,o]);
  const lane=rows.find(l=>l.uid===uid&&l.o===o)||rows.find(l=>l.o===o)||rows[0];
  const times=React.useMemo(()=>rows.flatMap(l=>l.keys.map(time)).sort((a,b)=>a-b),[project,id,all]);
  const [page,setPage]=useState(0);
  const extent=Math.max(1,end,times.at(-1)||0);
  const selected=new Set(selection),width=span||extent,start=span?Math.min(left,Math.max(0,extent-span)):0,last=Math.min(100000,start+width);
  const x=f=>100*(f-start)/width;
  const at=e=>{const r=e.currentTarget.getBoundingClientRect();return Math.max(0,Math.min(100000,Math.round((start+(e.clientX-r.left)*width/r.width)/snap)*snap));};
  const pages=tab==='Graph'?1:Math.max(1,Math.ceil(rows.length/40));
  const current=Math.min(page,pages-1);
  const shown=tab==='Graph'?[lane].filter(Boolean):rows.slice(current*40,current*40+40);
  const active=shown.flatMap(l=>l.keys.filter(k=>selected.has(tag(l,time(k)))).map(k=>time(k)));
  const rangeStart=useRef(null);
  function selectRange(a,b){
    select(shown.flatMap(l=>l.keys.map(time).filter(f=>f>=Math.min(a,b)&&f<=Math.max(a,b)).map(f=>tag(l,f))));
  }
  function batch(action,patch={},set=selected){
    const ops=[];
    for(const l of shown){
      const frames=l.keys.map(time).filter(f=>set.has(tag(l,f)));
      if(frames.length)ops.push({op:'animate',id:l.o.id,patch:{channel:l.channel,layerId:l.layer?.id,frames,action,...patch}});
    }
    if(ops.length){update(ops);if(action!=='curve')select([]);}
  }
  const choose=l=>{if(o!==l.o)setJoint('offset');focus(l.uid);pick(l.o.id);};
  const visible=l=>l.keys.map(time).filter(f=>f>=start&&f<=last);
  function pointer(e,l,f){
    e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
    const key=tag(l,f),toggle=e.ctrlKey||e.metaKey||e.shiftKey;
    const next=toggle?(selected.has(key)?selection.filter(v=>v!==key):[...selection,key]):selected.has(key)?selection:[key];
    select(next);choose(l);jump(f);drag.current={x:e.clientX,next,copy:e.altKey};
  }
  function drop(e){
    if(!drag.current)return;
    const {x,next,copy}=drag.current;drag.current=null;
    const d=Math.round((e.clientX-x)*width/e.currentTarget.parentElement.clientWidth/snap)*snap;
    if(d)batch(copy?'copy':'move',{delta:d},new Set(next));
  }
  const body=lane?.channel==='pose',source=lane?.layer||lane?.root;
  const pose=body&&character.basePose(source,frame,lane.o.curve);
  const val=body?(joint==='offset'?pose.offset:pose.rotations[joint]||zero):lane&&(anim.sample(lane.keys,frame,lane.o.curve)||
    (lane.layer?.mode==='add'?(lane.channel==='scale'?[1,1,1]:zero):lane.o[lane.channel]));
  const graphPoint=k=>body?(joint==='offset'?k.offset:k.rotations[joint]||zero):k[1];
  function graphMove(e){
    const d=graphDrag.current;
    if(!d)return;
    const value=d.initial+(d.y-e.clientY)*Math.max(1,high-low)/(d.height*.8);
    d.value=lane.channel==='scale'?Math.max(.001,value):value;
    preview({f:time(d.key),value:d.value});
  }
  function graphEnd(){
    const d=graphDrag.current;
    graphDrag.current=null;preview(null);
    if(!d||d.value==null)return;
    const v=graphPoint(d.key).map((a,i)=>i===axis?+d.value.toFixed(5):a);
    const key=body?{...d.key,...(joint==='offset'?{offset:v}:{rotations:{...d.key.rotations,[joint]:v}})}:[time(d.key),v,...d.key.slice(2)];
    saveLane(lane,lane.keys.map(k=>k===d.key?key:k),edit);
  }
  function keyValue(v){
    const old=lane.keys.find(k=>time(k)===frame);
    const k=body?{...pose,...(joint==='offset'?{offset:v}:{rotations:{...pose.rotations,[joint]:v}})}:[frame,v,...(old?.slice(2)||[])];
    saveLane(lane,[...lane.keys.filter(q=>time(q)!==frame),k].sort((a,b)=>time(a)-time(b)),edit);
  }
  const plot=tab==='Graph'&&lane&&Array.from({length:241},(_,i)=>{
    const f=start+width*i/240;
    if(!body)return (anim.sample(lane.keys,f,lane.o.curve)||val)[axis];
    const p=character.basePose(source,f,lane.o.curve);
    return (joint==='offset'?p.offset:p.rotations[joint]||zero)[axis];
  });
  const low=plot&&Math.min(...plot),high=plot&&Math.max(...plot),y=v=>high===low?50:90-80*(v-low)/(high-low);
  return <fieldset disabled={busy} className="anim-desk">
    <div className="ad-bar">
      {['Sheet','Graph','Layers'].map(n=><button key={n} aria-pressed={tab===n} onClick={()=>setTab(n)}>{n==='Sheet'?'Dope sheet':n}</button>)}
      <label><input type="checkbox" checked={all} onChange={()=>{showAll(!all);select([]);}}/> All objects</label>
      <button onClick={()=>jump(times.filter(t=>t<frame).pop()??0)}>Previous key</button>
      <button onClick={()=>jump(times.find(t=>t>frame)??end)}>Next key</button>
      <label>Snap <input type="number" min="1" value={snap} onChange={e=>setSnap(Math.max(1,Math.round(+e.target.value)))}/></label>
      <button onClick={()=>{const n=Math.max(4,Math.round(width/2));zoom(n);pan(Math.max(0,frame-Math.floor(n/2)));}}>Zoom in</button>
      <button onClick={()=>zoom(0)}>Fit</button>
      {span>0&&<input aria-label="Scroll frames" type="range" min={0} max={Math.max(0,extent-width)} value={start} onChange={e=>pan(+e.target.value)}/>}
    </div>
    {tab==='Layers'?o?<><p>Layers play from top to bottom. Choose a layer row in the sheet, then key its values in Graph.</p><Layers {...{o,edit,Field,frame,end,focus}}/></>:<p>Select an object.</p>:<>
    <div className="ad-bar">
      <button onClick={()=>selectRange(start,last)}>Select visible</button>
      <button onClick={()=>select([])}>Clear ({active.length})</button>
      <label>Offset <input type="number" value={delta} onChange={e=>offset(+e.target.value)}/></label>
      {['move','copy','delete'].map(a=><button key={a} disabled={!active.length} onClick={()=>batch(a,{delta})}>{a}</button>)}
      <label>Time × <input type="number" min=".01" step=".1" value={factor} onChange={e=>scale(+e.target.value)}/></label>
      <button disabled={!active.length} onClick={()=>batch('retime',{pivot:frame,factor})}>Scale around playhead</button>
      <select disabled={!active.length} value="" aria-label="Set outgoing curve" onChange={e=>batch('curve',{curve:e.target.value})}><option value="" disabled>Outgoing curve</option>{anim.modes.map(m=><option key={m}>{m}</option>)}</select>
    </div>
    <div className="ad-row"><small>Frame {frame}</small><div className="ad-strip" title="Click to jump or drag to select a range"
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);rangeStart.current=at(e);}}
      onPointerMove={e=>{if(rangeStart.current!=null&&rangeStart.current!==at(e))selectRange(rangeStart.current,at(e));}}
      onPointerCancel={()=>{rangeStart.current=null;}}
      onPointerUp={e=>{
        const a=rangeStart.current,b=at(e);rangeStart.current=null;
        if(a===b)jump(b);else if(a!=null)selectRange(a,b);
      }}>{Array.from({length:5},(_,i)=><span key={i} style={{left:i*20+'%'}}>{Math.round(start+i*width/5)}</span>)}</div></div>
    {pages>1&&<div className="ad-bar">
      <button disabled={!current} onClick={()=>{select([]);setPage(current-1);}}>Previous rows</button>
      <span>Page {current+1} / {pages}</span>
      <button disabled={current+1>=pages} onClick={()=>{select([]);setPage(current+1);}}>Next rows</button>
    </div>}
    <div className="ad-rows">{shown.map(l=><div className="ad-row" key={l.uid}>
      <button aria-pressed={l===lane} onClick={()=>{choose(l);select(visible(l).map(f=>tag(l,f)));}}>{l.o.name} / {l.layer?.name||'Base'} / {l.channel}</button>
      <div className="ad-strip" onPointerDown={e=>{if(e.target===e.currentTarget){choose(l);jump(at(e));}}}>
        <i style={{left:x(frame)+'%'}}/>
        {visible(l).filter((f,i,keys)=>!i||f===frame||i===keys.length-1||Math.floor(x(f)*3)!==Math.floor(x(keys[i-1])*3)).map(f=><button key={f} title={'Frame '+f} aria-label={l.channel+' key '+f} aria-pressed={selected.has(tag(l,f))} style={{left:x(f)+'%'}} onPointerDown={e=>pointer(e,l,f)} onPointerUp={drop} onPointerCancel={()=>drag.current=null}/>)}
      </div></div>)}</div>
    {plot&&<>
      <div className="ad-bar">
        <select aria-label="Graph track" value={lane.uid} onChange={e=>{choose(rows.find(l=>l.uid===e.target.value));select([]);setJoint('offset');}}>
          {rows.map(l=><option key={l.uid} value={l.uid}>{l.o.name} / {l.layer?.name||'Base'} / {l.channel}</option>)}
        </select>
        {body&&<select aria-label="Pose graph channel" value={joint} onChange={e=>setJoint(e.target.value)}><option value="offset">Pelvis</option>{info?.id===lane.o.id&&info.bones.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>}
        {val.map((v,i)=><label key={i}><button aria-pressed={axis===i} onClick={()=>setAxis(i)}>{'XYZ'[i]}</button><Field type="number" step="any" value={+v.toFixed(5)} save={n=>keyValue(val.map((a,j)=>i===j?n:a))}/></label>)}
        <button onClick={()=>keyValue(val)}>Insert key</button>
        {controls.map((v,i)=><label key={i}>P{i+1}<input type="range" min="0" max="1" step=".01" value={v} onChange={e=>setControls(controls.map((n,j)=>j===i?+e.target.value:n))}/>{v}</label>)}
        <button disabled={!active.length} onClick={()=>batch('curve',{curve:controls})}>Apply Bézier ({active.length})</button>
      </div>
      <svg viewBox="0 0 600 100" preserveAspectRatio="none" onPointerDown={e=>jump(at(e))}>
        <polyline points={plot.map((v,i)=>i*2.5+','+y(v)).join(' ')} fill="none" stroke={['#ff8782','#66ebac','#74bfff'][axis]} strokeWidth="2"/>
        <path d={'M'+x(frame)*6+' 0v100'} stroke="#ffd16a"/>
        {lane.keys.filter(k=>time(k)>=start&&time(k)<=last).filter((k,i,keys)=>!i||time(k)===frame||i===keys.length-1||Math.floor(x(time(k))*5)!==Math.floor(x(time(keys[i-1]))*5)).map(k=>{
          const f=time(k),v=graphPoint(k)[axis];
          return <circle key={f} cx={Math.max(4,Math.min(596,x(f)*6))} cy={y(dragValue?.f===f?dragValue.value:v)} r="4"
            fill={selected.has(tag(lane,f))?'#ffd16a':'#f3f9ff'} style={{cursor:'ns-resize',touchAction:'none'}}
            onPointerDown={e=>{
              e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);
              graphDrag.current={key:k,initial:v,y:e.clientY,height:e.currentTarget.ownerSVGElement.clientHeight};
              jump(f);select([tag(lane,f)]);
            }} onPointerMove={graphMove} onPointerUp={graphEnd} onPointerCancel={()=>{graphDrag.current=null;preview(null);}}>
            <title>Frame {f} · {v.toFixed(3)} · Drag vertically</title></circle>;
        })}
        <text x="4" y="12" pointerEvents="none">{high.toFixed(3)}</text><text x="4" y="98" pointerEvents="none">{low.toFixed(3)}</text>
      </svg>
      {dragValue&&<output>Frame {dragValue.f} · {dragValue.value.toFixed(4)}</output>}
    </>}
    <small>Ctrl / Shift selects multiple keys. Drag to move, Alt-drag to copy. Graph edits the individual track before blending.</small>
    </>}
  </fieldset>;
}
