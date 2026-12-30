const T=require('three');
const {randomUUID}=require('crypto');
const {check,frame,compile}=require('../shared/performance.cjs');
const {world}=require('./characterService');
const {studio}=require('./studioService');
const performance=require('./performanceService');
const {actor}=require('./faceDirection');
const {poseAt}=require('../shared/character.cjs');
const V=(...p)=>new T.Vector3(...p),up=V(0,0,1),tau=2*Math.PI;
const clamp=x=>Math.max(0,Math.min(1,x)),ease=x=>clamp(x)**2*(3-2*clamp(x));
const triple=p=>Array.isArray(p)&&p.length===3&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<10000);
const round=x=>+x.toFixed(5);
const sides=['left','right'];
const joints={leftFoot:['leftThigh','leftShin','leftFoot'],rightFoot:['rightThigh','rightShin','rightFoot'],
  leftHand:['leftArm','leftForearm','leftHand'],rightHand:['rightArm','rightForearm','rightHand']};
const modes=['walk','run','turn','sit','stand','reach','carry','idle','gesture','capture','stereo','refine'];
function pathSampler(points){
  check(Array.isArray(points)&&points.length>=2&&points.length<=100&&points.every(triple),'Use 2 to 100 path points in world meters relative to the start.');
  const p=points.map(v=>V(...v)),lengths=[0];
  for(let i=1;i<p.length;i++)lengths.push(lengths.at(-1)+p[i].distanceTo(p[i-1]));
  const length=lengths.at(-1);
  return {length,at(t){
    const dist=length*clamp(t);
    let i=1;while(i<p.length-1&&lengths[i]<dist)i++;
    return p[i-1].clone().lerp(p[i],(dist-lengths[i-1])/(lengths[i]-lengths[i-1]||1));
  }};
}
function correction(keys,edits,map){
  if(edits==null)return;
  check(Array.isArray(edits)&&edits.length<=600,'Supply up to 600 correction keys.');
  for(const e of edits){
    const k=keys[e?.frame-keys[0].frame];
    check(k&&k.frame===e.frame&&Number.isInteger(e.radius??0)&&(e.radius??0)>=0&&(e.radius??0)<=600,'Keep corrections inside the draft with a radius of 0 to 600 frames.');
    for(const key of keys){
      const gain=ease(1-Math.abs(key.frame-e.frame)/((e.radius??0)+1));
      // Explicit zero keys prevent the sampler holding a correction outside its radius.
      if(e.offset){check(triple(e.offset),'Use XYZ pelvis corrections.');key.offset=key.offset.map((v,i)=>v+e.offset[i]*gain);}
      for(const [name,delta] of Object.entries(e.rotations||{})){
        const id=Object.hasOwn(map,name)?map[name]:name;
        check(/^\d+$/.test(String(id))&&triple(delta),'Supply mapped roles or joint IDs with XYZ angle corrections.');
        key.rotations[id]=(key.rotations[id]||[0,0,0]).map((v,i)=>v+delta[i]*gain);
      }
    }
  }
}
function transitions(keys,source,curve,b){
  const {blendIn=0,blendOut=0}=b;
  check([blendIn,blendOut].every(v=>Number.isInteger(v)&&v>=0)&&blendIn+blendOut<keys.length,'Keep blend frames inside the selected range.');
  for(const [i,k] of keys.entries()){
    const w=ease(Math.min(blendIn?i/blendIn:1,blendOut?(keys.length-1-i)/blendOut:1));
    if(w===1)continue;
    const base=poseAt(source,k.frame,curve);
    k.offset=k.offset.map((v,j)=>round(base.offset[j]+(v-base.offset[j])*w));
    for(const [id,angles] of Object.entries(k.rotations)){
      const quat=a=>new T.Quaternion().setFromEuler(new T.Euler(...a.map(T.MathUtils.degToRad)));
      const q=quat(base.rotations[id]||[0,0,0]).slerp(quat(angles),w);
      k.rotations[id]=new T.Euler().setFromQuaternion(q).toArray().slice(0,3).map(x=>round(T.MathUtils.radToDeg(x)));
    }
    for(const [id,v] of Object.entries(k.weights||{})){
      const a=base.weights?.[id]??source.appearance?.[id]??0;
      k.weights[id]=round(a+(v-a)*w);
    }
  }
}
function repairSpikes(keys,threshold,stats){
  check(Number.isFinite(threshold)&&threshold>=0&&threshold<=180,'Use a spike threshold from zero to 180 degrees.');
  stats.repaired=0;
  if(!threshold)return;
  const quaternion=a=>new T.Quaternion().setFromEuler(new T.Euler(...a.map(T.MathUtils.degToRad)));
  for(let i=1;i<keys.length-1;i++){
    for(const [id,value] of Object.entries(keys[i].rotations)){
      const a=keys[i-1].rotations[id],b=keys[i+1].rotations[id];
      if(!a||!b)continue;
      const before=quaternion(a),after=quaternion(b),current=quaternion(value);
      if(T.MathUtils.radToDeg(before.angleTo(after))>threshold/2)continue;
      const mid=before.slerp(after,.5);
      if(T.MathUtils.radToDeg(mid.angleTo(current))<=threshold)continue;
      keys[i].rotations[id]=new T.Euler().setFromQuaternion(mid).toArray().slice(0,3).map(T.MathUtils.radToDeg);
      stats.repaired++;
    }
  }
}
function aimRows(row,map){
  const pairs=[['hips','spine',33,34]];
  const upper=map.chest!=null?'chest':'spine';
  const next=['neck','head'].find(k=>map[k]!=null);
  if(next&&map.leftArm!=null&&map.rightArm!=null)pairs.push([upper,next,33,34]);
  for(const [i,s] of sides.entries())pairs.push([s+'Arm',s+'Forearm',11+i,13+i],[s+'Forearm',s+'Hand',13+i,15+i],
    [s+'Thigh',s+'Shin',23+i,25+i],[s+'Shin',s+'Foot',25+i,27+i]);
  return pairs.filter(([, ,a,b])=>row[a]&&row[b]&&row[a].distanceTo(row[b])>.01)
    .map(([a,b,i,j])=>{
      const result=[a,b,row[j].clone().sub(row[i]).toArray()];
      if(i===33){
        const hips=a==='hips',side=hips?'Thigh':'Arm',k=hips?23:11;
        const left='left'+side,right='right'+side,axis=row[k].clone().sub(row[k+1]);
        if(map[left]!=null&&map[right]!=null&&axis.length()>.025)result.push([left,right,axis]);
      }
      return result;
    });
}
function yawLocal(pose,id,angle){
  const q=new T.Quaternion(...pose.transforms[id].orientation);
  const local=new T.Quaternion().setFromEuler(new T.Euler(...(pose.solvedPose.rotations[id]||[0,0,0]).map(T.MathUtils.degToRad)));
  const delta=q.clone().invert().multiply(new T.Quaternion().setFromAxisAngle(up,angle)).multiply(q);
  return new T.Euler().setFromQuaternion(local.multiply(delta)).toArray().slice(0,3).map(T.MathUtils.radToDeg);
}
async function extras(args,b){
  const base={projectId:args.projectId,revision:args.revision,objectId:args.objectId,frame:args.frame,end:args.end};
  const plans=[];
  if(b.hands){
    check(Array.isArray(b.hands)&&b.hands.length<=2&&new Set(b.hands.map(h=>h?.side)).size===b.hands.length,'Choose each hand once.');
    for(const h of b.hands){
      check(h&&sides.includes(h.side),'Choose left or right hand.');
      const result=await require('./handAnimation').action({...h,...base,action:h.capture?'capture':'gesture',gripId:undefined});
      plans.push(result.plan);
    }
  }
  if(b.face){
    const result=await require('./facialAnimation').action({...b.face,...base,action:b.face.capture?'combine':'perform'});
    plans.push(result.plan);
  }
  return plans;
}
async function draft(scene,args,observed){
  const {frame:start,end,body:b={}}=args;
  check(scene.revision===args.revision,'Reload before drafting body motion.');
  check(b&&frame(start)&&frame(end)&&start<=end&&end-start<600&&modes.includes(b.motion),'Choose a body action and 1 to 600 frames.');
  const {motion,side='right',style='normal',distance=1,yaw=motion==='turn'?90:0,breathing=.35,balance=.5}=b;
  const speed={slow:.72,normal:1,energetic:1.35,heavy:.86};
  check(Object.hasOwn(speed,style),'Choose style slow, normal, energetic or heavy.');
  check(sides.includes(side),'Choose side left or right.');
  for(const [field,value,min,max] of [['distance',distance,-100,100],['yaw',yaw,-720,720],['breathing',breathing,0,1],['balance',balance,0,1],['expressiveness',b.expressiveness??.7,0,1]])
    check(Number.isFinite(value)&&value>=min&&value<=max,field+' must be a number from '+min+' to '+max+'.');
  const {o,solver,rig}=await actor(scene,args.objectId);
  const map=rig.map||{},hips=map.hips;
  check(hips!=null,'Map the hips before directing body movement.');
  const n=end-start+1,stats={missing:[],partial:[],filled:0,rejected:0,plants:0,misses:0,maxError:0,peakDegrees:0,issues:[]};
  const moving=['walk','run','turn'].includes(motion),seat=['sit','stand'].includes(motion),reach=['reach','carry'].includes(motion);
  const captured=['capture','stereo'].includes(motion),refine=motion==='refine';
  const natural=b.natural??true,assist=b.assist??(moving||motion==='gesture'||motion==='reach'),life=b.expressiveness??.7;
  check(typeof natural==='boolean'&&typeof assist==='boolean'&&typeof (b.coordinated??false)==='boolean'&&Number.isFinite(life)&&life>=0&&life<=1,
    'Use switches for natural motion, corrections and coordination, and expressiveness from zero to one.');
  const changes=stats.adjustments={limits:0,clearance:0,posture:0,balance:0};
  const target=b.targetId&&scene.objects.find(t=>t.id===b.targetId&&t!==o);
  check(!b.targetId||target,'Choose another object as target.');
  if(motion==='reach'){
    stats.contactFrame=b.contactFrame??Math.ceil(start+.85*(end-start));
    check(frame(stats.contactFrame)&&stats.contactFrame>=start&&stats.contactFrame<=end,'Choose a reach contact frame inside the draft.');
  }
  if(reach)check((target||triple(b.target))&&joints[side+'Hand'].every(r=>map[r]!=null),'Map the arm and choose a target object or world XYZ point.');
  if(motion==='carry')check(target&&target.parent==null,'Carry a top-level scene object.');
  if(moving||seat)check(sides.every(s=>joints[s+'Foot'].every(r=>map[r]!=null)),'Map both legs and feet.');
  let source=rig;
  if(refine){
    check(args.plan&&args.plan.start===start&&args.plan.end===end,'Load a plan with matching In and Out frames.');
    source=performance.plan(rig,{plan:args.plan}).rig;solver.checkRig(source);
  }
  // Carry the previous body channels across a cut without extending the stored edit.
  check(['continue','absolute'].includes(b.origin??'continue'),'Choose origin continue or absolute.');
  const adjacent=!captured&&!refine&&(rig.directions||[]).findLast(d=>d.enabled&&(d.end===start||d.end===start-1)&&d.keys.some(k=>k.offset));
  if(adjacent&&b.origin==='absolute')source={...rig,directions:rig.directions.filter(d=>d!==adjacent)};
  const prior=b.origin!=='absolute'&&adjacent;
  if(prior){
    const previous=solver.solve(compile(rig),prior.end,o.curve,world(scene,o,prior.end));
    const anchor=previous.solvedPose;
    const rotations=Object.fromEntries([...new Set(prior.keys.flatMap(k=>Object.keys(k.rotations||{})))].map(id=>[id,anchor.rotations[id]||[0,0,0]]));
    const hold={enabled:true,start,end,keys:[{frame:start,rotations,offset:anchor.offset}],contacts:[]};
    source={...rig,directions:[hold,...rig.directions.filter(d=>d!==prior)]};
    // Offsets are world metres, while the parent/object may have moved
    // between samples. Compensate once at the seam, leaving later tracks intact.
    const atStart=solver.solve(compile(source),start,o.curve,world(scene,o,start));
    hold.keys[0].offset=anchor.offset.map((x,i)=>x+previous.transforms[hips].position[i]-atStart.transforms[hips].position[i]);
    stats.continuedFrom=prior.id;
  }
  source=compile(source);
  const first=solver.solve(source,start,o.curve,world(scene,o,start));
  const pos=(pose,id)=>V(...pose.transforms[id].position);
  const origin=pos(first,hips),feet=sides.map(s=>map[s+'Foot']);
  const ground=feet.every(id=>id!=null)?Math.min(...feet.map(id=>pos(first,id).z)):origin.z-1;
  const height=Math.max(.05,origin.z-ground);
  const seatHeight=b.seatHeight??height*.52;
  check(Number.isFinite(seatHeight)&&seatHeight>0&&seatHeight<=Math.max(2,height),'Use a positive seated hip height above the ankle plane.');
  const dir=V(0,-1,0).transformDirection(world(scene,o,start));
  if(prior){
    const rest=solver.solve({map},start,o.curve,world(scene,o,start));
    dir.applyQuaternion(new T.Quaternion(...rest.transforms[hips].orientation).invert()).applyQuaternion(new T.Quaternion(...first.transforms[hips].orientation));
  }
  dir.z=0;dir.normalize();
  check(!b.path||moving||motion==='carry','Use path for walk, run, turn or carry. Stationary motions continue at the preceding root.');
  const path=pathSampler(b.path||[[0,0,0],dir.clone().multiplyScalar(motion==='turn'?0:distance).toArray()]);
  const legLengths=feet.map((_,i)=>joints[sides[i]+'Foot'].map(r=>map[r]).map(id=>id==null?null:pos(first,id)))
    .filter(chain=>chain.every(Boolean)).map(([a,k,d])=>a.distanceTo(k)+k.distanceTo(d));
  const leg=legLengths.length?Math.max(.05,Math.min(...legLengths)):height;
  const span=natural?leg:height;
  const steps=b.steps??Math.max(2,Math.ceil(path.length/(span*(motion==='run'?.57:.34))),Math.ceil(Math.abs(yaw)/35));
  check(!moving||Number.isInteger(steps)&&steps>=1&&steps<=Math.min(120,n-1),'Allow at least one frame per step and use up to 120 steps.');
  if(moving)stats.gait={steps,legLength:round(leg),stride:round(path.length/steps),stepsPerMinute:round(steps*60*scene.fps/(n-1))};
  // Integral of a linear speed ramp over the opening and closing steps.
  const progress=t=>{
    if(motion!=='walk'||steps<2)return t;
    const x=t*steps;
    return (x<1?x*x/2:x>steps-1?steps-1-(steps-x)**2/2:x-.5)/(steps-1);
  };
  const heading=t=>{
    let angle=yaw*t*Math.PI/180;
    if(b.path&&path.length&&b.follow!==false){
      const tangent=path.at(t+.04).sub(path.at(t-.04));
      angle+=Math.atan2(dir.x*tangent.y-dir.y*tangent.x,dir.dot(tangent));
    }
    return angle;
  };
  const rows=observed?.samples??(captured?await require('./bodyCapture').capture(scene,start,end,b,stats):null);
  const extended=observed&&b.trackHands!==false?{...map,...require('./samSolve').handMap(solver.bones,b.fingers)}:map;
  if(observed){
    Object.assign(stats,{sam:observed.stats,missing:observed.stats.missing,partial:observed.stats.partial});
    stats.mappedFingerJoints=Object.keys(extended).length-Object.keys(map).length;
  }
  const mood=b.face?.emotion??(motion==='gesture'?'warm':reach?'focused':'neutral');
  const directed=b.coordinated?{...b,face:{emotion:mood,...(target?{targetId:target.id}:{}),...b.face}}:b;
  const layers=await extras(args,directed),keys=[],locks=[],propKeys=[];
  const sampledLayers=layers.map(p=>compile({directions:[{...p,enabled:true}]}));
  const weight=style==='heavy'?1.35:style==='slow'?.65:1;
  const state={},tracked=new Set();
  const footAt=(i,t)=>pos(first,feet[i]).sub(origin).applyAxisAngle(up,heading(t)).add(origin).add(path.at(t));

  for(let i=0;i<n;i++){
    observed?.signal?.throwIfAborted();
    const f=start+i,t=i/Math.max(1,n-1),time=i/scene.fps,m=world(scene,o,f);
    const base=poseAt(source,f,o.curve),rotations={...base.rotations},offset=V(...base.offset);
    const key={frame:f,rotations,...(base.weights?{weights:{...base.weights}}:{})};
    const armAims=[];
    const contacts=[],phase=t*steps,u=i===n-1?1:phase%1,step=Math.min(steps-1,Math.floor(phase));
    const theta=moving?heading(progress(t)):0,forward=dir.clone().applyAxisAngle(up,theta),left=up.clone().cross(forward);
    function add(role,xyz){
      const id=map[role];if(id==null)return;
      rotations[id]=(rotations[id]||[0,0,0]).map((x,j)=>x+xyz[j]);
    }
    const before=moving||seat?solver.solve(source,f,o.curve,m):null;
    if(rows){
      const row=rows[i];
      if(row.root){
        const aims=aimRows(row,map).filter(([a,c])=>map[a]!=null&&map[c]!=null);
        if(observed&&b.trackHands!==false)aims.push(...require('./samSolve').handAims(row.points,extended));
        const solved=solver.solve(extended===map?source:{...source,map:extended},f,o.curve,m,aims);
        for(const [a] of aims)tracked.add(extended[a]);
        for(const id of tracked)if(aims.some(([a])=>extended[a]===id))state[id]=solved.solvedPose.rotations[id]||[0,0,0];
        state.root=row.root;
      }
      for(const id of tracked)rotations[id]=state[id];
      if(b.root!==false&&state.root)offset.add(state.root);
    }
    if(!refine&&breathing)add('spine',[Math.sin(time*tau*.25*speed[style])*breathing*3,0,0]);
    const envelope=Math.min(1,ease(t*6),ease((1-t)*6));
    const breath=Math.sin(time*tau*.25*speed[style]-.45)*breathing;
    if(b.coordinated){
      const emphasis=({warm:4,concerned:-4,surprised:7,focused:-3})[mood]||0;
      add('chest',[life*(breath*2-emphasis*envelope),0,0]);
      for(const s of sides)add(s+'Arm',[0,0,(s==='left'?1:-1)*life*(breath+emphasis*envelope*.5)]);
    }
    if(moving||seat){
      const shift=motion==='stand'?1-ease(t):ease(t);
      const travel=moving?path.at(progress(t)):forward.clone().multiplyScalar(-.32*height*shift);
      offset.add(origin.clone().sub(pos(before,hips))).add(travel);
      if(moving){
        rotations[hips]=yawLocal(before,hips,theta);
        const swing=Math.sin(Math.PI*phase),lift=Math.sin(Math.PI*u);
        offset.addScaledVector(left,-swing*height*.065*balance);
        offset.z+=height*((motion==='run'?.105:.036)*lift*lift/weight-.035)*Math.min(1,phase,steps-phase);
        add('spine',[motion==='run'?10:3,0,5*swing]);
        // Stance hip rises through mid-step as the other knee passes it.
        // Opposing shoulder and pelvic rotation peak at heel strike.
        const stride=clamp(path.length/steps/leg/.4),drive=natural?life*envelope:0;
        const twist=Math.cos(Math.PI*phase)*drive*stride;
        if(drive){
          add('hips',[0,-3.5*swing*drive,6*twist]);
          add('spine',[0,2.5*swing*drive,-8*twist]);
          add('chest',[0,1.5*swing*drive,-5*twist]);
          add('neck',[0,-swing*drive,4*twist]);
          offset.addScaledVector(left,-swing*span*.04*balance*drive);
          offset.z-=span*.018*drive*(1-lift)**2;
        }
        for(const [j,s] of sides.entries()){
          if(!joints[s+'Hand'].every(role=>map[role]!=null))continue;
          const wave=natural?Math.cos(Math.PI*phase-.23)*envelope*(.25+.75*stride)*(.4+.8*life):swing;
          const amplitude=(j?-1:1)*wave*(motion==='run'?.83:.43)*speed[style];
          const outward=left.clone().multiplyScalar(j?-.16:.16);
          const upper=forward.clone().multiplyScalar(amplitude).add(outward).addScaledVector(up,-1);
          const lower=forward.clone().multiplyScalar(amplitude+(motion==='run'?1.3:.34)).add(outward).addScaledVector(up,motion==='run'?-.36:-.92);
          armAims.push([s+'Arm',s+'Forearm',upper.toArray()],[s+'Forearm',s+'Hand',lower.toArray()]);
        }
      }else{
        offset.z-=(height-seatHeight)*shift;
        add('spine',[22*Math.sin(t*Math.PI)+5*shift,0,0]);
      }
      for(let j=0;j<2;j++){
        const swing=step%2===j;
        const anchor=k=>k<=0?0:k>=steps-1?1:progress((k+.5)/steps);
        const a=anchor(step-(swing?1:0)),beyond=anchor(step+(swing?1:0));
        const startFoot=footAt(j,a),finish=footAt(j,beyond);
        const flight=natural&&motion==='walk'?clamp((u-.085)/.83):u;
        const w=swing?ease(flight):0;
        const point=moving?startFoot.lerp(finish,w):pos(first,feet[j]);
        if(moving&&swing)point.z+=span*(motion==='run'?.19:.095)*Math.sin(Math.PI*flight)*(natural?1+.2*Math.cos(Math.PI*flight):1);
        if(motion==='run'&&!swing)point.z+=height*.12*Math.sin(Math.PI*u)**4;
        const q=new T.Quaternion().setFromAxisAngle(up,moving?heading(a+(beyond-a)*w):0);
        if(natural&&moving&&swing){
          const roll=Math.sin(Math.PI*flight)*Math.cos(Math.PI*flight)*.48*life;
          q.premultiply(new T.Quaternion().setFromAxisAngle(left,roll));
        }
        contacts.push({end:sides[j]+'Foot',target:point.toArray(),pole:forward.toArray(),orientation:q.multiply(new T.Quaternion(...first.transforms[feet[j]].orientation)).toArray()});
      }
    }
    if(armAims.length){
      const aimed=solver.solve({map,limits:rig.limits,lengths:rig.lengths,keys:[{frame:f,rotations,offset:offset.toArray()}]},f,o.curve,m,armAims);
      for(const [role] of armAims){
        const id=map[role],from=rotations[id]||[0,0,0],to=aimed.solvedPose.rotations[id]||[0,0,0];
        if(!natural){rotations[id]=to;continue;}
        const orientation=a=>new T.Quaternion().setFromEuler(new T.Euler(...a.map(T.MathUtils.degToRad)));
        const blend=orientation(from).slerp(orientation(to),envelope);
        rotations[id]=new T.Euler().setFromQuaternion(blend).toArray().slice(0,3).map(T.MathUtils.radToDeg);
      }
    }
    if(motion==='gesture'||b.gestures){
      const beat=Math.sin(Math.PI*t)**2,sign=side==='left'?1:-1;
      add(side+'Arm',[-22*beat,sign*8*beat,0]);
      add(side+'Forearm',[-(54+16*Math.sin(time*speed[style]*tau*1.5))*beat,0,0]);
      add('spine',[0,0,sign*6*beat]);
      if(natural){
        const pulse=(at,width)=>Math.exp(-(((t-at)/width)**2))*envelope*life;
        const wind=pulse(.16,.105),settle=pulse(.81,.12);
        add(side+'Arm',[14*wind-6*settle,0,sign*4*settle]);
        add(side+'Hand',[10*wind-14*settle,0,sign*8*beat*life]);
        add('chest',[3*wind-2*settle,0,sign*(6*beat*life-9*wind)]);
        offset.addScaledVector(left,sign*height*balance*.08*(beat*life-wind));
      }
    }
    if(motion==='idle')offset.addScaledVector(left,.022*height*Math.sin(time*speed[style]*2));
    if(reach){
      const name=side+'Hand',point=target?V().setFromMatrixPosition(world(scene,target,f)):V(...b.target);
      if(motion==='carry'){
        point.add(path.at(ease((t-.3)/.7)));
        propKeys.push([f,point.toArray()]);
      }
      const amount=motion==='carry'?ease(t/.3):f>=stats.contactFrame?1:ease((f-start)/(stats.contactFrame-start));
      const wrist=pos(first,map[name]).lerp(point,amount);
      contacts.push({end:name,authoredReach:motion==='reach',target:wrist.toArray(),pole:forward.clone().negate().addScaledVector(up,-1).toArray()});
    }
    for(const layer of sampledLayers){
      const part=poseAt(layer,f,'linear');
      Object.assign(rotations,part.rotations);
      if(part.weights)Object.assign(key.weights??={},part.weights);
    }
    if(b.coordinated){
      const beat=layers.find(p=>p.cues)?.cues?.filter(c=>c.frame<=f&&f-c.frame<scene.fps*.35).at(-1);
      const nod=beat?Math.sin(Math.PI*(f-beat.frame)/(scene.fps*.35))*(beat.level??1):Math.sin(t*tau)*envelope*.4;
      add('head',[life*(nod*5-breath),0,0]);
      add('spine',[life*nod*1.8,0,0]);
    }
    key.offset=offset.toArray();keys.push(key);locks.push(contacts);
  }

  repairSpikes(keys,b.spikeDegrees??(captured?45:0),stats);
  correction(keys,b.corrections,map);
  const planted={},warnings=new Set();
  if(b.pins){
    check(Array.isArray(b.pins)&&b.pins.length<=100,'Supply up to 100 correction targets.');
    for(const pin of b.pins){
      check(pin&&Object.hasOwn(joints,pin.end)&&joints[pin.end].every(r=>map[r]!=null)&&frame(pin.start)&&frame(pin.until)&&
        pin.start>=start&&pin.until<=end&&pin.start<=pin.until&&triple(pin.target)&&triple(pin.pole)&&Math.hypot(...pin.pole)>0,
        'Choose a mapped hand or foot, an inclusive range, a world target and a nonzero pole.');
      for(let f=pin.start;f<=pin.until;f++){
        const list=locks[f-start],idx=list.findIndex(c=>c.end===pin.end);
        if(idx>=0)list.splice(idx,1);
        list.push({end:pin.end,target:pin.target,pole:pin.pole});
      }
    }
  }
  for(const [i,key] of keys.entries()){
    observed?.signal?.throwIfAborted();
    if(i%24===0)await new Promise(resolve=>setImmediate(resolve));
    const f=key.frame,m=world(scene,o,f),contacts=locks[i];
    const isolated={skin:rig.skin,map,lengths:rig.lengths,limits:rig.limits,keys:[key],contacts:[]};
    const solve=()=>solver.solve(isolated,f,'linear',m);
    if(assist){
      // Limit angular excursion in rest space, without assuming the hinge axis of imported rigs.
      for(const [role,id] of Object.entries(map)){
        const cap=/Forearm$/.test(role)?155:/Shin$/.test(role)?158:/Hand$/.test(role)?90:
          ({spine:42,chest:42,neck:55,head:80})[role];
        const angles=key.rotations[id];
        if(!angles||!cap||rig.limits?.[id])continue;
        const q=new T.Quaternion().setFromEuler(new T.Euler(...angles.map(T.MathUtils.degToRad)));
        const angle=T.MathUtils.radToDeg(q.angleTo(new T.Quaternion()));
        if(angle>cap){
          key.rotations[id]=new T.Euler().setFromQuaternion(new T.Quaternion().slerp(q,cap/angle)).toArray().slice(0,3).map(T.MathUtils.radToDeg);
          changes.limits++;
        }
      }
    }
    let initial=solve();
    if(assist&&motion==='reach'&&map.spine!=null&&feet.every(id=>id!=null)){
      const hand=contacts.find(c=>c.end===side+'Hand');
      if(hand){
        const goal=V(...hand.target),[a,elbow,w]=joints[hand.end].map(r=>pos(initial,map[r]));
        const length=a.distanceTo(elbow)+elbow.distanceTo(w),delta=goal.clone().sub(a);
        const extra=delta.length()-length;
        const direction=delta.clone().setZ(0).normalize();
        if(extra>0&&direction.lengthSq()>.9&&goal.z>=ground){
          const base=pos(initial,hips),axis=up.clone().cross(direction);
          const angle=Math.min(.82,extra/Math.max(height*.35,a.z-base.z)*1.28);
          const saved={...key.rotations},oldOffset=key.offset;
          for(const [id,fraction] of [[hips,.42],[map.spine,.58]]){
            const worldQ=new T.Quaternion().fromArray(initial.transforms[id].orientation);
            const localAxis=axis.clone().applyQuaternion(worldQ.invert());
            const q=new T.Quaternion().setFromEuler(new T.Euler(...(saved[id]||[0,0,0]).map(T.MathUtils.degToRad)));
            q.multiply(new T.Quaternion().setFromAxisAngle(localAxis,angle*fraction));
            key.rotations[id]=new T.Euler().setFromQuaternion(q).toArray().slice(0,3).map(T.MathUtils.radToDeg);
          }
          key.offset=V(...oldOffset).addScaledVector(direction,-angle*height*.07*balance).toArray();
          const candidate=solve();
          if(pos(candidate,map[side+'Arm']).distanceTo(goal)<delta.length()){
            initial=candidate;changes.posture++;
            stats.hingeDegrees=Math.max(stats.hingeDegrees||0,round(angle*180/Math.PI));
            for(const [j,id] of feet.entries()){
              const name=sides[j]+'Foot';
              if(joints[name].every(r=>map[r]!=null)&&!contacts.some(c=>c.end===name))
                contacts.push({end:name,target:first.transforms[id].position,pole:forwardFor(m),orientation:first.transforms[id].orientation});
            }
          }else{key.rotations=saved;key.offset=oldOffset;}
        }
      }
    }
    if(assist&&natural&&motion==='walk'&&balance){
      // Estimate lateral load from the animated body. Keep forward movement free
      // and fade out at double support so the pelvis doesn't snap between feet.
      const phase=i*steps/(n-1),load=Math.sin(Math.PI*phase)**2;
      const stance=sides[1-(Math.floor(phase)%2)]+'Foot';
      const anchor=contacts.find(c=>c.end===stance);
      if(load>.001&&anchor){
        const lateral=up.clone().cross(dir.clone().applyAxisAngle(up,heading(progress(i/(n-1)))));
        const center=V();let mass=0;
        const distribution={hips:36,chest:24,head:8,leftThigh:10,rightThigh:10,leftShin:4,rightShin:4,leftHand:2,rightHand:2};
        for(const [role,part] of Object.entries(distribution))if(map[role]!=null){
          center.addScaledVector(pos(initial,map[role]),part);mass+=part;
        }
        const error=V(...anchor.target).sub(center.divideScalar(mass)).dot(lateral);
        const shift=T.MathUtils.clamp(error,-leg*.045,leg*.045)*load*balance;
        if(Math.abs(shift)>.0001){
          key.offset=V(...key.offset).addScaledVector(lateral,shift).toArray();
          initial=solve();changes.balance++;
        }
      }
    }
    if(assist){
      const pelvis=pos(initial,hips),top=map.chest??map.neck;
      if(top!=null){
        const trunk=new T.Line3(pelvis,pos(initial,top));
        for(const [j,s] of sides.entries()){
          const end=s+'Hand';
          if(!joints[end].every(r=>map[r]!=null)||contacts.some(c=>c.end===end))continue;
          const hand=pos(initial,map[end]),center=trunk.closestPointToPoint(hand,true,V());
          const away=hand.clone().sub(center);
          if(away.length()>=height*.175)continue;
          if(away.length()<.001)away.set(j?-1:1,0,0).transformDirection(m);
          contacts.push({end,target:center.add(away.setLength(height*.18)).toArray(),pole:forwardFor(m).map(v=>-v)});
          changes.clearance++;
        }
      }
      if((refine||captured)&&b.plant!==false){
        const below=Math.max(0,...feet.filter(id=>id!=null).map(id=>ground-pos(initial,id).z));
        if(below>.001){key.offset[2]+=Math.min(height*.15,below);initial=solve();changes.posture++;}
      }
    }
    if((motion==='idle'||(natural&&motion==='gesture'))&&b.plant!==false){
      for(const [j,id] of feet.entries()){
        const name=sides[j]+'Foot';
        if(!joints[name].every(r=>map[r]!=null)||contacts.some(c=>c.end===name))continue;
        if(!i)stats.plants++;
        contacts.push({end:name,target:first.transforms[id].position,pole:forwardFor(m),orientation:first.transforms[id].orientation});
      }
    }
    if((captured||refine)&&b.plant!==false){
      for(const [j,id] of feet.entries()){
        if(id==null||!joints[sides[j]+'Foot'].every(role=>map[role]!=null))continue;
        const point=pos(initial,id),name=sides[j]+'Foot';
        if(observed&&rows[i].stance?.[j]!==true){delete planted[name];continue;}
        if(point.z>ground+.075*height||planted[name]&&point.distanceTo(planted[name].point)>.2*height)delete planted[name];
        if(point.z<=ground+.045*height&&!planted[name]){
          planted[name]={point:point.setZ(ground),orientation:initial.transforms[id].orientation};
          stats.plants++;
        }
        if(planted[name]&&!contacts.some(c=>c.end===name))contacts.push({end:name,target:planted[name].point.toArray(),pole:forwardFor(m),orientation:planted[name].orientation});
      }
    }
    if(moving&&i===0)stats.plants=steps;
    if(seat&&i===0)stats.plants=2;
    if(assist&&motion==='reach'){
      const hand=contacts.find(c=>c.authoredReach);
      if(hand){
        const point=V(...hand.target),top=map.chest??map.neck;
        hand.requested=hand.target;
        if(top!=null){
          const trunk=new T.Line3(pos(initial,hips),pos(initial,top));
          const nearest=trunk.closestPointToPoint(point,true,V()),away=point.clone().sub(nearest);
          if(away.length()<height*.15){
            if(away.length()<.001)away.fromArray(forwardFor(m));
            point.copy(nearest).add(away.setLength(height*.15));
            changes.clearance++;
          }
        }
        if(point.z<ground){point.z=ground;changes.clearance++;}
        hand.target=point.toArray();
      }
    }
    // Limit pelvis height to the leg reach envelope before solving locked ankles.
    let drop=0;
    for(const c of contacts.filter(c=>c.end.endsWith('Foot'))){
      const [a,b,d]=joints[c.end].map(r=>pos(initial,map[r]));
      const thigh=a.distanceTo(b),shin=b.distanceTo(d);
      // Preserve a small knee bend during travel even on nearly straight rest rigs.
      const flex=assist&&moving?Math.sin(Math.PI*i/(n-1))*T.MathUtils.degToRad(9):0;
      const length=Math.sqrt(thigh*thigh+shin*shin+2*thigh*shin*Math.cos(flex))-.0001;
      const delta=a.sub(V(...c.target));
      const allowed=Math.sqrt(Math.max(0,length**2-delta.x**2-delta.y**2));
      drop=Math.max(drop,delta.z-allowed);
    }
    if(drop>0){key.offset[2]-=Math.min(drop,height*.28);changes.posture++;}
    isolated.contacts=contacts.map(c=>({...c,start:f,until:f}));
    let solved=contacts.length?solve():initial;
    if((captured||refine||assist&&motion==='gesture')&&solved.balance&&balance){
      const vec=V(...solved.balance).clampLength(0,.06*height).multiplyScalar(balance);
      if(vec.length()>.0001)changes.balance++;
      key.offset=V(...key.offset).add(vec).toArray();solved=solve();
    }
    for(const c of contacts){
      const error=pos(solved,map[c.end]).distanceTo(V(...(c.requested||c.target)));
      if(c.end===side+'Hand'&&f===stats.contactFrame)stats.contactError=round(error);
      stats.maxError=Math.max(stats.maxError,error);
      if(error>.002){stats.misses++;if(stats.issues.length<20)stats.issues.push({frame:f,limb:c.end,error:round(error)});}
      for(const role of joints[c.end])key.rotations[map[role]]=solved.solvedPose.rotations[map[role]]||[0,0,0];
    }
    for(const id of Object.keys(key.rotations)){
      if(assist&&rig.limits?.[id])key.rotations[id]=solved.solvedPose.rotations[id]||[0,0,0];
      key.rotations[id]=key.rotations[id].map(round);
    }
    key.offset=key.offset.map(round);
  }
  // A sparse channel holds its nearest key. Restore the pre-pin pose outside each interval.
  const controlled=new Set(keys.flatMap(k=>Object.keys(k.rotations)));
  for(const k of keys)for(const id of controlled)k.rotations[id]??=[0,0,0];
  if(b.blendIn||b.blendOut){
    check(motion!=='carry','Keep carry transitions outside the pickup range to preserve the grip.');
    transitions(keys,prior?source:compile(rig),o.curve,b);
    warnings.add('Edge blending changes contact positions. Review the transition frames.');
  }
  if(stats.sam?.alignment)stats.alignment=stats.sam.alignment;
  if(stats.alignment)warnings.add(stats.alignment.warning);
  if(stats.calibration)warnings.add('Camera pose estimated from upright body motion. Scale depends on measured baseline. Check reprojection errors and synchronized frames.');
  if(observed){
    warnings.add('Single subject and fixed cameras only. Occluded joints are predictions. Detector score is not per-joint confidence.');
    if(stats.sam.calibration?.method==='sam-body-v1')warnings.add('Body-based camera estimate. Check fitted lenses, synchronization and planted feet. The raw two-view test was inconclusive.');
    if(stats.sam.offscreen)warnings.add(stats.sam.offscreen+' joint samples were absent, outside the image or below threshold.');
    if(stats.sam.filled)warnings.add(stats.sam.filled+' joint samples were interpolated across short gaps.');
    if(stats.sam.floorMeters==null)warnings.add('Ground contact unavailable. Keep heels and toes in view.');
    if(!stats.sam.metric)warnings.add('Scale is estimated. Supply measured height or a measured camera baseline for metric motion.');
    if(motion==='capture')warnings.add('Monocular depth and floor tilt are estimates. Check contacts and turns.');
    if(!stats.mappedFingerJoints)warnings.add('No mapped finger joints were tracked.');
  }else if(motion==='capture')warnings.add('Single-view translation is image-plane only. Depth and heading are ambiguous without a calibrated reference.');
  if(stats.projection?.some(c=>c.fovAxis==='legacy'))warnings.add('Legacy square angular span. Specify fovAxis vertical or horizontal per camera for calibrated aspect correction.');
  if(stats.repaired)warnings.add(stats.repaired+' isolated joint spikes corrected.');
  if(stats.misses)warnings.add('Some targets exceed reach. Shorten the stride or move the target closer.');

  if(stats.rootHeld&&b.root!==false)warnings.add('Held root translation on '+stats.rootHeld+' frames with unreliable framing. Monocular capture cannot separate depth travel from camera motion.');
  if(stats.missing.length)warnings.add('Tracking gaps use the last reliable pose or underlying animation.');
  const plan={name:'Body '+motion,start,end,curve:'linear',keys,contacts:refine?args.plan.contacts||[]:[]};
  // Unwrap again after quaternion blending at the range edges.
  for(let i=1;i<keys.length;i++)for(const [id,a] of Object.entries(keys[i].rotations)){
    const prev=keys[i-1].rotations[id];
    if(prev)keys[i].rotations[id]=a.map((x,j)=>round(x+360*Math.round((prev[j]-x)/360)));
  }
  const cues=layers.find(p=>p.cues)?.cues||args.plan?.cues;
  if(cues)plan.cues=cues;
  const {report}=await performance.motion(scene,{action:'check',objectId:o.id,plan},null);
  stats.peakDegrees=round(report.peakDegrees);
  stats.peakFrame=report.peakFrame;
  stats.peakJoint=report.peakJoint;
  if(stats.peakDegrees>45)warnings.add('Fast joint change. Review the peak frame and range boundaries.');
  check(Buffer.byteLength(JSON.stringify(plan))<1850000,'Use a shorter range to fit the editable performance and MCP review.');
  const prop=propKeys.length?{id:target.id,keys:propKeys}:refine?args.plan.prop:undefined;
  check((await studio({action:'open',projectId:scene.id})).revision===scene.revision,'Scene changed. Reload before using this draft.');
  return {revision:scene.revision,plan,prop,diagnostics:{...stats,maxError:round(stats.maxError),warnings:[...warnings]}};
}
function forwardFor(m){return V(0,-1,0).transformDirection(m).toArray();}
async function place(scene,args){
  const {prop,plan}=args;
  const target=scene.objects.find(o=>o.id===prop?.id&&o.id!==args.objectId&&o.parent==null);
  check(scene.revision===args.revision&&target&&plan&&frame(plan.start)&&frame(plan.end)&&plan.end>=plan.start&&plan.end-plan.start<600&&
    Array.isArray(prop.keys)&&prop.keys.length===plan.end-plan.start+1&&prop.keys.every((k,i)=>Array.isArray(k)&&k[0]===plan.start+i&&triple(k[1])),
    'Use a current carry draft with matching object keys and a top-level prop.');
  const a=await actor(scene,args.objectId);
  const {rig,direction}=performance.plan(a.rig,args);
  a.solver.checkRig(rig);
  const layer={id:randomUUID(),name:'Carry',mode:'replace',enabled:true,weight:1,start:plan.start,end:plan.end,fadeIn:0,fadeOut:0,tracks:{position:prop.keys}};
  const result=await studio({action:'update',projectId:scene.id,revision:scene.revision,operations:[
    {op:'edit',id:a.o.id,patch:{rig}},{op:'edit',id:target.id,patch:{layers:[...(target.layers||[]),layer]}}]});
  return {revision:result.revision,directionId:direction.id,layerId:layer.id};
}
module.exports={draft,place};
