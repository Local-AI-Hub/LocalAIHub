import React,{useState} from 'react';

export default function CastTools({project,o,info,frame,run,commit,r,Field,setError}){
  const [joint,bone]=useState(''),[shape,morph]=useState('');
  const [settings,set]=useState({mode:'midpoint',limb:'leftHand',partnerLimb:'rightHand',partnerId:'',anchorId:'',duration:12});
  const [busy,wait]=useState(false),[result,report]=useState(null);
  const partners=project.objects.filter(n=>n!==o&&n.id!==o.id&&n.rig&&n.clip===-1);
  const change=(key,value)=>{set(s=>({...s,[key]:value}));report(null);};
  const {partnerId,duration,...options}=settings;
  const paired=(r.directions||[]).filter(d=>d.sharedWith===partnerId);
  const params={...options,partnerId,objectId:o.id,projectId:project.id,revision:project.revision,start:frame,end:frame+duration-1};
  async function request(action,entryId){
    wait(true);setError('');report(null);
    try{
      const res=await window.localAIHub.editorProjects.studioAction({...params,action,entryId});
      if(!res?.ok)throw Error(res?.message||'Could not evaluate this contact.');
      if(action!=='previewContact')await run('open');
      if(res.data.worstMeters)report({...res.data,frame,revision:res.data.revision??project.revision});
    }catch(e){setError(e.message);}finally{wait(false);}
  }
  const select=(key,label,items)=><label>{label}<select value={settings[key]} onChange={e=>change(key,e.target.value)}>
    {items.map(item=><option key={item.id??item} value={item.id??item}>{item.name??item}</option>)}
  </select></label>;
  const ends=['leftHand','rightHand','leftFoot','rightFoot'];
  const adjust=(field,key,base,min,max)=>{
    const values=r[field]||{};
    return key!==''&&<div key={key}>
      <Field type="number" min={min} max={max} step=".01" value={values[key]??base}
        save={v=>commit({[field]:{...values,[key]:v}})}/>
      <button disabled={!Object.hasOwn(values,key)} onClick={()=>{const next={...values};delete next[key];commit({[field]:next});}}>Reset selected</button>
    </div>;
  };
  if(o.clip!==-1||info.error)return null;
  return <>
    <details><summary>Character customization</summary>
      <label>Proportion · joint distance<select value={joint} onChange={e=>bone(e.target.value)}>
        <option value="">Choose a joint</option>
        {info.bones.map(b=><option key={b.id} value={b.id}>{b.name} × {r.lengths?.[b.id]??1}</option>)}
      </select></label>
      {adjust('lengths',joint,1,.5,1.5)}
      {info.expressions?.length?<><label>Base morph<select value={shape} onChange={e=>morph(e.target.value)}>
        <option value="">Choose a morph</option>
        {info.expressions.map(n=><option key={n} value={n}>{n} {r.appearance?.[n]??''}</option>)}
      </select></label>{adjust('appearance',shape,0,0,1)}</>:<p>No named morph targets on this model.</p>}
      <p>Animated morphs override base values. Save a profile in Assets &amp; presets.</p>
      <button onClick={()=>commit({lengths:{},appearance:{}})}>Reset proportions and morphs</button>
    </details>
    <details><summary>Shared contacts</summary>
      {!o.rig||!partners.length?<p>Map two characters in pose mode to connect hands or feet.</p>:<fieldset disabled={busy}>
        {select('partnerId','Partner',[{id:'',name:'Choose a character'},...partners.map(n=>({id:n.id,name:n.name+' / '+n.id}))])}
        {select('limb','This character',ends)}
        {select('partnerLimb','Partner',ends)}
        {select('mode','Target',[{id:'midpoint',name:'Meet halfway'},{id:'follow',name:'Follow this limb'},{id:'anchor',name:'Scene object'}])}
        {settings.mode==='anchor'&&select('anchorId','Anchor',[{id:'',name:'Choose an object'},...project.objects.filter(n=>![partnerId,o.id].includes(n.id))])}
        <label>Frames from {frame}<input type="number" min="1" max="600" value={duration} onChange={e=>change('duration',+e.target.value)}/></label>
        {['offset','partnerOffset'].map((k,i)=><div key={k}>{i?'Partner':'This character'} offset
          <div className="studio-vector">{[0,1,2].map(j=><label key={j}>{'XYZ'[j]}<input type="number" step=".01" value={settings[k]?.[j]??0}
            onChange={e=>change(k,(settings[k]||[0,0,0]).map((x,a)=>a===j?+e.target.value:x))}/></label>)}</div></div>)}
        <button disabled={!partnerId} onClick={()=>request('previewContact')}>Check reach</button>
        <button disabled={!partnerId} onClick={()=>request('shareContact')}>Add paired contact</button>
        {result?.frame===frame&&result.revision===project.revision&&<p>Missed frames (over 1 mm) {result.missed.join(' / ')}. Largest errors {result.worstMeters.map(v=>(v*100).toFixed(2)).join(' / ')} cm.</p>}
        <p>Targets are sampled per frame. After moving a character or anchor, replace the pair using the current settings.</p>
        {paired.map(d=><div key={d.id}>{d.contacts[0]?.end} · {d.start}–{d.end}
          <button onClick={()=>request('shareContact',d.id)}>Replace pair</button>
          <button onClick={()=>request('removeContact',d.id)}>Remove pair</button>
        </div>)}
      </fieldset>}
    </details>
  </>;
}
