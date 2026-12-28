const T=require('three');
const {check,seconds,last,frame}=require('../shared/performance.cjs');
const {clamp,controls}=require('../shared/faceControls.cjs');
const {world}=require('./characterService');
const voice=require('./voiceVisemes');
const {studio}=require('./studioService');
const calibration=require('../shared/faceCalibration.cjs');
const emotions={neutral:{},warm:{mouthSmileLeft:.55,mouthSmileRight:.48,cheekSquintLeft:.3,cheekSquintRight:.3},
  concerned:{browInnerUp:.8,mouthFrownLeft:.38,mouthFrownRight:.38},surprised:{browInnerUp:1,eyeWideLeft:.8,eyeWideRight:.8},
  focused:{browDownLeft:.55,browDownRight:.55,eyeSquintLeft:.25,eyeSquintRight:.25}};
const visemes={AA:'aa',EE:'E',OH:'O',OO:'U',FV:'FF',SS:'SS',MBP:'PP',TH:'TH',CH:'CH',L:'nn',TD:'DD',KG:'kk',R:'RR'};
function mouth(cue,driver){
  const native=Object.entries(visemes).filter(([,s])=>driver.resolve('viseme_'+s));
  const use=native.some(([s])=>s===cue.shape);
  const mix=voice.weights(use?{shape:'rest',level:0}:cue);
  if(use)for(const n of ['tongueUp','tongueOut'])mix[n]=voice.weights(cue)[n];
  for(const [s,n] of native)mix['viseme_'+n]=s===cue.shape?cue.level:0;
  return mix;
}
function articulate(cues,i,f,driver,scene,smoothing=.35,args={}){
  check(Number.isFinite(smoothing)&&smoothing>=0&&smoothing<=.95,'Use smoothing from 0 to 0.95.');
  const cue=cues[i]||{shape:'rest',level:0};
  const mix=mouth(cue,driver);
  const next=cues[i+1];
  if(smoothing&&!args.words&&!args.cues&&!args.phonemes&&!['MBP','rest'].includes(cue.shape)){
    // Audio estimates can change every frame. Smooth across adjacent voiced
    // samples only. Never carry motion through a silent gap.
    const radius=Math.ceil(smoothing*scene.fps*.12);
    let total=1;
    for(const sign of [-1,1]){
      let index=i;
      for(let j=1;j<=radius;j++){
        const sample=f+sign*j;
        while(cues[index]&&cues[index].frame>sample)index--;
        while(cues[index+1]?.frame<=sample)index++;
        if(!cues[index]||['rest','MBP'].includes(cues[index].shape))break;
        const w=smoothing*(1-j/(radius+1));
        for(const [k,v] of Object.entries(mouth(cues[index],driver)))mix[k]=(mix[k]||0)+w*v;
        total+=w;
      }
    }
    for(const k in mix)mix[k]/=total;
    return mix;
  }
  if(smoothing&&next&&f>cue.frame&&!['MBP','rest'].includes(cue.shape)){
    const span=Math.min(next.frame-cue.frame,Math.ceil(smoothing*scene.fps*.22)+1);
    const u=Math.max(0,1-(next.frame-f)/span),w=u*u*(3-2*u)*Math.min(1,smoothing*2);
    const dest=mouth(next,driver);
    for(const k of new Set([...Object.keys(mix),...Object.keys(dest)]))mix[k]=(mix[k]||0)*(1-w)+(dest[k]||0)*w;
  }
  return mix;
}
function aim(scene,actor,target,f){
  const {o,solver,rig}=actor;
  const head=rig.map?.head;
  check(head!=null,'Map the character head before tracking a partner.');
  const pose=solver.solve(rig,f,o.curve,world(scene,o,f)).transforms[head];
  const dest=target.rig?.map?.head;
  const point=dest!=null?new T.Vector3(...target.solver.solve(target.rig,f,target.o.curve,world(scene,target.o,f)).transforms[dest].position):
    new T.Vector3().setFromMatrixPosition(world(scene,target.o,f));
  const v=point.sub(new T.Vector3(...pose.position));
  const rest=solver.solve({map:rig.map},0,o.curve).transforms[head];
  v.applyQuaternion(new T.Quaternion(...pose.orientation).invert()).applyQuaternion(new T.Quaternion(...rest.orientation));
  return [Math.atan2(v.x,Math.max(.001,-v.y))/.92,Math.atan2(v.z,Math.hypot(v.x,v.y))/.6];
}
const signed=x=>Math.max(-1,Math.min(1,x));
function movement(values,x,y,t,fps,reaction){
  const follow=clamp(t/(fps*.22)),nod=reaction?Math.sin(Math.PI*clamp((t/fps-.15)/.46))*.34:0;
  values.headYaw=x*follow;values.headPitch=y*follow-nod;
  values.neckYaw=x*follow;values.neckPitch=y*follow-nod*.5;
  const h=signed(x*(2-1.6*follow)),v=signed(y*(2-1.6*follow)+nod);
  const period=Math.max(6,Math.round(fps*3.35)),u=(t+Math.round(period*.74))%period;
  const blink=clamp(1-Math.abs(u-Math.round(fps*.07))/Math.max(1,fps*.095));
  for(const side of ['Left','Right']){
    const inward=side==='Left'?-h:h;
    values['eyeLookIn'+side]=clamp(inward);values['eyeLookOut'+side]=clamp(-inward);
    values['eyeLookUp'+side]=clamp(v);values['eyeLookDown'+side]=clamp(-v);
    values['eyeBlink'+side]=blink;
  }
}
async function capture(scene,args){
  const {stamp}=require('./performanceService'),{frame:start,end,smoothing=.35}=args,r=scene.reference;
  check(r&&start>=r.start&&end<=last(r,scene.fps)&&await stamp(r.filePath)===r.version,'Link the current video and select frames inside it.');
  check(Number.isFinite(smoothing)&&smoothing>=0&&smoothing<=.95,'Use smoothing from 0 to 0.95.');
  const rows=await require('./motionCapture').detect(r,start,end-start+1,scene.fps,true,args.crop);
  check(await stamp(r.filePath)===r.version&&(await studio({action:'open',projectId:scene.id})).revision===scene.revision,'Recording or project changed. Reload before capturing.');
  const missing=[],prior={},neutral=rows.find(r=>r&&Object.keys(r).length);
  const samples=Array.from({length:end-start+1},(_,i)=>{
    const row=rows[i];
    if(!row||!Object.keys(row).length){missing.push(i+start);return {};}
    for(const [k,v] of Object.entries(row))prior[k]=v*(1-smoothing)+(prior[k]??v)*smoothing;
    return {...prior,headYaw:signed(((prior.headYaw||0)-(neutral.headYaw||0))/.42),
      headPitch:signed(((prior.headPitch||0)-(neutral.headPitch||0))/.245)};
  });
  check(missing.length<samples.length,'No face tracked. Check lighting, crop and range.');
  return {samples,missing};
}
async function direct(scene,actor,args,target){
  const {frame:start,end,x=0,y=0,emotion='neutral',strength=1,captureMix=.65}=args;
  check(frame(start)&&frame(end)&&end>=start&&end-start<600,'Choose 1 to 600 frames per performance.');
  check(Object.hasOwn(emotions,emotion)&&[x,y].every(v=>Number.isFinite(v)&&Math.abs(v)<=1)&&
    [strength,captureMix].every(v=>Number.isFinite(v)&&v>=0&&v<=1),'Check emotion, gaze, capture mix and strength.');
  check(!args.expressionMap||typeof args.expressionMap==='object'&&!Array.isArray(args.expressionMap),'Supply a facial mapping object.');
  actor={...actor,rig:require('../shared/performance.cjs').compile(actor.rig)};
  if(target?.rig)target={...target,rig:require('../shared/performance.cjs').compile(target.rig)};
  const driver=controls(actor.solver,{...actor.rig.faceControls,...args.expressionMap},actor.rig.map);
  const combined=args.action==='combine';
  const {samples,missing}=combined&&captureMix>0?await capture(scene,args):{missing:[]};
  const speech=combined||args.cues||args.phonemes||args.words||args.filePath;
  const referenceAudio=combined&&!args.filePath&&!args.cues&&!args.phonemes&&!args.words;
  if(referenceAudio)check(scene.reference,'Link a recording or supply speech timing.');
  const cues=speech?await voice.speech(referenceAudio?{...args,filePath:scene.reference.filePath,inSeconds:seconds(scene.reference,start,scene.fps)}:args,start,end,scene.fps):null;
  const smoothing=args.smoothing??.35;
  check(Number.isFinite(smoothing)&&smoothing>=0&&smoothing<=.95,'Use smoothing from 0 to 0.95.');
  const keys=[],unmapped=new Set();
  let i=-1;
  for(let f=start;f<=end;f++){
    const t=f-start,values={},ease=Math.min(1,(t+1)/5,(end-f+1)/5);
    for(const [n,v] of Object.entries(emotions[emotion]))values[n]=v*ease;
    const [a,b]=target?aim(scene,actor,target,f):[0,0];
    movement(values,signed(a+x),signed(b+y),t,scene.fps,args.reaction);
    if(cues){
      if(cues[i+1]?.frame===f)i++;
      const cue=cues[i]||{shape:'rest',level:0};
      const mix=articulate(cues,i,f,driver,scene,smoothing,args);
      Object.assign(values,mix);
      if(samples){
        const sample=calibration.apply(samples[t],actor.rig.faceCalibration),blend=captureMix*ease;
        for(const [n,v] of Object.entries(sample)){
          if(n==='headYaw'||n==='headPitch')values[n]=signed(values[n]+v*blend);
          else if(n==='jawOpen'){
            if(!['rest','MBP'].includes(cue.shape))values[n]=values[n]*(1-blend)+v*blend;
          }else if(!/^(mouth|jaw|tongue)/.test(n)){
            values[n]=(values[n]||0)*(1-blend)+v*blend;
          }
        }
      }
    }
    const key=driver.key(f,calibration.balance(values,args.asymmetry),strength,unmapped);
    // Preserve the underlying body performance when layering gaze or nods.
    if(key.rotations){
      const base=require('../shared/character.cjs').poseAt(actor.rig,f,actor.o.curve);
      for(const id of Object.keys(key.rotations)){
        if(base.rotations[id])key.rotations[id]=key.rotations[id].map((x,j)=>x+base.rotations[id][j]);
      }
    }
    if(key.weights||key.rotations)keys.push(key);
  }
  check(keys.length,'Map at least one compatible facial control.');
  return {revision:scene.revision,plan:{name:combined?'Voice and face':args.reaction?'Listener reaction':'Directed performance',start,end,curve:'linear',keys,...(cues?{cues}:{})},
    cues,missing,unmapped:[...unmapped]};
}
async function actor(scene,id){
  const o=scene.objects.find(v=>v.id===id);
  check(o&&['asset','skeleton'].includes(o.type)&&o.clip===-1,'Choose a character in pose mode.');
  const {model}=await require('./studioMedia').media(o.source);
  const solver=require('../shared/character.cjs').create(T,model,o.rig?.skin??0);
  const rig=o.rig||{skin:0,map:solver.suggested};
  solver.checkRig(rig);
  return {o,solver,rig};
}
async function dialogue(scene,args){
  check(Array.isArray(args.lines)&&args.lines.length&&args.lines.length<=32,'Supply 1 to 32 dialogue turns.');
  const actors=new Map(),ranges=new Map(),summary=[];
  let total=0;
  async function get(id){
    if(!actors.has(id))actors.set(id,await actor(scene,id));
    return actors.get(id);
  }
  for(const line of args.lines){
    check(line&&line.speaker!==line.listener&&frame(line.frame)&&frame(line.end)&&line.end>=line.frame&&
      (total+=(line.end-line.frame+1)*(line.listener?2:1))<=3600,'Use distinct actors and up to 3,600 actor frames per batch.');
    const speaker=await get(line.speaker),listener=line.listener?await get(line.listener):null;
    for(const a of [speaker,listener].filter(Boolean)){
      const id=a.o.id,history=ranges.get(id)||[];
      check(history.every(r=>r.end<line.frame||r.frame>line.end),'Separate overlapping turns for the same actor.');
      history.push(line);ranges.set(id,history);
      const reaction=a===listener;
      const opts=reaction?{frame:line.frame,end:line.end,emotion:line.response||'focused',reaction}:{
        smoothing:args.smoothing,...line,action:'perform',reaction:false};
      const result=await direct(scene,a,opts,reaction?speaker:listener);
      const {direction,rig}=require('./performanceService').plan(a.rig,result);
      a.solver.checkRig(rig);a.rig=rig;
      summary.push({objectId:id,directionId:direction.id,start:line.frame,end:line.end,unmapped:result.unmapped});
    }
  }
  if(args.action==='previewDialogue')return {revision:scene.revision,summary:summary.map(({directionId,...row})=>row)};
  const updated=await studio({action:'update',projectId:scene.id,revision:scene.revision,
    operations:[...actors].map(([id,a])=>({op:'edit',id,patch:{rig:a.rig}}))});
  return {revision:updated.revision,summary};
}
async function gazeTarget(scene,target){
  if(!target)return null;
  if(['skeleton','asset'].includes(target.type)&&target.clip===-1){
    const {model}=await require('./studioMedia').media(target.source);
    if(model?.skins?.length){
      const partner=await actor(scene,target.id);
      const head=partner.rig.map?.head??partner.solver.suggested.head;
      if(head!=null)partner.rig={...partner.rig,map:{...partner.rig.map,head}};
      return partner;
    }
  }
  return {o:target};
}
module.exports={articulate,actor,direct,dialogue,mouth,gazeTarget,capture};
