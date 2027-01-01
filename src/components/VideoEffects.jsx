import React,{useRef,useState} from 'react';
import fxMath from '../../electron/shared/videoFx.cjs';
import regions from '../../electron/shared/regionTrack.cjs';

const region={x:.5,y:.5,rx:.12,ry:.12,keys:[]};
const names=['Top left','Top right','Bottom right','Bottom left'];
const defaults={
  key:{color:'#00ff00',spill:.65,tolerance:.22,softness:.12},
  mask:{...region,feather:.2},stabilize:{...region,crop:1.1,strength:1},
  pin:{points:[{x:.2,y:.2},{x:.8,y:.2},{x:.8,y:.8},{x:.2,y:.8}],keys:[]},
  ramp:{keys:[{frame:0,speed:1}]}
};
function Slider({name,value,change,min=0,max=1,step=.005}){
  return <label className="grade-slider">{name}<input type="range" min={min} max={max} step={step} value={value}
    onChange={e=>change(+e.target.value)}/><output>{value.toFixed(3)}</output></label>;
}
function Placement({mode,c,local,request,update,t}){
  const r=c.fx[mode],pin=mode==='pin',inside=local>=0&&local<c.frames;
  const [index,select]=useState(0),[image,setImage]=useState(null),[busy,setBusy]=useState(false),[notice,tell]=useState('');
  const current=useRef();current.current=t;
  const points=pin?fxMath.corners(r,local):[regions.position(r,local)];
  const keys=r.keys||[],here=pin?{points}:points[0];
  function insert(next){
    const keep=keys.filter(k=>k.frame<next[0].frame||k.frame>next.at(-1).frame);
    if(keep.length+next.length>64){tell('Split the clip or remove positions to stay within 64 keys.');return;}
    update({keys:[...keep,...next].sort((a,b)=>a.frame-b.frame)});
  }
  function place(delta){
    const p={...points[index],...delta};
    const change=pin?{points:points.map((v,i)=>i===index?p:v)}:p;
    if(keys.length)insert([{frame:local,...change}]);else update(change);
  }
  async function run(action){
    setBusy(true);tell('');
    try{
      const out=await request({action,mode,frame:local,clipId:c.id,count:32});
      if(t!==current.current)return tell('The edit changed. Load the frame again.');
      if(action==='source')setImage(out);
      else{
        tell('Tracked through frame '+out.keys.at(-1).frame+(out.stopped?' · Check the last match.':''));
        insert(out.keys);
      }
    }catch(e){tell(e.message);}finally{setBusy(false);}
  }
  return <fieldset disabled={!inside||busy}>
    <small>{pin?'Align corners clockwise on the main shot. Existing overlay motion is applied after pinning.':'Choose a textured edge in the source.'} {keys.length} / 64 keys</small>
    <button type="button" onClick={()=>run('source')}>{pin?'Load background':'Load source'} at playhead</button>
    {pin&&<label>Corner <select value={index} onChange={e=>select(+e.target.value)}>{names.map((n,i)=><option value={i} key={n}>{n}</option>)}</select></label>}
    {image?.frame===local&&<div className="grade-mask" onClick={e=>{
      const b=e.currentTarget.getBoundingClientRect();place({x:(e.clientX-b.left)/b.width,y:(e.clientY-b.top)/b.height});
    }}><img src={'data:image/jpeg;base64,'+image.data} alt="Tracking reference"/>
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}} stroke="#65ffd8" strokeWidth=".007" fill="none">
        {pin?<polygon points={points.map(p=>p.x+','+p.y).join(' ')}/>:<ellipse cx={points[0].x} cy={points[0].y} rx={r.rx} ry={r.ry}/>}
        {points.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r=".015" fill={i===index?'#ffcd70':'#0f1924'}/>)}
      </svg></div>}
    {['x','y'].map(k=><Slider key={k} name={k.toUpperCase()} value={points[index][k]} change={v=>place({[k]:v})}/>)}
    {!pin&&['rx','ry'].map(k=><Slider key={k} name={'Radius '+k[1]} min={.01} value={r[k]} change={v=>update({[k]:v})}/>)}
    <div><button type="button" onClick={()=>insert([{...here,frame:local}])}>Key position</button>
      <button type="button" disabled={local>=c.frames-1} onClick={()=>run('track')}>Track up to 32 frames</button></div>
    {!!keys.length&&<div><button type="button" onClick={()=>update({keys:keys.filter(k=>k.frame!==local)})}>Remove key</button>
      <button type="button" onClick={()=>update({...here,keys:[]})}>Hold here and clear keys</button></div>}
    <small role="status">{busy?'Reading footage…':notice||(!inside?'Move the playhead inside this clip.':'Adjust a point at the playhead to correct the track.')}</small>
  </fieldset>;
}
export default function VideoEffects({clip:c,visual,picture,patch,local,request,t}){
  const fx=c.fx||{},r=fx.ramp,at=Math.max(0,Math.min(c.frames-1,local));
  function set(k,v){
    const next={...fx,[k]:v};
    patch({...(k==='ramp'&&v?{freeze:false,speed:undefined}:{}),fx:Object.values(next).some(Boolean)?next:undefined});
  }
  const update=(k,v)=>set(k,{...fx[k],...v});
  const toggle=(k,label)=><label><input type="checkbox" checked={!!fx[k]} onChange={e=>set(k,e.target.checked?defaults[k]:undefined)}/> {label}</label>;
  const slider=(k,prop,label,min,max)=><Slider name={label} value={fx[k][prop]} min={min} max={max} change={v=>update(k,{[prop]:v})}/>;
  const check=(k,prop,label)=><label><input type="checkbox" checked={!!fx[k][prop]} onChange={e=>update(k,{[prop]:e.target.checked})}/> {label}</label>;
  return <details className="video-grade"><summary>Compositing and retiming</summary><fieldset>
    {toggle('key','Chroma key')}
    {fx.key&&<>
      <label>Screen color <input type="color" value={fx.key.color} onChange={e=>update('key',{color:e.target.value})}/></label>
      {slider('key','tolerance','Tolerance')}{slider('key','softness','Edge softness')}{slider('key','spill','Spill removal')}
      {check('key','matte','Preview matte')}
    </>}
    {(picture?['mask','stabilize','pin']:['mask',visual?'stabilize':'pin']).map(mode=><React.Fragment key={mode}>
      {toggle(mode,{mask:'Tracked mask',stabilize:'Stabilize shot',pin:'Four-corner pin'}[mode])}
      {fx[mode]&&<>
        <Placement mode={mode} c={c} t={t} local={local} request={request} update={v=>update(mode,v)}/>
        {mode==='mask'&&<>{slider(mode,'feather','Feather')}{check(mode,'invert','Invert mask')}{check(mode,'matte','Preview matte')}</>}
        {mode==='stabilize'&&<>{slider(mode,'crop','Crop zoom',1,2)}{slider(mode,'strength','Strength')}<small>Raise crop zoom if edges appear.</small></>}
      </>}
    </React.Fragment>)}
    {(visual||picture)&&toggle('ramp','Variable speed')}
    {r&&<>
      <small>Source audio muted. Separate tracks keep their timing. Uses {fxMath.offset(r,c.frames).toFixed(2)} source frames.</small>
      <Slider name={'Frame '+at+' ×'} min={.25} max={4} step={.05} value={fxMath.speed(r,at)} change={speed=>update('ramp',{keys:[...r.keys.filter(k=>k.frame!==at),{frame:at,speed}].sort((a,b)=>a.frame-b.frame)})}/>
      <svg viewBox={'0 0 '+c.frames+' 4'} preserveAspectRatio="none" style={{width:'100%',height:80,background:'#101921'}}>
        <polyline points={[...r.keys,{frame:c.frames,speed:r.keys.at(-1).speed}].map(k=>k.frame+','+(4-k.speed)).join(' ')} stroke="#55e1cc" vectorEffect="non-scaling-stroke" strokeWidth="2" fill="none"/>
        <line x1={at} x2={at} y1="0" y2="4" stroke="#eee" vectorEffect="non-scaling-stroke"/>
      </svg>
      {r.keys.map(k=><div key={k.frame}>Frame {k.frame} · {k.speed.toFixed(2)}× {k.frame!==0&&<button type="button" onClick={()=>update('ramp',{keys:r.keys.filter(x=>x!==k)})}>Remove</button>}</div>)}
      {check('ramp','flow','Optical flow · motion interpolation')}
      <small>Flow uses 8-bit SDR block motion. Turn it off for frame sampling, HDR, alpha or difficult cuts.</small>
    </>}
  </fieldset></details>;
}
