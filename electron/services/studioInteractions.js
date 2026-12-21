const T=require('three');
const {randomUUID}=require('crypto');
const {world}=require('./characterService');
const {create,limbs}=require('../shared/character.cjs');
const {check,number}=require('../shared/stage.cjs');
const {order}=require('../shared/interactions.cjs');
const {evaluate}=require('../shared/studio.cjs');
const V=a=>new T.Vector3(...a),Q=a=>new T.Quaternion().setFromEuler(new T.Euler(...a.map(T.MathUtils.degToRad)));
const rounded=a=>a.map(x=>+x.toFixed(6));
const euler=q=>rounded(new T.Euler().setFromQuaternion(q).toArray().slice(0,3).map(T.MathUtils.radToDeg));
const pos=m=>new T.Vector3().setFromMatrixPosition(m);
const turn=m=>new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(m));
const ease=t=>t*t*(3-2*t);
function context(scene){
 const get=id=>scene.objects.find(o=>o.id===id),solvers=new Map();
 async function pose(o,f){
  check(o?.rig&&o.clip===-1,'Select a mapped character in pose mode.');
  if(!solvers.has(o)){
   const solver=create(T,(await require('./studioMedia').media(o.source)).model,o.rig.skin);
   solver.checkRig(o.rig);solvers.set(o,solver);
  }
  return solvers.get(o).solve(o.rig,f,o.curve,world(scene,o,f));
 }
 async function anchor(o,f,bone){
  if(bone==null||bone==='')return world(scene,o,f);
  const joint=(await pose(o,f)).transforms[o.rig.map?.[bone]??bone];
  check(joint?.position,'Choose an existing bone ID or mapped joint role.');
  return new T.Matrix4().compose(V(joint.position),new T.Quaternion(...joint.orientation),V([1,1,1]));
 }
 return {get,pose,anchor};
}
async function resolve(scene){
 const {get,pose,anchor}=context(scene);
 for(const o of order(scene)){
  delete o.constraintFrames;
  if(o.rig?.directions)o.rig.directions=o.rig.directions.filter(d=>!d.studioInteraction);
  if(!o.links?.length)continue;
  const frames=[];
  for(const link of o.links){
   const {kind,start,end,offset,rotation,limb}=link,target=get(link.target);
   const actor=kind==='reach'||kind==='sit';
   delete link.warning;
   const layer={id:link.id,name:kind==='sit'?'Sit on surface':'Surface contact',enabled:true,studioInteraction:true,start,end,curve:'linear',keys:[],contacts:[]};
   const initial=actor?await pose(o,start):null;
   const map=o.rig?.map;
   const joint=(sample,k)=>{
    const j=sample.transforms[map?.[k]];check(j,'Map the hips and the affected limbs first.');return V(j.position);
   };
   // While rebuilding the cache, use the same hold semantics as timeline playback.
   const previous=frames.at(-1);
   const held=previous && o.links.some(l=>l.end===previous[0] && l.hold);
   let relative;
   if(kind==='attach'&&link.keep){
    const at=previous&&(held||previous[0]===start-1)?previous:[start,evaluate(o,start).position,evaluate(o,start).rotation];
    const parent=world(scene,get(o.parent),start);
    relative=(await anchor(target,start,link.bone)).invert().multiply(parent).multiply(new T.Matrix4().compose(V(at[1]),Q(at[2]),V([1,1,1])));
   }
   for(let f=start;f<=end;f++){
    if((f-start)%24===0)await new Promise(r=>setImmediate(r));
    const t=link.ease?ease(Math.min(1,(f-start)/link.ease)):1;
    if(actor){
     const sample=await pose(o,f),basis=world(scene,target,f);
     if(kind==='sit'){
      check(target.type==='box','Select the seat cushion or another box.');
      const seat=V([0,0,.5]).applyMatrix4(basis).add(V(offset));
      const delta=seat.sub(joint(sample,'hips')).multiplyScalar(t).add(V(sample.solvedPose.offset));
      layer.keys.push({frame:f,offset:rounded(delta.toArray())});
     }
     for(const role of kind==='sit'?['leftFoot','rightFoot']:[limb]){
      const chain=limbs[role],goal=joint(initial,role);
      if(kind==='reach')goal.lerp(V(offset).applyMatrix4(basis),t);
      const pole=kind==='sit'?V([0,-1,0]).applyQuaternion(turn(world(scene,o,f))):joint(sample,chain[1]).sub(joint(sample,chain[0]));
      layer.contacts.push({start:f,until:f,end:role,target:rounded(goal.toArray()),pole:pole.toArray(),orientation:initial.transforms[map[role]].orientation});
     }
    }else{
     let p,q;
     if(kind==='hinge'){
      const base=evaluate(o,f),pivot=V(offset).multiply(V(base.scale));
      const angle=T.MathUtils.degToRad(link.angle)*ease((f-start)/Math.max(1,end-start));
      const axis=new T.Vector3().setComponent('xyz'.indexOf(link.axis),1);
      const original=Q(held?previous[2]:base.rotation);
      q=original.clone().multiply(new T.Quaternion().setFromAxisAngle(axis,angle));
      p=V(held?previous[1]:base.position).add(pivot.clone().applyQuaternion(original)).sub(pivot.applyQuaternion(q));
     }else{
      const basis=await anchor(target,f,link.bone);
      const local=world(scene,get(o.parent),f).invert().multiply(basis);
      if(relative)local.multiply(relative);
      p=relative?pos(local):V(offset).applyMatrix4(local);
      q=turn(local);if(!relative)q.multiply(Q(rotation));
     }
     frames.push([f,rounded(p.toArray()),euler(q)]);
    }
   }
   if(actor){
    (o.rig.directions??=[]).push(layer);
    let missed=0,worst=0;
    for(let f=start;f<=end;f++){
     if((f-start)%24===0)await new Promise(r=>setImmediate(r));
     const actual=await pose(o,f);
     for(const c of layer.contacts.filter(c=>c.start===f)){
      const gap=joint(actual,c.end).distanceTo(V(c.target));
      if(gap>.01){missed++;worst=Math.max(worst,gap);}
     }
    }
    if(missed)link.warning=missed+' contacts miss by more than 1 cm. Largest gap '+worst.toFixed(3)+' m.';
   }
  }
  if(frames.length)o.constraintFrames=frames;
 }
 scene.interactionVersion=2;
}
async function action(scene,p,studio,jobs,app,paths){
 const {task,id}=p,object=scene.objects.find(o=>o.id===id);
 const save=async operations=>{
  const next=await studio({action:'update',projectId:scene.id,revision:scene.revision,operations});
  return {revision:next.revision,message:next.objects.find(o=>o.id===id)?.links?.map(l=>l.warning).filter(Boolean).join(' '),added:operations.filter(o=>o.op==='add').map(o=>o.id)};
 };
 if(task==='collisions')return require('./studioCollision').inspect(scene,p,context(scene));
 if(['rigid','cloth'].includes(task))return require('./studioDynamics').simulate(scene,p,save,context(scene),jobs,app,paths);
 check(object,'Select the character or object to control.');
 let links=structuredClone(object.links||[]);
 const changes=[];
 if(task==='unlink'){
  if(p.linkId)check(links.some(l=>l.id===p.linkId),'Select a saved interaction.');
  const removed=links.find(l=>l.id===p.linkId);
  if(removed?.displaced){
   const prior=links.find(l=>l.id===removed.displaced.id);
   if(prior){
    const {end,hold}=removed.displaced;
    check(!links.some(l=>l!==removed&&l!==prior&&l.start>prior.start&&l.start<=end),'Remove later overlapping grips first or undo the transfer.');
    prior.end=end;prior.hold=hold;
   }
  }
  links=p.linkId?links.filter(l=>l.id!==p.linkId):[];
 }else{
  const start=number(p.start??0,0,100000,true),end=number(p.end,start,Math.min(start+(task==='sit'?299:599),100000),true);
  let displaced;
  if(task==='transfer'){
   const old=links.slice().reverse().find(l=>l.start<start);
   check(old?.kind==='attach'&&(old.end>=start-1||old.hold),'Choose a transfer frame after an attachment begins.');
   displaced={id:old.id,end:old.end,hold:old.hold};
   old.end=Math.min(old.end,start-1);old.hold=true;
  }
  const kind=task==='transfer'?'attach':task;
  if(kind==='attach'){
   const receiver=scene.objects.find(o=>o.id===p.target);
   // A completed reach now precedes the grip. Preserve its world-space IK
   // samples without retaining a reverse dependency on the carried object.
   const completed=receiver?.links?.filter(l=>l.kind==='reach'&&l.target===id&&l.end<=start)||[];
   if(completed.length){
    const frozen=new Set(completed.map(l=>l.id));
    const rig=structuredClone(receiver.rig);
    for(const d of rig.directions||[])if(frozen.has(d.id)){
     delete d.studioInteraction;d.name='Approach before grip';
    }
    changes.push({op:'edit',id:receiver.id,patch:{rig,links:receiver.links.filter(l=>!frozen.has(l.id))}});
   }
  }
  const compatible=l=>object.rig&&(l.kind==='reach'&&kind==='reach'?l.limb!==(p.limb??'rightHand'):
   l.kind==='sit'&&kind==='reach'?(p.limb??'rightHand').endsWith('Hand'):kind==='sit'&&l.kind==='reach'&&l.limb.endsWith('Hand'));
  check(!links.some(l=>!compatible(l)&&l.start<=end&&l.end>=start),'Choose a free range or remove the existing interaction first.');
  links.push({kind,...(displaced?{displaced}:{}),id:randomUUID(),target:p.target,start,end,offset:p.offset??(kind==='sit'?[0,0,.1]:kind==='hinge'?[-.5,0,0]:[0,0,0]),
   rotation:p.rotation??[0,0,0],keep:p.keep??task==='transfer',hold:p.hold??true,limb:p.limb??'rightHand',bone:p.bone,
   angle:p.angle??90,axis:p.axis??'z',ease:p.ease??Math.min(12,end-start)});
  links.sort((a,b)=>a.start-b.start);
 }
 return {...await save([...changes,{op:'edit',id,patch:{links}}]),links};
}
module.exports={action,resolve,context};
