const T=require('three');
const {check,frame,last}=require('../shared/performance.cjs');
const {create}=require('../shared/character.cjs');
const {world}=require('./characterService');
const fingers=['thumb','index','middle','ring','pinky'];
const gestures={thumbsUp:[0,1,1,1,1],hook:[.2,.83,.9,.87,.8],wave:[.18,.08,.11,.15,.2],open:[0,0,0,0,0],fist:[.86,1,1,1,1],relaxed:[.3,.25,.36,.4,.5],point:[.5,0,1,1,1],pinch:[.72,.68,.15,.2,.27],grip:[.72,.75,.83,.86,.9],peace:[.6,0,0,1,1]};
function suggest(bones,side,wrist){
  const result={};
  const byId=new Map(bones.map(b=>[b.id,b]));
  for(const bone of bones){
    const n=bone.name.toLowerCase().replace(/[^a-z0-9]/g,'').replace('little','pinky');
    if(wrist!=null){
      let p=bone.parent;
      while(p!=null&&p!==wrist)p=byId.get(p)?.parent;
      if(p!==wrist)continue;
    }else if(!n.includes(side)&&!n.endsWith(side[0]))continue;
    for(const f of fingers){
      if(!n.includes(f))continue;
      const i=+(n.match(/0?([123])(?:[lr])?$/)?.[1]||0)||['proximal','intermediate','distal'].findIndex(t=>n.includes(t))+1;
      if(i)(result[f]??=[null,null,null])[i-1]=bone.id;
    }
  }
  return result;
}
function directions(points){
  const v=points.map(p=>new T.Vector3(...p));
  return fingers.map((_,i)=>{
    const b=1+i*4;
    const links=[v[b].clone().sub(v[0]),...Array.from({length:3},(_,j)=>v[b+j+1].clone().sub(v[b+j]))];
    return links.slice(1).map((d,j)=>Math.min(110,T.MathUtils.radToDeg(d.angleTo(links[j]))));
  });
}
function palm(points){
  const forward=points[1].clone().lerp(points[2],.5).sub(points[0]).normalize();
  const normal=forward.clone().cross(points[1].clone().sub(points[2])).normalize();
  if(!forward.lengthSq()||!normal.lengthSq())return null;
  const side=normal.clone().cross(forward);
  return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(side,normal,forward));
}
function track(rows,{side,mirror,swap=false,smoothing=.3,start},make){
  const keys=[],missing=[];
  let prior;
  for(const [i,row] of rows.entries()){
    // MediaPipe labels assume a mirrored selfie.
    const hit=row.filter(h=>h.confidence>=.55&&((h.side===side)===(!!mirror!==!!swap))).sort((a,b)=>b.confidence-a.confidence)[0];
    if(!hit){missing.push(i+start);continue;}
    const bend=directions(hit.points).map((v,n)=>v.map((x,j)=>prior?x*(1-smoothing)+prior[n][j]*smoothing:x));
    keys.push(make(i+start,bend,hit.points));prior=bend;
  }
  check(keys.length,'No confident hand samples. Check the side, crop, mirror and label swap.');
  return {keys,missing};
}
async function action(args){
  const {action,side='left',frame:start,end,axis='x',axes={},strength=1,smoothing=.3,gesture='grip',mapping,gripId}=args;
  check(['left','right'].includes(side),'Select left or right.');
  const scene=await require('./studioService').studio({action:'open',projectId:args.projectId});
  check(scene.revision===args.revision,'Reload the character before editing hands.');
  const o=scene.objects.find(n=>n.id===args.objectId);
  check(o&&o.clip===-1&&['asset','skeleton'].includes(o.type),'Select a skinned character in pose mode.');
  const {model}=await require('./studioMedia').media(o.source);
  const solver=create(T,model,o.rig?.skin??0),rig=o.rig||{map:solver.suggested};
  solver.checkRig(rig);
  const wrist=rig.map?.[side+'Hand'];
  const suggested=suggest(solver.bones,side,wrist);
  if(action==='inspect')return {suggested,wrist,bones:solver.bones,gestures};
  check(frame(start)&&frame(end)&&end>=start&&end-start<600,'Use a range of up to 600 frames.');
  check([strength,smoothing].every(v=>Number.isFinite(v)&&v>=0&&v<=1),'Set strength and smoothing from 0 to 1.');
  const map=mapping??suggested,seen=new Set();
  for(const [name,ids] of Object.entries(map)){
    check(fingers.includes(name)&&Array.isArray(ids)&&ids.length===3,'Supply three joint IDs per finger, with null for missing joints.');
    for(const id of ids){
      if(id==null)continue;
      check(!seen.has(id)&&solver.bones.some(b=>b.id===id)&&!Object.values(rig.map||{}).includes(id),'Choose distinct finger joints from this skin.');
      seen.add(id);
    }
  }
  check(seen.size,'Map at least one finger joint to the selected hand.');
  let lastWrist;
  const make=(frame,bends,points)=>{
    const rotations={};
    fingers.forEach((name,i)=>map[name]?.forEach((id,j)=>{
      if(id==null)return;
      const a=axes[name]??axis;
      check(typeof a==='string'&&/^-?[xyz]$/.test(a),'Use x, y, z or a negative axis.');
      const v=[0,0,0];
      v['xyz'.indexOf(a.at(-1))]=+(bends[i][j]*strength*(a.startsWith('-')?-1:1)).toFixed(3);
      if(action==='gesture'&&!j){
        const opposition=i===0&&['grip','fist','pinch'].includes(gesture)?bends[i][j]*1.25:0;
        v[a.endsWith('z')?0:2]=((args.spread??0)*[-24,-12,-3,6,15][i]+opposition)*(side==='left'?1:-1)*strength;
      }
      rotations[id]=v;
    }));
    if(points&&args.wrist!==false&&!gripId&&wrist!=null&&map.index?.[0]!=null&&map.pinky?.[0]!=null){
      const solved=solver.solve(rig,frame,o.curve,world(scene,o,frame));
      const native=palm([wrist,map.index[0],map.pinky[0]].map(id=>new T.Vector3(...solved.transforms[id].position)));
      const captured=palm([0,5,17].map(i=>new T.Vector3(...points[i])));
      if(native&&captured){
        const w=new T.Quaternion(...solved.transforms[wrist].orientation);
        const local=new T.Quaternion().setFromEuler(new T.Euler(...(solved.solvedPose.rotations[wrist]||[0,0,0]).map(T.MathUtils.degToRad)));
        local.multiply(w.clone().invert()).multiply(captured).multiply(native.invert()).multiply(w);
        if(lastWrist)local.slerp(lastWrist,smoothing);
        lastWrist=local;
        rotations[wrist]=new T.Euler().setFromQuaternion(local).toArray().slice(0,3).map(T.MathUtils.radToDeg);
      }
    }
    return {frame,rotations};
  };
  let keys,missing=[];
  if(action==='capture'){
    const r=scene.reference;
    check(r&&start>=r.start&&end<=last(r,scene.fps),'Choose frames inside the linked recording.');
    const info=await require('fs').promises.stat(r.filePath).catch(()=>null);
    check(info&&info.size+'-'+info.mtimeMs===r.version,'Relink the changed recording.');
    const rows=await require('./motionCapture').detect(r,start,end-start+1,scene.fps,false,args.crop,true);
    ({keys,missing}=track(rows,{start,side,mirror:r.mirror,swap:args.swap,smoothing},make));
  }else{
    check(action==='gesture'&&Object.hasOwn(gestures,gesture),'Choose a gesture.');
    const {diameter,closeFrames=0,spread=0,jointCurls={}}=args;
    check(Number.isFinite(spread)&&Math.abs(spread)<=1&&Number.isInteger(closeFrames)&&closeFrames>=0&&closeFrames<=end-start,'Use spread from -1 to 1 and close the hand inside the frame range.');
    check(diameter===undefined||(gesture==='grip'&&Number.isFinite(diameter)&&diameter>=.005&&diameter<=.2),'For a grip, use a diameter between 0.005 and 0.2 metres.');
    check(jointCurls&&typeof jointCurls==='object'&&!Array.isArray(jointCurls)&&Object.entries(jointCurls).every(([f,v])=>
      fingers.includes(f)&&Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&x>=0&&x<=1)),'Give three curl amounts from zero to one for each edited finger.');
    const bends=gestures[gesture].map((fallback,i)=>{
      const curl=args.curls?.[fingers[i]]??(diameter===undefined?fallback:Math.min(1,fallback*1.26/(1+diameter*6)));
      check(Number.isFinite(curl)&&curl>=0&&curl<=1,'Keep each finger curl from 0 to 1.');
      return (i?[74,98,65]:[36,57,68]).map((a,j)=>a*(jointCurls[fingers[i]]?.[j]??curl));
    });
    keys=closeFrames?[make(start,bends.map(()=>[0,0,0])),make(start+closeFrames,bends)]:[make(start,bends)];
  }
  const contacts=[];
  if(gripId){
    const target=scene.objects.find(n=>n.id===gripId);
    check(target&&target!==o&&wrist!=null&&rig.map[side+'Arm']!=null&&rig.map[side+'Forearm']!=null,'Map the entire arm and choose a separate grip target.');
    const {offset=[0,0,0],pole=[0,1,0]}=args;
    check([pole,offset].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))&&Math.hypot(...pole)>0,'Use XYZ triples for the grip offset and nonzero pole.');
    const first=keys[0].frame;
    const initial=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(world(scene,target,first))).invert();
    const startHand=solver.solve(rig,first,o.curve,world(scene,o,first)).transforms[wrist];
    initial.multiply(new T.Quaternion(...startHand.orientation));
    for(let f=keys[0].frame;f<=(action==='capture'?keys.at(-1).frame:end);f++){
      const m=world(scene,target,f);
      const location=new T.Vector3(...offset).applyMatrix4(m);
      const orientation=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(m)).multiply(initial).normalize().toArray();
      contacts.push({end:side+'Hand',start:f,until:f,target:location.toArray(),pole,orientation});
    }
  }
  const plan={name:side+' '+(action==='gesture'?gesture:'finger capture'),curve:'linear',start:keys[0].frame,end:action==='gesture'?end:keys.at(-1).frame,keys,contacts};
  return {revision:scene.revision,missing,plan};
}
module.exports={action,track,suggest};

require('./storageOperations').protect(module.exports, ['action']);
