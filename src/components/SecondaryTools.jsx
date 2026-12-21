import React,{useRef,useState} from 'react';

export function SecondaryTools({project,object,range,invoke,onDraft,setError}){
  const [info,show]=useState(null),[pending,wait]=useState(false);
  const [controls,set]=useState({preset:'hair',gust:0,gustHz:1,bodyRadius:0,thickness:0,strength:1,wind:[0,0,0],radius:.2});
  const [root,choose]=useState(''),[tip,end]=useState(''),[floor,ground]=useState(false);
  const latest=useRef();
  latest.current=project.revision;
  const change=(k,v)=>set(c=>({...c,[k]:v}));
  async function request(action){
    setError('');wait(true);
    try{
      const options={action,objectId:object.id};
      if(action==='draft'){
        Object.assign(options,controls,{start:range[0],end:range[1],root:+root,tip:+tip});
        if(!floor)delete options.floor;
        if(!options.colliderId)delete options.colliderId;
      }
      const data=await invoke('secondary',{options});
      if(latest.current!==project.revision)throw Error('The scene changed. Run the simulation again.');
      if(action==='inspect'){
        show(data);set(c=>({...c,...data.presets.hair}));
      }else onDraft(data);
    }catch(e){setError(e.message);}finally{wait(false);}
  }
  const bones=info?.bones||[];
  const distance=new Map([[+root,0]]);
  for(let i=0;i<24&&root!=='';i++){
    for(const b of bones)if(distance.get(b.parent)===i)distance.set(b.id,i+1);
  }
  const slider=(k,title,min,max,step)=><label>{title} · {controls[k]}
    <input type="range" value={controls[k]} min={min} max={max} step={step} onChange={e=>change(k,+e.target.value)}/>
  </label>;
  return <details onToggle={e=>{if(e.target.open&&!info&&!pending)request('inspect');}}>
    <summary>Secondary motion</summary>
    {info&&<fieldset disabled={pending}>
      <p>Choose an accessory chain. The tip follows the simulated joints. Mute earlier simulations of the same chain before drafting again.</p>
      <label>Root<select value={root} onChange={e=>{choose(e.target.value);end('');}}>
        <option value="">Choose a joint</option>
        {bones.filter(b=>bones.some(c=>c.parent===b.id)).map(b=><option key={b.id} value={b.id}>{b.name} ({b.id})</option>)}
      </select></label>
      <label>Tip<select value={tip} onChange={e=>end(e.target.value)}>
        <option value="">Choose a descendant</option>
        {bones.filter(b=>distance.get(b.id)>0).map(b=><option key={b.id} value={b.id}>{b.name} · {distance.get(b.id)} segments</option>)}
      </select></label>
      <label>Spring preset<select value={controls.preset} onChange={e=>set({...controls,preset:e.target.value,...info.presets[e.target.value]})}>
        {Object.keys(info.presets).map(k=><option key={k}>{k}</option>)}
      </select></label>
      {slider('frequency','Frequency (Hz)',.25,10,.25)}
      {slider('damping','Damping ratio',.05,1.5,.01)}
      {slider('gravity','Gravity (m/s²)',0,30,.01)}
      {slider('swing','Swing limit (°)',0,120,1)}
      {slider('strength','Strength',0,1,.01)}
      {slider('gust','Gust acceleration',0,30,.1)}
      {slider('gustHz','Gust frequency (Hz)',.05,10,.05)}
      {slider('bodyRadius','Body joint radius (m)',0,1,.005)}
      {slider('thickness','Strand radius (m)',0,.25,.001)}
      <small>Wind acceleration (m/s²)</small>
      <div className="studio-vector">{controls.wind.map((v,i)=><label key={i}>{'XYZ'[i]}
        <input type="number" step=".1" min="-30" max="30" value={v} onChange={e=>change('wind',controls.wind.map((x,j)=>j===i?+e.target.value:x))}/>
      </label>)}</div>
      <label><input type="checkbox" checked={floor} onChange={e=>{ground(e.target.checked);change('floor',controls.floor??0);}}/> Floor collision</label>
      {floor&&<label>Floor Z (m)<input type="number" step=".01" value={controls.floor} onChange={e=>change('floor',+e.target.value)}/></label>}
      <label>Sphere center<select value={controls.colliderId||''} onChange={e=>change('colliderId',e.target.value)}>
        <option value="">No sphere</option>
        {project.objects.map(n=><option key={n.id} value={n.id}>{n.name} ({n.id})</option>)}
      </select></label>
      {controls.colliderId&&<label>Radius (m)<input type="number" min=".001" step=".001" value={controls.radius} onChange={e=>change('radius',+e.target.value)}/></label>}
      <button disabled={tip===''||root===''} onClick={()=>request('draft')}>Draft secondary motion · {range[0]}–{range[1]}</button>
    </fieldset>}
    {pending&&<p>Sampling the rig…</p>}
  </details>;
}
