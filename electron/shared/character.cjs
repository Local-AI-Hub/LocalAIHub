// Joint IDs are glTF node indices, never display names. All target coordinates
// use the same Z-up world space as Studio cameras and parent groups.
const performance=require('./performance.cjs');
const limbs={
  leftFoot:['leftThigh','leftShin','leftFoot'],rightFoot:['rightThigh','rightShin','rightFoot'],
  leftHand:['leftArm','leftForearm','leftHand'],rightHand:['rightArm','rightForearm','rightHand']
};
const roles=['hips','spine','chest','neck','head',...Object.values(limbs).flat()];
const aliases={hips:['pelvis','hip'],leftThigh:['leftupleg','thighl','upperlegl','upperleg01l'],leftShin:['leftlowerleg','leftleg','calfl','shinl','lowerlegl','lowerleg01l'],
  leftFoot:['footl','anklel'],leftArm:['upperarml','upperarm01l','leftupperarm'],leftForearm:['forearml','lowerarml','lowerarm01l','leftlowerarm'],leftHand:['handl','wristl']};
for(const role of Object.keys(aliases).filter(r=>r.startsWith('left')))
  aliases[role.replace('left','right')]=aliases[role].map(s=>s.replace('left','right').replace(/l$/,'r'));
function assert(ok,message='Check character keys, bone IDs and contact intervals.'){
  if(!ok)throw Error(message);
}
const index=v=>Number.isInteger(v)&&v>=0&&v<100000;
const vec=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=10000);
const anim=require('./animation.cjs');
function validate(r){
  assert(r&&typeof r==='object'&&!Array.isArray(r));
  if(r.faceCalibration!==undefined)require('./faceCalibration.cjs').validate(r.faceCalibration);
  if(r.faceControls!==undefined)require('./faceControls.cjs').validate(r.faceControls);
  const {map={},keys=[],contacts=[],limits={},poses=[]}=r;
  assert([map,limits].every(v=>v&&typeof v==='object'&&!Array.isArray(v)));
  assert(Object.entries(map).every(([k,v])=>roles.includes(k)&&index(v))&&new Set(Object.values(map)).size===Object.keys(map).length,'Map each role to a distinct bone.');
  assert(Array.isArray(keys));
  assert(keys.length<=6000,'Each skeletal pose track can have up to 6,000 keyframes. Remove extra keys or split the animation across pose layers.');
  assert(Array.isArray(contacts)&&contacts.length<=600&&Array.isArray(poses)&&poses.length<=100);
  for(const values of [r.appearance??{},r.lengths??{}])
    assert(typeof values==='object'&&!Array.isArray(values)&&Object.keys(values).length<=256);
  for(const [name,v] of Object.entries(r.appearance??{}))
    assert(name.length&&name.length<=128&&Number.isFinite(v)&&v>=0&&v<=1,'Use morph weights from zero to one.');
  for(const [id,v] of Object.entries(r.lengths??{}))
    assert(index(+id)&&String(+id)===id&&Number.isFinite(v)&&v>=.5&&v<=1.5,'Use joint lengths from 0.5 to 1.5.');
  performance.validate(r.directions||[]);
  for(const d of r.directions||[])validate({map,keys:d.keys.map(k=>({frame:k.frame,offset:k.offset??[0,0,0],rotations:k.rotations??{}})),contacts:d.contacts});
  function pose(p){
    assert(p&&vec(p.offset)&&p.rotations&&typeof p.rotations==='object'&&!Array.isArray(p.rotations));
    for(const [id,angles] of Object.entries(p.rotations))assert(index(+id)&&String(+id)===id&&vec(angles));
  }
  anim.layers(r.layers,l=>{assert(Array.isArray(l.keys)&&(l.includeOffset===undefined||typeof l.includeOffset==='boolean'));validate({keys:l.keys,map});});
  keys.forEach((p,i)=>{pose(p);anim.curve(p.curve);assert(index(p.frame)&&(!i||keys[i-1].frame<p.frame),'Order pose keys by increasing frame.');});
  for(const p of poses){pose(p);assert(typeof p.name==='string'&&p.name.trim()&&p.name.length<=80);}
  for(const [id,bounds] of Object.entries(limits)){
    assert(index(+id)&&String(+id)===id&&Array.isArray(bounds)&&bounds.length===2&&bounds.every(vec)&&bounds[0].every((n,i)=>n<=bounds[1][i]));
  }
  contacts.forEach((c,i)=>{
    assert(c&&typeof c.end==='string'&&Object.hasOwn(limbs,c.end)&&index(c.start)&&index(c.until)&&c.start<=c.until&&vec(c.target)&&vec(c.pole));
    assert(!c.orientation||Array.isArray(c.orientation)&&c.orientation.length===4&&c.orientation.every(Number.isFinite)&&Math.abs(Math.hypot(...c.orientation)-1)<.001);
    assert(limbs[c.end].every(role=>index(map[role])),'Map all three limb joints before adding a target.');
    assert(!contacts.slice(0,i).some(d=>d.end===c.end&&d.start<=c.until&&d.until>=c.start),'Contact ranges on one limb must not overlap.');
  });
}
function poseAt(r,frame,curve){
  const pose=basePose(r,frame,curve);
  for(const l of r.layers||[]){
    const w=anim.strength(l,frame);
    if(!w||!l.keys.length)continue;
    const p=basePose(l,frame,curve);
    if(l.includeOffset!==false)pose.offset=anim.mix(pose.offset,p.offset,w,l.mode);
    for(const [id,v] of Object.entries(p.rotations))
      pose.rotations[id]=anim.mix(pose.rotations[id]||[0,0,0],v,w,l.mode);
  }
  return performance.sample(r,frame,pose);
}
function basePose(r,frame,curve){
  const keys=r.keys||[],zero=[0,0,0];
  if(!keys.length)return {frame,offset:zero,rotations:{}};
  let i=0,hi=keys.length-1;
  while(i<hi){const mid=(i+hi)>>1;if(keys[mid].frame<frame)i=mid+1;else hi=mid;}
  const b=keys[i],a=keys[Math.max(0,i-1)];
  let t=a===b?1:(frame-a.frame)/(b.frame-a.frame);
  t=anim.weight(t,a.curve??curve);
  const mix=(x=zero,y=zero)=>x.map((n,j)=>n+(y[j]-n)*t);
  const rotations={};
  for(const id of new Set([...Object.keys(a.rotations),...Object.keys(b.rotations)]))
    rotations[id]=mix(a.rotations[id],b.rotations[id]);
  return {frame,offset:mix(a.offset,b.offset),rotations,...(frame===b.frame&&b.curve!=null?{curve:b.curve}:{})};
}
function keyed(r,pose){
  return {...r,keys:[...(r.keys||[]).filter(k=>k.frame!==pose.frame),pose].sort((a,b)=>a.frame-b.frame)};
}
function boneRole(name){
  const token=name.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig\d*/,'');
  return roles.find(r=>r.toLowerCase()===token||aliases[r]?.includes(token));
}
function create(T,doc,skin=0){
  const joints=doc.skins?.[skin]?.joints;
  // The publisher's neutral animation skeleton contains facial and corrective
  // joints. Keep the general limit for unrelated skins and bound this profile.
  const native=joints?.length===1185&&doc.nodes.some(n=>{
    const meta=n.extras?.ultrahuman;
    return meta?.version===1&&meta.bind==='A'&&meta.joints===1185;
  });
  assert(joints?.length&&(joints.length<=512||native),'Choose up to 512 joints per skin or a native Humanoit Animation rig.');
  const V=(...args)=>new T.Vector3(...args),Q=()=>new T.Quaternion(),rad=T.MathUtils.degToRad;
  const parent=new Map();
  doc.nodes.forEach((node,i)=>{for(const child of node.children||[])parent.set(child,i);});
  const root=new T.Object3D(),nodes=new Map(),rest=new Map();
  root.matrixAutoUpdate=false;
  function build(id,depth=0){
    assert(depth<128&&doc.nodes[id],'Check the joint hierarchy.');
    if(nodes.has(id))return nodes.get(id);
    const p=parent.has(id)?build(parent.get(id),depth+1):root;
    const n=doc.nodes[id],obj=new T.Object3D();
    if(n.matrix)new T.Matrix4().fromArray(n.matrix).decompose(obj.position,obj.quaternion,obj.scale);
    else{
      if(n.translation)obj.position.fromArray(n.translation);
      if(n.rotation)obj.quaternion.fromArray(n.rotation);
      if(n.scale)obj.scale.fromArray(n.scale);
    }
    p.add(obj);nodes.set(id,obj);
    rest.set(id,{q:obj.quaternion.clone(),p:obj.position.clone()});
    return obj;
  }
  const suggested={};
  const mpfb=joints.some(id=>doc.nodes[id].name==='spine05')&&joints.some(id=>doc.nodes[id].name==='spine01');
  const standard=mpfb?{root:'hips',spine05:'spine',spine01:'chest',neck01:'neck'}:null;
  const bones=joints.map(id=>{
    build(id);
    const name=doc.nodes[id].name||'Joint '+id;
    const role=boneRole(name)??(standard&&Object.hasOwn(standard,name)?standard[name]:undefined)??(native?({__proto__:null,spine_01:'spine',spine_05:'chest',neck_01:'neck'})[name]:undefined);
    if(role&&suggested[role]==null)suggested[role]=id;
    let p=parent.get(id);
    while(p!=null&&!joints.includes(p))p=parent.get(p);
    return {id,name,parent:p??null};
  });
  const pos=n=>n.getWorldPosition(V()),quat=n=>n.getWorldQuaternion(Q());
  const basis=new T.Matrix4().makeRotationX(Math.PI/2);
  const expressions=[...new Set(doc.nodes.flatMap(n=>doc.meshes?.[n.mesh]?.extras?.targetNames||[]))];
  const helpers=new Map(bones.map(b=>[b.name,b.id]));
  function solve(r,frame,curve,world=new T.Matrix4(),aims=[],secondary=null){
    const map=r.map||{},pose=poseAt(r,frame,curve),warnings=[];
    const joint=id=>{
      assert(joints.includes(+id),'The selected skin does not contain a mapped bone.');
      return nodes.get(+id);
    };
    Object.values(map).forEach(joint);
    Object.keys(pose.rotations).forEach(joint);
    root.matrix.multiplyMatrices(world,basis);
    for(const id of joints){
      const obj=nodes.get(id),base=rest.get(id);
      obj.position.copy(base.p).multiplyScalar(r.lengths?.[id]??1);
      const angles=pose.rotations[id]||[0,0,0];
      obj.quaternion.copy(base.q).multiply(Q().setFromEuler(new T.Euler(...angles.map(rad))));
    }
    function constrain(id){
      const range=r.limits?.[id];
      if(!range)return;
      const obj=joint(id),q=rest.get(id).q;
      const e=new T.Euler().setFromQuaternion(q.clone().invert().multiply(obj.quaternion));
      const angles=e.toArray().slice(0,3).map((x,i)=>T.MathUtils.clamp(x,rad(range[0][i]),rad(range[1][i])));
      obj.quaternion.copy(q).multiply(Q().setFromEuler(new T.Euler(...angles)));
    }
    Object.keys(r.limits||{}).map(Number).forEach(constrain);
    root.updateMatrixWorld(true);
    if(pose.offset.some(Boolean)){
      const hips=joint(map.hips);
      hips.position.copy(hips.parent.worldToLocal(pos(hips).add(V(...pose.offset))));
    }
    function orient(obj,q){
      obj.quaternion.copy(quat(obj.parent).invert().multiply(q));
    }
    function aim(id,child,target){
      const obj=joint(id),origin=pos(obj);
      const delta=Q().setFromUnitVectors(pos(child).sub(origin).normalize(),target.clone().sub(origin).normalize());
      orient(obj,delta.multiply(quat(obj)));constrain(id);
    }
    // Capture supplies a second axis when the bilateral landmarks are reliable.
    // Derive both frames in world space so imported joint pre-rotations cancel.
    function basisFor(side,vertical){
      const x=side.clone().normalize(),y=vertical.clone().normalize().cross(x);
      if(side.length()<.001||y.lengthSq()<.04)return null;
      y.normalize();
      return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(x,y,x.clone().cross(y)));
    }
    for(const [role,next,vector,pair] of aims){
      const id=map[role];
      if(pair){
        const [left,right,axis]=pair,obj=joint(id);
        const from=basisFor(pos(joint(map[left])).sub(pos(joint(map[right]))),pos(joint(map[next])).sub(pos(obj)));
        const to=basisFor(axis,V(...vector));
        if(from&&to){
          orient(obj,to.multiply(from.invert()).multiply(quat(obj)));
          constrain(id);
          continue;
        }
      }
      aim(id,joint(map[next]),pos(joint(id)).add(V(...vector)));
    }
    const supports=[];
    for(const c of performance.contacts(r,frame)){
      const ids=limbs[c.end].map(role=>map[role]);
      const [a,b,d]=ids.map(joint);
      const ancestor=(p,n)=>{while(n){if(n===p)return true;n=n.parent;}return false;};
      assert(ancestor(a,b)&&ancestor(b,d),'Map each limb in parent-to-child order.');
      const origin=pos(a),target=V(...c.target),axis=target.clone().sub(origin);
      const l=pos(b).distanceTo(origin),m=pos(d).distanceTo(pos(b));
      assert(Math.min(l,m)>1e-5,'Check the mapped limb lengths.');
      const dist=T.MathUtils.clamp(axis.length(),Math.abs(l-m)+1e-6,l+m-1e-6);
      if(!axis.lengthSq())axis.set(0,0,-1);
      axis.normalize();
      const pole=V(...c.pole).projectOnPlane(axis);
      if(pole.lengthSq()<1e-8)pole.set(...(Math.abs(axis.x)<.8?[1,0,0]:[0,1,0])).projectOnPlane(axis);
      const along=(l*l-m*m+dist*dist)/(2*dist);
      const bend=origin.clone().addScaledVector(axis,along).addScaledVector(pole.normalize(),Math.sqrt(Math.max(0,l*l-along*along)));
      aim(ids[0],b,bend);aim(ids[1],d,origin.clone().addScaledVector(axis,dist));
      if(c.orientation){orient(d,Q().fromArray(c.orientation));constrain(ids[2]);}
      const error=pos(d).distanceTo(target);
      if(error>.001)warnings.push(c.end+' misses target by '+error.toFixed(3)+' m');
      if(c.end.endsWith('Foot'))supports.push(pos(d).setZ(0));
    }
    // Solve accessory chains in the final parent space, after contact IK.
    if(secondary)secondary(id=>pos(joint(id)),(id,child,target)=>aim(id,joint(child),target));
    let balance=null;
    if(supports.length&&map.hips!=null){
      const center=pos(joint(map.hips)).setZ(0);
      const nearest=supports.length===1?supports[0]:new T.Line3(...supports).closestPointToPoint(center,true,V());
      balance=nearest.sub(center).toArray();
    }
    const weights={...r.appearance,...pose.weights};
    // Follow the solved pose (including contact IK), leaving authored channels alone.
    for(const side of ['left','right']){
      for(const [part,label] of [['Arm','Shoulder'],['Forearm','Elbow'],['Shin','Knee']]){
        const name=side+label+'Volume',id=map[side+part];
        if(id==null||!expressions.includes(name))continue;
        const angle=rest.get(id).q.angleTo(joint(id).quaternion);
        weights[name]??=Math.min(1,angle/1.65)**2;
      }
      for(const [segment,end] of [['Arm','Forearm'],['Forearm','Hand']]){
        const id=helpers.get(side+segment+'Twist'),source=map[side+end];
        if(id==null||source==null||pose.rotations[id]||!expressions.includes(side+'ElbowVolume'))continue;
        const delta=rest.get(source).q.clone().invert().multiply(joint(source).quaternion);
        const twist=2*Math.atan2(delta.y*Math.sign(delta.w||1),Math.abs(delta.w));
        joint(id).quaternion.copy(rest.get(id).q).multiply(Q().setFromAxisAngle(V(0,1,0),twist*.65));
        constrain(id);
      }
    }
    const transforms={},solvedPose={offset:pose.offset,rotations:{}};
    for(const id of joints){
      const obj=joint(id);
      const delta=rest.get(id).q.clone().invert().multiply(obj.quaternion);
      if(Math.abs(delta.w)<1-1e-10)solvedPose.rotations[id]=new T.Euler().setFromQuaternion(delta).toArray().slice(0,3).map(T.MathUtils.radToDeg);
      transforms[id]={rotation:obj.quaternion.toArray(),translation:obj.position.toArray(),position:pos(obj).toArray(),orientation:quat(obj).toArray()};
    }
    return {weights,transforms,balance,warnings,solvedPose};
  }
  function checkRig(r){
    validate(r);
    const valid=id=>assert(joints.includes(+id),'Select joint IDs from this character skin.');
    Object.keys(r.lengths||{}).forEach(valid);
    for(const name of Object.keys(r.appearance||{}))assert(expressions.includes(name),'Missing character morph: '+name);
    Object.values(r.map||{}).forEach(valid);
    Object.keys(r.limits||{}).forEach(valid);
    for(const d of r.directions||[]){
      for(const k of d.keys){
        for(const name of Object.keys(k.weights||{}))assert(expressions.includes(name),'Unknown expression target: '+name);
        Object.keys(k.rotations||{}).forEach(valid);
        if(k.offset)assert(r.map?.hips!=null,'Map hips for a pelvis offset.');
      }
    }
    for(const p of [...(r.keys||[]),...(r.poses||[]),...(r.layers||[]).flatMap(l=>l.keys)]){
      Object.keys(p.rotations).forEach(valid);
      if(p.offset.some(Boolean))assert(r.map?.hips!=null,'Map hips before adding a pelvis offset.');
    }
    for(const c of [...(r.contacts||[]),...(r.directions||[]).flatMap(d=>d.contacts)]){
      const ids=limbs[c.end].map(role=>r.map[role]);
      for(let i=1;i<3;i++){
        let p=parent.get(ids[i]);
        while(p!=null&&p!==ids[i-1])p=parent.get(p);
        assert(p===ids[i-1],'Map each limb in parent-to-child order.');
      }
    }
  }
  return {expressions,bones,suggested,solve,checkRig};
}
module.exports={boneRole,create,validate,basePose,poseAt,keyed,roles,limbs};
