import React,{useEffect,useState} from 'react';

const defaults={gender:.5,height:.5,weight:.5,muscle:.5,proportions:.5,roughness:.65,outfit:'long',
  skin:'#bf8666',top:'#227787',bottom:'#263654',boots:'#332820'};
export function CharacterCreator({invoke,info,request,setError}){
  const [character,set]=useState(defaults),[rows,list]=useState([]),[name,title]=useState('');
  const change=(k,v)=>set(c=>({...c,[k]:v}));
  async function refresh(){
    try{list((await invoke({action:'characters'})).templates);}catch(e){setError(e.message);}
  }
  async function save(){
    try{await invoke({action:'saveCharacter',name,character});title('');await refresh();}
    catch(e){setError(e.message);}
  }
  return <details onToggle={e=>{if(e.target.open)refresh();}}>
    <summary>MPFB character creator</summary>
    {!info?<p>Check local setup above to detect Blender and MPFB.</p>:info.mpfb?
      <p>MPFB {info.mpfb.version} · Blender {info.mpfb.blender} · Mixamo rig</p>:
      <p>Install MPFB from Blender Extensions, then check local setup.</p>}
    <label>Load template<select value="" onChange={e=>{
      const row=rows.find(r=>r.id===e.target.value);
      if(row)set(row.character);
    }}><option value="">Choose settings</option>{rows.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    {['gender','height','weight','muscle','proportions','roughness'].map(k=><label key={k}>{k} · {character[k]}
      <input type="range" min="0" max="1" step=".01" value={character[k]} onChange={e=>change(k,+e.target.value)}/></label>)}
    <label>Fitted outfit<select value={character.outfit} onChange={e=>change('outfit',e.target.value)}>
      <option value="long">Long sleeves and trousers</option><option value="short">Short sleeves and shorts</option>
    </select></label>
    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr'}}>{['skin','top','bottom','boots'].map(k=><label key={k}>{k}
      <input type="color" value={character[k]} onChange={e=>change(k,e.target.value)}/></label>)}</div>
    <input value={name} placeholder="Template name" maxLength={80} onChange={e=>title(e.target.value)}/>
    <button disabled={!name.trim()} onClick={save}>Save template</button>
    <button onClick={()=>set(defaults)}>Reset</button>
    <button disabled={!info?.mpfb} onClick={()=>request('character',{character})}>Build character</button>
  </details>;
}

export function RigControls({filePath,model,settings,request,job}){
  const [marks,set]=useState({}),[yaw,turn]=useState('auto'),[repair,enable]=useState(false);
  const [gap,width]=useState(.016),[cutHeight,height]=useState(.28);
  const [analysis,track]=useState(null),[outline,draw]=useState([]);
  useEffect(()=>{
    if(job.id===analysis&&job.status==='completed'&&job.rig?.marks){set(job.rig.marks);draw(job.rig.front||[]);}
  },[job,analysis]);
  const {mode,resolution,environment}=settings;
  const args={filePath,mode,resolution,environment,yaw,marks,...(repair?{gap,cutHeight,confirmRepair:true}:{})};
  const m=marks;
  return <details>
    <summary>{model?'Guided humanoid rig':'Experimental image to character'}</summary>
    <p>Use an upright, symmetrical T-pose with separated feet. The fitted copy is 2 m tall. Prop cleanup controls below do not apply.</p>
    <label>Turn around Z<select value={yaw} onChange={e=>{turn(e.target.value==='auto'?'auto':+e.target.value);set({});}}>
      {['auto',0,90,180,270].map(v=><option key={v}>{v}</option>)}</select></label>
    {model&&<button onClick={async()=>track((await request('analyze',{filePath,yaw}))?.id)}>Analyze and suggest joints</button>}
    {m.hip!=null&&<>
      <svg viewBox="-130 -210 260 220" width="100%" aria-label="Front view of fitted joint landmarks">
        <path d={outline.map(([x,z])=>'M'+100*x+' '+(-100*z)+'h1').join(' ')} stroke="#8b9db6" strokeWidth="2"/>
        <g stroke="currentColor" strokeWidth="2" fill="none">
          <path d={'M0 -200 V'+(-100*m.hip)}/>
          {[-1,1].map(s=><g key={s} transform={'scale('+s+' 1)'}>
            <path d={'M0 '+(-100*m.shoulder)+' H'+(100*m.wrist)+' M0 '+(-100*m.hip)+' H'+(100*m.leg)+' V'+(-100*m.ankle)}/>
            {[[m.shoulderX,m.shoulder],[m.elbow,m.shoulder],[m.wrist,m.shoulder],[m.leg,m.hip],[m.leg,m.knee],[m.leg,m.ankle]].map(([x,z],i)=>
              <circle key={i} cx={100*x} cy={-100*z} r="4" fill="#32c8ae"/>)}
          </g>)}
        </g>
      </svg>
      <p>Mirrored distances in meters. Shoulder, hip, knee and ankle are heights. Leg is the hip offset from center.</p>
      {Object.entries(m).map(([k,v])=><label key={k}>{k} · {v.toFixed(3)}
        <input type="range" min={k.endsWith('Depth')?-1:0} max={k.endsWith('Depth')?1:2} step=".005"
          value={v} onChange={e=>set({...m,[k]:+e.target.value})}/></label>)}
    </>}
    <label><input type="checkbox" checked={repair} onChange={e=>enable(e.target.checked)}/> Cut and cap a confirmed foot bridge on the copy</label>
    {repair&&<>
      <p>Only use for a known empty gap between feet. This removes geometry and can cut footwear.</p>
      <label>Half width (m)<input type="number" min=".001" max=".08" step=".001" value={gap} onChange={e=>width(+e.target.value)}/></label>
      <label>Cut below (m)<input type="number" min=".01" max=".65" step=".01" value={cutHeight} onChange={e=>height(+e.target.value)}/></label>
    </>}
    <button disabled={!model&&!environment} onClick={()=>{request(model?'fit':'imageRig',args);enable(false);}}>
      {model?'Fit skeleton and test bends':'Reconstruct, rig and test bends'}</button>
  </details>;
}

export function RigReport({rig}){
  return <div>
    {rig.after&&<p>{rig.after.vertices} vertices · {rig.after.components} parts · {rig.after.nonManifold} non-manifold edges · lower midline crossings {rig.before.crossings} → {rig.after.crossings}</p>}
    {rig.tests&&<>
      <p>{rig.joints} joints · {rig.unweighted} unweighted vertices</p>
      <small>Movement in cm · driven / opposite side</small>
      {Object.entries(rig.tests).map(([k,v])=><p key={k}>{k} · {(100*v.driven).toFixed(2)} / {(100*v.opposite).toFixed(2)}</p>)}
    </>}
    {rig.warnings.map(w=><p key={w}>{w}</p>)}
  </div>;
}
