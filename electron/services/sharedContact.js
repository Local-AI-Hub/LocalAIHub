const {randomUUID}=require('crypto');
const T=require('three');
const {create,limbs}=require('../shared/character.cjs');
const {check,frame}=require('../shared/performance.cjs');
const {world}=require('./characterService');
const {media}=require('./studioMedia');

// Sample the common anchor before solving either participant. Both layers
// are committed at one scene revision, so solve order never feeds back.
async function contact(args,studio){
  const {projectId,revision,objectId,partnerId,mode='midpoint',start,end,
    limb='leftHand',partnerLimb='rightHand',anchorId,entryId,action}=args;
  const scene=await studio({action:'open',projectId});
  check(scene.revision===revision,'Reload the changed scene first.');
  const objects=[objectId,partnerId].map(id=>scene.objects.find(o=>o.id===id));
  check(objectId!==partnerId&&objects.every(o=>o?.rig&&o.clip===-1),'Choose two different characters in pose mode.');
  const id=entryId??randomUUID();
  const rigs=objects.map((o,i)=>{
    const layers=o.rig.directions||[];
    if(entryId!=null)check(layers.some(d=>d.id===id&&d.sharedWith===objects[1-i].id),'Select a contact shared by both characters.');
    return {...o.rig,directions:layers.filter(d=>d.id!==id)};
  });
  const save=()=>studio({action:'update',projectId,revision,operations:objects.map((o,i)=>({op:'edit',id:o.id,patch:{rig:rigs[i]}}))});
  if(action==='removeContact'){
    check(entryId,'Choose a shared contact.');
    const saved=await save();
    return {revision:saved.revision,entryId:id};
  }
  check(frame(start)&&frame(end)&&end>=start&&end-start<600,'Choose 1 to 600 frames.');
  const anchor=scene.objects.find(o=>o.id===anchorId);
  check(['midpoint','follow','anchor'].includes(mode)&&(mode!=='anchor'||anchor&&!objects.includes(anchor)),'Choose a separate scene anchor.');
  const ends=[limb,partnerLimb];
  const poles=[args.pole,args.partnerPole],offsets=[args.offset,args.partnerOffset];
  for(const v of [...poles,...offsets])check(v===undefined||Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=10000),'Use three finite coordinates.');
  const solvers=[];
  for(const [i,o] of objects.entries()){
    check(Object.hasOwn(limbs,ends[i])&&limbs[ends[i]].every(k=>rigs[i].map?.[k]!=null),'Map all three joints on each selected limb.');
    const solver=create(T,(await media(o.source)).model,o.rig.skin);
    solver.checkRig(rigs[i]);
    solvers.push(solver);
  }
  const layers=objects.map((o,i)=>({id,sharedWith:objects[1-i].id,name:'Contact with '+objects[1-i].name.slice(0,80),
    start,end,enabled:true,curve:'linear',keys:[],contacts:[]}));
  const worst=[0,0],missed=[0,0];
  for(let f=start;f<=end;f++){
    if((f-start)%16===0)await new Promise(resolve=>setImmediate(resolve));
    const matrices=objects.map(o=>world(scene,o,f));
    const poses=solvers.map((s,i)=>s.solve(rigs[i],f,objects[i].curve,matrices[i]).transforms);
    const point=(i,role)=>new T.Vector3(...poses[i][rigs[i].map[role]].position);
    const center=point(0,limb);
    if(mode==='midpoint')center.lerp(point(1,partnerLimb),.5);
    const basis=mode==='anchor'?world(scene,anchor,f):new T.Matrix4().makeTranslation(center);
    for(const [i,s] of solvers.entries()){
      const role=ends[i],chain=limbs[role];
      const target=new T.Vector3(...(offsets[i]||[0,0,0])).applyMatrix4(basis);
      const pole=poles[i]||point(i,chain[1]).sub(point(i,chain[0])).toArray();
      const c={end:role,start:f,until:f,target:target.toArray(),pole,orientation:poses[i][rigs[i].map[role]].orientation};
      layers[i].contacts.push(c);
      const test={...rigs[i],directions:[...rigs[i].directions,{...layers[i],contacts:[c]}]};
      const actual=s.solve(test,f,objects[i].curve,matrices[i]).transforms[rigs[i].map[role]];
      const error=target.distanceTo(new T.Vector3(...actual.position));
      if(error>.001)missed[i]++;
      worst[i]=Math.max(worst[i],error);
    }
  }
  rigs.forEach((r,i)=>{r.directions.push(layers[i]);solvers[i].checkRig(r);});
  const report={frames:end-start+1,missed,worstMeters:worst};
  if(action==='previewContact')return report;
  const saved=await save();
  return {revision:saved.revision,entryId:id,...report};
}
module.exports={contact};
