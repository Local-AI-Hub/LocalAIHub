const T=require('three');
const {check}=require('../shared/performance.cjs');
const {boneRole}=require('../shared/character.cjs');
const sides=['left','right'];
const roles=['hips','head',...sides.flatMap(s=>['Foot','Toe','Hand','Forearm','Shin','Thigh','Arm'].map(k=>s+k))];
const vec=a=>new T.Vector3(...a);
const quaternion=([w,x,y,z])=>new T.Quaternion(x,y,z,w).normalize();
const degrees=q=>q.angleTo(new T.Quaternion())*180/Math.PI;
const triple=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
function prepare(selection,args){
  const {scene,actor,start,end,plane,surface,map={},plants={},heightMeters,wristDegrees=85,popDegreesPerSecond=900,slideFraction=.018,soleMeters=0}=args;
  const shot=selection?.scenes?.find(s=>s.name===scene),rig=shot?.armatures?.find(o=>o.name===actor);
  check(rig&&!selection.missing?.length,'Inspect a scene with a linked armature and no missing assets.');
  check(Number.isInteger(start)&&Number.isInteger(end)&&end>start&&end-start<3000&&start>=-1048574&&end<=1048574,'Choose 2 to 3000 animation frames.');
  check(Boolean(surface)!==Boolean(plane)&&(surface?typeof surface==='string'&&surface.length<=200:
    triple(plane?.normal)&&vec(plane.normal).length()>.001&&triple(plane.point)),'Supply one world plane in meters or a support object with a local XY plane.');
  check([heightMeters??1,wristDegrees,popDegreesPerSecond,slideFraction,soleMeters].every(Number.isFinite)&&
    (heightMeters??1)>0&&wristDegrees>0&&wristDegrees<=180&&popDegreesPerSecond>0&&slideFraction>0&&soleMeters>=0,'Check the actor height, sole offset and motion limits.');
  check(map&&typeof map==='object'&&Object.keys(map).every(k=>roles.includes(k)&&rig.bones.some(b=>b.name===map[k])),'Map only listed armature bones.');
  const mapped={...map};
  const mainHip=rig.bones.some(b=>boneRole(b.name)==='hips');
  for(const bone of rig.bones){
    const token=bone.name.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig\d*/,'');
    const role=boneRole(bone.name)||({root:mainHip?undefined:'hips',lefttoebase:'leftToe',righttoebase:'rightToe',toel:'leftToe',toer:'rightToe'})[token];
    if(roles.includes(role)&&!mapped[role]&&!Object.values(mapped).includes(bone.name))mapped[role]=bone.name;
  }
  check(Object.keys(mapped).length&&new Set(Object.values(mapped)).size===Object.keys(mapped).length,'Map distinct bones for motion QA.');
  check(plants&&Object.entries(plants).every(([s,v])=>sides.includes(s)&&Array.isArray(v)&&v.length<=1000&&v.every(r=>Array.isArray(r)&&r.length===2&&r.every(Number.isInteger)&&r[0]>=start&&r[1]<=end&&r[1]>=r[0])),'Use left or right plant ranges within the sample.');
  return {scene,actor,start,end,plane,surface,map:mapped,plants,heightMeters,wristDegrees,popDegreesPerSecond,slideFraction,soleMeters};
}
function analyze(spec,{fps,scale,rows}){
  const {actor,start,end,plants,soleMeters}=spec;
  check(fps>0&&Number.isFinite(fps)&&scale>0&&rows.length===end-start+1&&rows.every((r,i)=>r.frame===start+i&&
    Object.keys(spec.map).every(k=>triple(r.joints[k]?.position)&&['rotation','local'].every(v=>r.joints[k][v].length===4&&r.joints[k][v].every(Number.isFinite)))),'Incomplete evaluated animation.');
  const issues=[],unavailable=[],gait={},peaks={},stance=[],previous={};
  const j=rows[0].joints;
  const height=spec.heightMeters||Math.max(0,...sides.map(s=>j.head&&j[s+'Foot']?vec(j.head.position).distanceTo(vec(j[s+'Foot'].position)):0));
  let issueCount=0;
  function measure(metric,role,frame,value,limit,unit,confidence){
    const item={metric,actor,role,frame,seconds:(frame-start)/fps,value,limit,unit,confidence};
    const k=metric+' '+role;
    if(!peaks[k]||peaks[k].value<value)peaks[k]=item;
    if(value>limit){issueCount++;if(issues.length<200)issues.push(item);}
  }
  for(const r of rows){
    for(const [role,b] of Object.entries(r.joints)){
      const q=quaternion(b.rotation);
      if(previous[role]){
        const prev=previous[role];
        measure('rotation speed',role,r.frame,q.angleTo(prev.q)*fps*180/Math.PI,spec.popDegreesPerSecond,'degrees/s','evaluated');
        if(height)measure('translation speed',role,r.frame,vec(b.position).distanceTo(prev.p)*fps/height,8,'heights/s','evaluated');
      }
      previous[role]={q,p:vec(b.position)};
      if(role.endsWith('Hand'))measure('wrist excursion',role,r.frame,degrees(quaternion(b.local)),spec.wristDegrees,'degrees','rest-relative');
    }
  }
  for(const side of sides){
    if(!j[side+'Hand'])unavailable.push(side+' wrist');
    const role=side+(j[side+'Toe']?'Toe':'Foot');
    if(!j[role]||!height){unavailable.push(side+' stance and sliding');continue;}
    const points=rows.map(r=>{
      const n=vec(r.plane.normal).normalize(),v=vec(r.joints[role].position).sub(vec(r.plane.point));
      const distance=v.dot(n)-soleMeters;
      v.addScaledVector(n,-v.dot(n));
      if(r.plane.rotation)v.applyQuaternion(quaternion(r.plane.rotation).invert());
      return {v,distance};
    });
    let anchor,count=0,steps=0;
    const manual=plants[side];
    points.forEach(({v,distance},i)=>{
      const frame=i+start,near=k=>Math.abs(points[k]?.distance??Infinity)<height*.03;
      const planted=manual?manual.some(([a,b])=>a<=frame&&frame<=b):near(i)&&(near(i-1)||near(i+1))&&
        Math.abs(distance-points[Math.max(0,i-1)].distance)*fps<height*.35;
      if(!planted){anchor=null;return;}
      if(!anchor){anchor=v;steps++;stance.push({side,start:frame,end:frame});}
      stance.at(-1).end=frame;count++;
      measure('plant drift',role,frame,anchor.distanceTo(v),height*spec.slideFraction,'m',manual?'annotated':'inferred');
      measure('support error',role,frame,Math.abs(distance),height*.03,'m',manual?'annotated':'inferred');
    });
    gait[side]={steps,stanceSeconds:count/fps,stanceFraction:count/rows.length,source:manual?'annotated':'inferred'};
    if(!count)unavailable.push(side+' plant drift');
  }
  if(!height)unavailable.push('normalized translation');
  return {kind:'motionQA',actor,scene:spec.scene,start,end,fps,metersPerUnit:scale,heightMeters:height||null,
    heightSource:spec.heightMeters?'measured':height?'head to foot estimate':'unavailable',map:spec.map,
    status:issueCount?'review':unavailable.length?'incomplete':'clear',issueCount,issues,peaks:Object.values(peaks),stance,gait,unavailable};
}
module.exports={prepare,analyze};
