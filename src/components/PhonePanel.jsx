import {useState,useEffect,useRef} from 'react';
const button='rounded-lg border border-slate-600 px-3 py-2 hover:bg-slate-700 disabled:opacity-40';
export default function PhonePanel(){
  const [s,set]=useState({}), [message,error]=useState(''),[address,choose]=useState(''),[port,change]=useState('8347');
  const [permissions,grant]=useState({});
  const busy=useRef(false);
  async function call(action='state',args){
    if(busy.current)return;
    busy.current=true;
    try{
      const r=await window.localAIHub.phone(action,args);
      if(!r.ok)throw Error(r.message);
      set(r.data);
      if(action!=='state')error('');
    }catch(e){error(e.message||'Phone settings unavailable.');}
    finally{busy.current=false;}
  }
  useEffect(()=>{call();const timer=setInterval(()=>call(),3000);return ()=>clearInterval(timer);},[]);
  useEffect(()=>grant({}),[s.pending?.device]);
  const n=s.matrix?.length;
  return <section className="panel space-y-3 p-4 text-sm text-slate-300">
    <h3 className="text-base font-semibold text-white">Android companion · {s.endpoint?'Listening on '+s.endpoint:'Off'}</h3>
    <p>Use a trusted private network. If Windows asks, allow access only on private networks. Access stops when Hub exits. Changing IP resets all pairings.</p>
    <div className="flex flex-wrap gap-2">
      {s.endpoint?<><button className={button} onClick={()=>call('disable')}>Stop listening</button>
        <button className={button} onClick={()=>call('invite')}>Pair a phone</button></>:<>
        <select className="bg-slate-900 p-2" value={address} onChange={e=>choose(e.target.value)}>
          <option value="">Choose private adapter</option>
          {s.adapters?.map(a=><option key={a.name+a.address} value={a.address}>{a.name} · {a.address}</option>)}
        </select>
        <input className="w-24 bg-slate-900 p-2" aria-label="HTTPS port" type="number" min="1024" max="65535" value={port} onChange={e=>change(e.target.value)}/>
        <button className={button} disabled={!address} onClick={()=>call('enable',{address,port:Number(port)})}>Enable HTTPS</button>
      </>}
    </div>
    {(s.endpoint||s.resume)&&<label className="block">
      <input type="checkbox" checked={!!s.resume} onChange={e=>call('resume',{enabled:e.target.checked})}/> Restore HTTPS when Hub starts on this same Private Windows network, adapter, IP and port. Stop listening turns this off.
    </label>}
    {s.reason&&<p className="text-amber-300">{s.reason}</p>}
    {n>0&&<div><p>Scan within two minutes or enter the invitation on your phone. Keep it private.</p>
      <svg width="245" height="245" shapeRendering="crispEdges" viewBox={'-4 -4 '+(n+8)+' '+(n+8)} className="my-3 bg-white">
        {s.matrix.map((row,y)=>row.map((v,x)=>v&&<rect key={x} x={x} y={y} width="1" height="1"/>))}
      </svg><code className="block select-text break-all">{s.invite}</code><button className={button} onClick={()=>call('reject')}>Expire invitation</button></div>}
    {s.pending&&<div className="space-y-2" key={s.pending.device}>
      <p>{s.pending.name} · {s.pending.ip} · Approve only if both screens show <strong className="font-mono text-white">{s.pending.code}</strong>. Includes status, catalog and installed model names.</p>
      {Object.entries({capture:'Upload phone recordings and sync with an active webcam. Requires Run to answer own Record Inputs.',media:'View and download all final outputs and recordings',run:'Run saved pipelines and cancel own runs',paid:'Allow cloud or potentially paid workflows',inputs:'Upload media for one pipeline run (requires Run)',blenderInstall:'Install Blender 5.2 LTS on this PC',toolInstall:'Install supported managed tools (Godot) on this PC',models:'Search online catalogs and install models'}).map(([k,v])=>
        <label key={k} className="block"><input type="checkbox" checked={!!permissions[k]} onChange={e=>grant({...permissions,[k]:e.target.checked})}/> {v}</label>)}
      <button className={button} onClick={()=>call('approve',{device:s.pending.device,...permissions})}>Codes match · Approve</button> <button className={button} onClick={()=>call('reject')}>Reject</button>
    </div>}
    {s.devices?.map(d=><div key={d.device} className="flex flex-wrap items-center justify-between gap-3">
      <span>{d.name} · {d.scopes.join(', ')} · {d.lastSeen?'Last seen '+new Date(d.lastSeen).toLocaleString():'Awaiting connection'}</span>
      <button className={button} onClick={()=>call('capture',{device:d.device,enabled:!d.scopes.includes('capture')})}>{d.scopes.includes('capture')?'Disable phone uploads':'Allow recording uploads'}</button>
      {Object.entries({inputs:'pipeline file uploads',blenderInstall:'Blender installation'}).map(([scope,title])=>
        <button key={scope} className={button} onClick={()=>call(scope,{device:d.device,enabled:!d.scopes.includes(scope)})}>{d.scopes.includes(scope)?'Disable ':'Allow '}{title}</button>)}
      <button className={button} onClick={()=>call('toolInstall',{device:d.device,enabled:!d.scopes.includes('toolInstall')})}>{d.scopes.includes('toolInstall')?'Disable tool installs':'Allow Godot installation'}</button>
      <button className={button} onClick={()=>call('revoke',{device:d.device})}>Revoke</button>
    </div>)}
    {message&&<p className="text-amber-300">{message}</p>}
  </section>;
}
