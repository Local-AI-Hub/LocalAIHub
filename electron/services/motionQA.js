const T=require('three');
const {check}=require('../shared/performance.cjs');
const {boneRole}=require('../shared/character.cjs');
const sides=['left','right'];
const {roles}=require('../agent/motionOptions.cjs');
const vec=a=>new T.Vector3(...a);
const quaternion=([w,x,y,z])=>new T.Quaternion(x,y,z,w).normalize();
const degrees=q=>q.angleTo(new T.Quaternion())*180/Math.PI;
const triple=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
function single(selection,args){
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
function evaluate(spec,{fps,scale,rows},others){
  const {actor,start,end,plants,soleMeters}=spec;
  check(fps>0&&Number.isFinite(fps)&&scale>0&&rows.length===end-start+1&&rows.every((r,i)=>r.frame===start+i&&
    Object.keys(spec.map).every(k=>triple(r.joints[k]?.position)&&['rotation','local'].every(v=>r.joints[k][v].length===4&&r.joints[k][v].every(Number.isFinite)))),'Incomplete evaluated animation.');
  const issues=[],unavailable=[],gait={},peaks={},stance=[],previous={};
  const j=rows[0].joints;
  const height=spec.heightMeters||Math.max(0,...sides.map(s=>j.head&&j[s+'Foot']?vec(j.head.position).distanceTo(vec(j[s+'Foot'].position)):0));
  let issueCount=0,suppressed=0;
  function measure(metric,role,frame,value,limit,unit,confidence){
    const item={metric,actor,role,frame,seconds:(frame-start)/fps,value,limit,unit,confidence};
    const k=metric+' '+role;
    if(!peaks[k]||peaks[k].value<value)peaks[k]=item;
    if(value>limit&&spec.intentional.some(x=>x.metric===metric&&x.role===role&&x.start<=frame&&x.end>=frame)){suppressed++;return;}
    if(value>limit){issueCount++;if(issues.length<2000)issues.push(item);}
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
      measure('floor penetration',role,frame,-distance,height*.015,'m','support plane');
      if(planted||sides.every(s=>{const b=rows[i].joints[s+'Foot'];return b&&vec(b.position).sub(vec(rows[i].plane.point)).dot(vec(rows[i].plane.normal).normalize())-soleMeters>height*.03}))
        measure('floating foot',role,frame,distance,height*.03,'m',manual?'annotated':'possible flight');
      if(!planted){anchor=null;return;}
      if(!anchor){anchor=v;steps++;stance.push({side,start:frame,end:frame});}
      stance.at(-1).end=frame;count++;
      measure('plant drift',role,frame,anchor.distanceTo(v),height*spec.slideFraction,'m',manual?'annotated':'inferred');
      measure('support error',role,frame,Math.abs(distance),height*.03,'m',manual?'annotated':'inferred');
    });
    gait[side]={steps,stanceSeconds:count/fps,stanceFraction:count/rows.length,source:manual?'annotated':'inferred'};
    if(!count)unavailable.push(side+' plant drift');
  }
  extended(spec,rows,others,height,measure,unavailable);
  if(!height)unavailable.push('normalized translation');
  return {kind:'motionQA',actor,scene:spec.scene,start,end,fps,metersPerUnit:scale,heightMeters:height||null,
    heightSource:spec.heightMeters?'measured':height?'head to foot estimate':'unavailable',map:spec.map,
    status:issueCount?'review':unavailable.length?'incomplete':'clear',issueCount,suppressed,issues,peaks:Object.values(peaks),stance,gait,unavailable};
}

const name=v=>typeof v==='string'&&v.length>0&&v.length<=200;
function prepare(selection,args){
  function build(a){
    const base=single(selection,a);
    const {contacts=[],props=[],references=[],colliders=[],heading,stanceFraction=.32,intentional=[]}=a;
    const interval=r=>Number.isInteger(r.start)&&Number.isInteger(r.end)&&r.start>=base.start&&r.end<=base.end&&r.start<=r.end;
    const tolerance=r=>r.limit==null||Number.isFinite(r.limit)&&r.limit>0;
    check([contacts,props,references,colliders,intentional].every(Array.isArray)&&contacts.length<=64&&props.length<=16&&references.length<=512&&colliders.length<=16&&intentional.length<=100,'Reduce QA targets or reference samples.');
    check(colliders.every(name)&&props.every(p=>name(p.object)&&interval(p)&&tolerance(p)&&['prop','door'].includes(p.kind)),'Use named colliders and stationary prop or door intervals.');
    check(contacts.every(c=>interval(c)&&name(c.object)&&['hips','leftHand','rightHand'].includes(c.role)&&tolerance(c)&&(!c.offset||triple(c.offset))),'Specify contact role, target and frame range.');
    check(references.every(r=>interval(r)&&tolerance(r)&&(r.shape?name(r.shape)&&name(r.object)&&Number.isFinite(r.value):roles.includes(r.role)&&(triple(r.position)||triple(r.direction)&&vec(r.direction).length()>0))),'Use a position, gaze direction or shape reference within the sample.');
    check(intentional.every(i=>interval(i)&&name(i.role)&&name(i.metric))&&(!heading||triple(heading)&&vec(heading).length()>0)&&Number.isFinite(stanceFraction)&&stanceFraction>0,'Check heading, stance or intentional exceptions.');
    const targets=[...new Set([...colliders,...props.map(p=>p.object),...contacts.map(c=>c.object)])];
    return {...base,targets,contacts,props,references,colliders,heading,stanceFraction,intentional};
  }
  const {actors=[],scene,start,end,plane,surface}=args;
  check(Array.isArray(actors)&&actors.length<=3,'Choose up to three additional actors.');
  const spec=build(args);
  spec.actors=actors.map(a=>build({...(a.surface||a.plane?{}:{plane,surface}),...a,scene,start,end}));
  const all=[spec,...spec.actors];
  check(new Set(all.map(a=>a.actor)).size===all.length&&all.reduce((n,a)=>n+Object.keys(a.map).length+a.targets.length,0)*(end-start+1)<=110000,'Choose distinct actors or shorten the QA sample.');
  return spec;
}
function extended(spec,rows,others,h,measure,missing){
  const {targets,contacts,props,references,colliders,heading}=spec;
  const unavailable=new Set();
  for(const [key,label] of [['position','motion'],['direction','gaze'],['shape','face timing']])
    if(!references.some(r=>r[key]))unavailable.add(label+' reference');
  if(!props.length)unavailable.add('stationary prop or door intervals');
  if(!contacts.some(c=>c.role==='hips'))unavailable.add('seat contacts');
  if(!contacts.some(c=>c.role.endsWith('Hand')))unavailable.add('hand contacts');
  if(!heading)unavailable.add('expected travel direction');
  if(!colliders.length)unavailable.add('set collisions');
  const relative=(p,t)=>vec(p).sub(vec(t.position)).applyQuaternion(quaternion(t.rotation).invert());
  const active=(r,f)=>r.start<=f&&f<=r.end;
  const anchors=new Map();
  let travelMeasured=false;
  rows.forEach((r,i)=>{
    const f=r.frame,j=r.joints,t=r.targets;
    const test=(metric,role,v,l,u='m',c='evaluated')=>measure(metric,role,f,v,l,u,c);
    const n=vec(r.plane.normal).normalize();
    const local=(row,b)=>relative(b.position,{position:row.plane.point,rotation:row.plane.rotation||[1,0,0,0]});
    const up=r.plane.rotation?n.clone().applyQuaternion(quaternion(r.plane.rotation).invert()):n;
    const dir=heading&&vec(heading).projectOnPlane(up).normalize();
    if(dir?.length()&&j.hips&&i>=3){
      const prev=rows[i-3],d=local(r,j.hips).sub(local(prev,prev.joints.hips)).projectOnPlane(up);
      if(d.length()>.025){travelMeasured=true;test('travel heading','hips',d.angleTo(dir)*180/Math.PI,45,'degrees','expected direction');}
    }
    if(h&&j.leftFoot&&j.rightFoot){
      const span=local(r,j.leftFoot).sub(local(r,j.rightFoot)).projectOnPlane(up);
      const axis=dir?.length()?dir.clone():j.leftThigh&&j.rightThigh?local(r,j.leftThigh).sub(local(r,j.rightThigh)).cross(up).normalize():j.hips?new T.Vector3(0,1,0).applyQuaternion(quaternion(j.hips.rotation)).applyQuaternion(quaternion(r.plane.rotation||[1,0,0,0]).invert()).projectOnPlane(up).normalize():null;
      if(axis?.length()>.01)test('stance width','feet',Math.abs(span.dot(axis.cross(up))),h*spec.stanceFraction,'m',heading?'specified heading':'hip axis estimate');
      else unavailable.add('lateral stance heading');
    }else unavailable.add('lateral stance');
    if(i&&i+1<rows.length)for(const key of ['joints','targets'])for(const [role,b] of Object.entries(r[key])){
      const a=rows[i-1][key][role],z=rows[i+1][key][role];
      const deviation=(distance)=>Math.min(distance(a,b),distance(z,b))-distance(a,z);
      test('single frame pop',role,deviation((x,y)=>vec(x.position).distanceTo(vec(y.position))),.04,'m','reversal candidate');
      test('angular pop',role,deviation((x,y)=>quaternion(x.rotation).angleTo(quaternion(y.rotation)))*180/Math.PI,25,'degrees','reversal candidate');
    }
    for(const p of props)if(active(p,f)){
      const a=rows[p.start-spec.start].targets[p.object],b=t[p.object];
      test(p.kind+' movement',p.object,vec(a.position).distanceTo(vec(b.position)),p.limit??.01);
      test(p.kind+' rotation',p.object,quaternion(a.rotation).angleTo(quaternion(b.rotation))*180/Math.PI,2,'degrees');
    }
    for(const c of contacts)if(active(c,f)){
      if(!j[c.role]){unavailable.add(c.role+' contact');continue;}
      const point=relative(j[c.role].position,t[c.object]);
      if(!anchors.has(c))anchors.set(c,point);
      test(c.role==='hips'?'seat support':'grasp',c.role+' / '+c.object,point.distanceTo(vec(c.offset||[0,0,0])),c.limit??.05,'m','target local offset');
      test('contact drift',c.role+' / '+c.object,point.distanceTo(anchors.get(c)),c.limit??.05);
    }
    for(const [index,ref] of references.entries())if(active(ref,f)){
      const b=j[ref.role];
      if(ref.shape&&Number.isFinite(r.face[index]))test('face timing',ref.shape,Math.abs(r.face[index]-ref.value),ref.limit??.15,'weight','reference');
      else if(b&&ref.position)test('motion reference',ref.role,vec(b.position).distanceTo(vec(ref.position)),ref.limit??.05);
      else if(b&&ref.direction)test('gaze reference',ref.role,new T.Vector3(0,1,0).applyQuaternion(quaternion(b.rotation)).angleTo(vec(ref.direction))*180/Math.PI,ref.limit??20,'degrees','bone +Y proxy');
      else unavailable.add('reference '+(ref.shape||ref.role));
    }
    for(const [role,b] of Object.entries(j)){
      const v=vec(b.position);
      for(const id of colliders){
        const box=t[id].bounds;
        if(!box){unavailable.add(id+' mesh bounds');continue;}
        if(contacts.some(c=>c.object===id&&c.role===role&&active(c,f)))continue;
        const depth=t[id].distances?.[role];
        const bound=Math.min(...b.position.flatMap((x,k)=>[x-box[0][k],box[1][k]-x]));
        if(bound>=0)test('set penetration',role+' / '+id,depth??bound,.015,'m',depth==null?'evaluated AABB proxy':'nearest evaluated surface normal');
      }
      for(const other of [{actor:spec.actor,rows},...others]){
        if(other.rows===rows&&!role.endsWith('Hand'))continue;
        const o=other.rows[i].joints;
        if(!o.hips||!o.head){unavailable.add(other.actor+' torso proxy');continue;}
        const line=new T.Line3(vec(o.hips.position),vec(o.head.position));
        test('torso intrusion',role+' / '+other.actor,line.distance()*.23-v.distanceTo(line.closestPointToPoint(v,true,new T.Vector3())),.02,'m','capsule proxy');
      }
    }
  });
  if(heading&&!travelMeasured)unavailable.add('insufficient travel');
  missing.push(...unavailable);
}
function analyze(spec,data){
  const actors=[spec,...spec.actors],samples=[data,...data.others];
  const reports=actors.map((a,i)=>evaluate(a,samples[i],samples.map((d,k)=>({actor:actors[k].actor,rows:d.rows})).filter((_,k)=>i!==k)));
  const issueCount=reports.reduce((n,r)=>n+r.issueCount,0),issues=reports.flatMap(r=>r.issues);
  const unavailable=reports.flatMap(r=>r.unavailable.map(u=>r.actor+' / '+u));
  return {...reports[0],actors:reports.map(({issues,...r})=>r),issueCount,issues,truncated:issueCount>issues.length,unavailable,
    status:issueCount?'review':unavailable.length?'incomplete':'clear'};
}
module.exports={prepare,analyze};
