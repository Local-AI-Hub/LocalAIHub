import SoftBake from './SoftBake';
import React,{useState} from 'react';

const modes={
 attach:['Attach or pick up',{target:'',bone:'',keep:false,offset:[0,0,0],rotation:[0,0,0],hold:true}],
 transfer:['Transfer grip',{target:'',bone:'',keep:true,offset:[0,0,0],rotation:[0,0,0],hold:true}],
 hinge:['Hinge or open door',{axis:'z',angle:90,offset:[-.5,0,0],hold:true}],
 reach:['Hand or foot contact',{target:'',limb:'rightHand',offset:[0,0,.5],ease:8}],
 sit:['Sit on cushion',{target:'',offset:[0,0,.1],ease:12}],
 collisions:['Review collisions',{radius:.045,tolerance:.015,self:true,target:''}],
 rigid:['Bake rigid bodies',{floor:0,gravity:9.81,mass:1,friction:.55,bounce:.2,quality:8,mechanism:'none',pivot:[0,0,0],axis:'z',low:-90,high:90}],
 cloth:['Drape selected plane',{grid:12,pin:'none',gravity:9.81,mass:.25,quality:8,bending:.4,self:true,floor:0}]
};
const choices={axis:['x','y','z'],limb:['rightHand','leftHand','rightFoot','leftFoot'],pin:['none','edge','corners'],mechanism:['none','FIXED','HINGE','POINT']};
const labels={bone:'Bone ID or role (optional)',keep:'Preserve current grip',hold:'Hold final transform',ease:'Transition frames',radius:'Body radius (m)',tolerance:'Near contact (m)',self:'Self collision',quality:'Solver steps',mass:'Mass (kg)',floor:'Floor height',mechanism:'Joint between two bodies',low:'Lower limit (°)',high:'Upper limit (°)',pivot:'World pivot',rotation:'Rotation (°)'};
export default function StudioPhysics({project,id,frame,end,run,setError}){
 const [task,choose]=useState('attach'),[form,set]=useState(modes.attach[1]);
 const [start,from]=useState(frame),[last,to]=useState(Math.min(frame+48,end)),[extra,select]=useState([]);
 const [all,automatic]=useState(true),[colliders,limit]=useState([]);
 const [busy,wait]=useState(false),[report,show]=useState('');
 const obj=project.objects.find(o=>o.id===id);
 const name=i=>project.objects.find(o=>o.id===i)?.name||i;
 const update=(k,v)=>set({...form,[k]:v});
 const input=(v,fn)=><input type="number" defaultValue={v} step="any" onChange={e=>{if(e.target.value!=='')fn(+e.target.value);}}/>;
 async function apply(linkId){
  wait(true);show('');setError('');
  try{
   const p=linkId?{task:'unlink',id,linkId}:{...form,task,id,start,end:last};
   if(['cloth','rigid'].includes(task)&&!all)p.colliders=colliders.filter(i=>i!==id&&!extra.includes(i));
   if(task==='rigid'&&!linkId){
    p.ids=[id,...extra.filter(i=>i!==id)];
    if(form.mechanism!=='none')p.joint={type:form.mechanism,pivot:form.pivot,axis:form.axis,low:form.low,high:form.high};
   }
   const r=await window.localAIHub.editorProjects.studioAction({action:'production',projectId:project.id,revision:project.revision,production:p});
   if(!r?.ok)throw Error(r?.message||'Could not apply this interaction.');
   const result=r.data;
   if(result.events){
    const describe=s=>s.split('/').map((x,i)=>i?x:name(x)).join(' / ');
    show([result.penetrations+' overlapping pairs of '+result.total+' contacts',...result.events.slice(0,16).map(e=>e.kind+' · '+describe(e.a)+' ↔ '+describe(e.b)+' · frame '+e.frame+' · '+Math.round(e.minimum*1000)+' mm')].join('\n'));
   }else{
    await run('open',{},result.added?.[0]||id);
    show(result.message||'Saved. Use Undo to reverse this edit.');
   }
  }catch(e){setError(e.message);}finally{wait(false);}
 }
 return <details className="studio-props">
  <summary>Physics &amp; interactions</summary>
  <SoftBake setError={setError}/>
  <fieldset disabled={busy}>
   <small>{obj?'Selected · '+obj.name:'Select an object or a character.'}</small>
   {(obj?.links||[]).map(l=><button key={l.id} onClick={()=>apply(l.id)}>Remove {l.kind} {l.start}–{l.end} {l.target&&name(l.target)}</button>)}
   <select aria-label="Interaction" value={task} onChange={e=>{const t=e.target.value;choose(t);set(t==='hinge'&&obj?.type==='group'?{...modes[t][1],offset:[0,0,0]}:modes[t][1]);select([]);show('');}}>{Object.entries(modes).map(([k,[label]])=><option key={k} value={k}>{label}</option>)}</select>
   <label>First frame <input type="number" value={start} onChange={e=>from(+e.target.value)}/></label><label>Last frame <input type="number" value={last} onChange={e=>to(+e.target.value)}/></label>
   <button onClick={()=>{from(frame);to(Math.max(frame,Math.min(end,frame+(task==='cloth'?119:299))));}}>Use playhead to end</button>
   {task==='rigid'&&<><small>Uses visible primitive colliders. Replaces keys in the selected range.</small>
    {project.objects.filter(o=>!o.parent&&o.id!==id&&['sphere','cylinder','box'].includes(o.type)).map(o=><label key={o.id}><input type="checkbox" checked={extra.includes(o.id)} onChange={e=>select(e.target.checked?[...extra,o.id]:extra.filter(i=>i!==o.id))}/> Move {o.name}</label>)}</>}
   {['cloth','rigid'].includes(task)&&<>
    <label><input type="checkbox" checked={all} onChange={e=>automatic(e.target.checked)}/> All visible primitive colliders</label>
    {!all&&project.objects.filter(o=>o.visible&&o.id!==id&&!extra.includes(o.id)&&['box','cylinder','sphere','plane'].includes(o.type)).map(o=><label key={'collider'+o.id}><input type="checkbox" checked={colliders.includes(o.id)} onChange={e=>limit(e.target.checked?[...colliders,o.id]:colliders.filter(i=>i!==o.id))}/> Collide with {o.name}</label>)}
   </>}
   {task==='cloth'&&<small>Up to 120 frames. The original plane is hidden and an animated copy is added.</small>}
   {Object.entries(form).map(([k,v])=>{
    if(k==='mechanism'&&extra.length!==1||task==='rigid'&&form.mechanism==='none'&&['pivot','axis','low','high'].includes(k))return null;
    if(form.keep&&['offset','rotation'].includes(k))return null;
    if(k==='bone'){
      const actor=project.objects.find(o=>o.id===form.target);
      if(!actor?.rig)return null;
      return <label key={task+k}>Follow joint<input list="studio-grip-roles" value={v} onChange={e=>update(k,e.target.value)} placeholder="Joint or root if blank"/>
       <datalist id="studio-grip-roles">{Object.keys(actor.rig.map||{}).map(role=><option key={role} value={role}/>)}</datalist></label>;
    }
    return <label key={task+k}>{k==='offset'?(task==='hinge'?'Local pivot':task==='sit'?'Hip offset (m)':'Local offset'):labels[k]||k}
     {k==='target'?<select value={v} onChange={e=>set({...form,target:e.target.value,...('bone' in form?{bone:''}:{})})}><option value="">{task==='collisions'?'All primitives':'Choose target'}</option>{project.objects.filter(o=>task==='collisions'||o.id!==id).map(o=><option key={o.id} value={o.id}>{o.name} · {o.id.slice(0,6)}</option>)}</select>:
      choices[k]?<select value={v} onChange={e=>update(k,e.target.value)}>{choices[k].map(x=><option key={x}>{x}</option>)}</select>:
      Array.isArray(v)?<span className="studio-vector">{v.map((x,i)=><span key={i}>{'XYZ'[i]}{input(x,n=>update(k,v.map((a,j)=>j===i?n:a)))}</span>)}</span>:
      typeof v==='boolean'?<input type="checkbox" checked={v} onChange={e=>update(k,e.target.checked)}/>:
      typeof v==='number'?input(v,n=>update(k,n)):<input value={v} placeholder="rightHand" onChange={e=>update(k,e.target.value)}/>}
    </label>;
   })}
   <button disabled={!obj&&task!=='collisions'} onClick={()=>apply()}>{busy?'Working…':modes[task][0]}</button>
   {report&&<small style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{report}</small>}
  </fieldset>
 </details>;
}
