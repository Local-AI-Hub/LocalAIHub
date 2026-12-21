import React,{useState} from 'react';
import CastTools from './CastTools';
import character from '../../electron/shared/character.cjs';

function Triple({Field,label,value,change}){
  return <div><small>{label}</small><div className="studio-vector">
    {value.map((n,i)=><label key={i}>{'XYZ'[i]}<Field type="number" step="any" value={+n.toFixed(5)}
      save={v=>change(value.map((x,j)=>i===j?v:x))}/></label>)}
  </div></div>;
}

export default function CharacterPanel({o,info,project,run,setError,bones,setBones,frame,setFrame,edit,Field}){
  const [joint,select]=useState(info.bones[0].id);
  const [role,setRole]=useState('hips'),[name,setName]=useState('');
  const [end,setEnd]=useState('leftFoot'),[length,setLength]=useState(12);
  const r=o.rig||{skin:0,map:info.suggested};
  const {map={},keys=[],contacts=[],poses=[],limits={}}=r;
  const commit=patch=>edit(o.id,{rig:{...r,...patch},clip:-1});
  const pose=character.basePose(r,frame,o.curve);
  const key=patch=>commit(character.keyed(r,{...pose,...patch,frame}));
  const bounds=limits[joint]||[[-180,-180,-180],[180,180,180]];
  const child=info.bones.find(b=>b.id===joint);
  const boneName=id=>info.bones.find(b=>b.id===id)?.name;
  const choices=info.bones.map(b=><option key={b.id} value={b.id}>{b.id} / {b.name}</option>);
  const ready=info.transforms&&character.limbs[end].every(k=>map[k]!=null);
  function pin(){
    const t=info.transforms[map[end]];
    const pole=end.endsWith('Foot')?[0,-1,0]:[0,1,-.4];
    commit({contacts:[...contacts,{end,start:frame,until:frame+length-1,target:t.position,pole,orientation:t.orientation}]});
  }
  const changeContact=(i,patch)=>commit({contacts:contacts.map((c,j)=>i===j?{...c,...patch}:c)});
  return <details open className="studio-character">
    <summary>Character · {info.bones.length} joints</summary>
    <CastTools key={project.id+o.id} {...{project,o,info,frame,run,commit,r,Field,setError}}/>
    <label>Skin<select value={r.skin} onChange={e=>edit(o.id,{rig:{skin:+e.target.value},clip:-1})}>
      {info.skins.map((s,i)=><option key={i} value={i}>{s}</option>)}
    </select></label>
    {info.skins.length>1&&<p>Switching skin starts a new pose setup. Undo restores the previous one.</p>}
    {o.clip>=0&&<button onClick={()=>edit(o.id,{clip:-1})}>Switch from clip to posing</button>}
    {o.clip<0&&<>
      <label><input type="checkbox" checked={bones} onChange={e=>setBones(e.target.checked)}/> Show bones</label>
      <details><summary>Map body roles</summary>
        <button onClick={()=>commit({map:info.suggested})}>Use suggested mapping</button>
        <select aria-label="Body role" value={role} onChange={e=>setRole(e.target.value)}>{character.roles.map(k=><option key={k} value={k}>{k} / {boneName(map[k])||'unmapped'}</option>)}</select>
        <select aria-label="Mapped joint" value={map[role]??''} onChange={e=>{
          const next={...map};
          if(e.target.value==='')delete next[role];else next[role]=+e.target.value;
          commit({map:next});
        }}><option value="">Unmapped</option>{choices}</select>
      </details>
      {r.directions?.some(d=>d.enabled&&frame>=d.start&&frame<=d.end)&&<p>Directed motion is active. These controls edit the base pose. Mute the edit in Performance to see the base.</p>}
      {info.error&&<p role="alert">{info.error}</p>}
      <label>Joint<select value={joint} onChange={e=>select(+e.target.value)}>{choices}</select></label>
      <p>Parent · {boneName(child?.parent)||'Root'}</p>
      <Triple Field={Field} label="Local rotation · degrees" value={pose.rotations[joint]||[0,0,0]} change={v=>key({rotations:{...pose.rotations,[joint]:v}})}/>
      <details><summary>Joint limits</summary>
        {bounds.map((v,i)=><Triple key={i} Field={Field} label={i?'Maximum':'Minimum'} value={v} change={a=>commit({limits:{...limits,[joint]:bounds.map((x,j)=>i===j?a:x)}})}/>)}
        <button onClick={()=>{const next={...limits};delete next[joint];commit({limits:next});}}>Clear limits</button>
      </details>
      {map.hips!=null?<Triple Field={Field} label="Pelvis offset · world meters" value={pose.offset} change={offset=>key({offset})}/>:<p>Map hips for pelvis movement.</p>}
      <div className="studio-keys">
        <button onClick={()=>key({})}>Key body</button>
        <button onClick={()=>key({rotations:{},offset:[0,0,0]})}>Rest key</button>
        <button disabled={!keys.some(k=>k.frame===frame)} onClick={()=>commit({keys:keys.filter(k=>k.frame!==frame)})}>Delete key</button>
        {keys.length>100&&<small>Nearby keys · {keys.length} total</small>}
        {keys.filter((k,i)=>i<50||keys[i-50].frame<=frame).slice(-100).map(k=><button key={k.frame} aria-pressed={frame===k.frame} onClick={()=>setFrame(k.frame)}>{k.frame}</button>)}
      </div>
      <details><summary>Saved poses · {poses.length}</summary>
        <input placeholder="Pose name" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/>
        <button disabled={!name.trim()||!info.solvedPose} onClick={()=>commit({poses:[...poses.filter(p=>p.name!==name.trim()),{name:name.trim(),...info.solvedPose}]})}>Save or replace pose</button>
        {poses.map((p,i)=><div key={i}><button onClick={()=>key({rotations:p.rotations,offset:p.offset})}>Apply {p.name}</button>
          <button onClick={()=>commit({poses:poses.filter((_,j)=>j!==i)})}>Remove</button></div>)}
      </details>
      <details><summary>IK targets & foot locks</summary>
        <select aria-label="Limb" value={end} onChange={e=>setEnd(e.target.value)}>{Object.keys(character.limbs).map(k=><option key={k}>{k}</option>)}</select>
        <label>Frames to hold<input type="number" min={1} max={100000-frame} value={length} onChange={e=>setLength(Math.max(1,Math.floor(+e.target.value)))}/></label>
        <button disabled={!ready} onClick={pin}>Lock current position and orientation</button>
        {!ready&&<p>Check the mapping for {character.limbs[end].join(', ')}.</p>}
        {contacts.map((c,i)=><details key={i}><summary>{c.end} · {c.start}–{c.until}</summary>
          {['start','until'].map(k=><label key={k}>{k}<Field type="number" min="0" value={c[k]} save={v=>changeContact(i,{[k]:v})}/></label>)}
          {['target','pole'].map(k=><Triple key={k} Field={Field} label={k==='target'?'World target · m':'Bend direction'} value={c[k]} change={v=>changeContact(i,{[k]:v})}/>)}
          <button onClick={()=>commit({contacts:contacts.filter((_,j)=>j!==i)})}>Release lock</button>
        </details>)}
      </details>
      {info.balance&&<button onClick={()=>key({offset:pose.offset.map((v,i)=>v+info.balance[i])})}>Center hips over support · {Math.hypot(...info.balance).toFixed(3)} m</button>}
      {info.warnings?.map(w=><p role="status" key={w}>{w}</p>)}
      {o.rig&&<button onClick={()=>edit(o.id,{rig:null})}>Clear character setup</button>}
    </>}
  </details>;
}
