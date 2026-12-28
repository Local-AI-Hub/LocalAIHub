const fs=require('fs-extra'),path=require('path'),T=require('three');
const {randomUUID}=require('crypto');
const {frame,check}=require('../shared/performance.cjs');

const {world}=require('./characterService');
const voice=require('./voiceVisemes');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const direction=require('./faceDirection');
let whisper;
const calibration=require('../shared/faceCalibration.cjs');
const presets=[
  {name:'Smile',weights:{mouthSmileLeft:.8,mouthSmileRight:.8,cheekSquintLeft:.35,cheekSquintRight:.35}},
  {name:'Surprise',weights:{jawOpen:.55,browInnerUp:1,eyeWideLeft:.7,eyeWideRight:.7}},
  {name:'Concern',weights:{browInnerUp:.65,mouthFrownLeft:.5,mouthFrownRight:.5}},
  {name:'Focus',weights:{browDownLeft:.5,browDownRight:.5,eyeSquintLeft:.25,eyeSquintRight:.25}}
];
function validate(weights){
  check(weights&&typeof weights==='object'&&!Array.isArray(weights)&&Object.keys(weights).length>0&&Object.keys(weights).length<=128&&
    Object.entries(weights).every(([n,v])=>n.trim()&&n.length<=128&&Number.isFinite(v)&&v>=0&&v<=1),'Choose expression weights from zero to one.');
}
async function library({action,name,weights}){
  const p=require('./configService').getAppPaths(),base=p.librariesRoot||p.projectsRoot,dir=path.join(base,'studio-expressions');
  await safe(base,dir);
  if(action==='saveExpression'){
    validate(weights);
    check(typeof name==='string'&&name.trim()&&name.length<=100,'Name the expression.');
    await fs.ensureDir(dir);
    const id=randomUUID();
    await fs.writeJson(path.join(dir,id+'.json'),{name:name.trim(),weights},{flag:'wx'});
    return {id};
  }
  const list=presets.map((p,i)=>({...p,id:'builtin-'+i}));
  if(await fs.pathExists(dir))for(const file of await fs.readdir(dir)){
    if(!/^[a-f0-9-]{36}\.json$/.test(file))continue;
    const f=path.join(dir,file);
    await safe(dir,f);
    try{
      const item=await fs.readJson(f);
      validate(item.weights);
      if(typeof item.name==='string')list.push({id:file.slice(0,-5),name:item.name,weights:item.weights});
    }catch{/* Skip damaged local presets. */}
  }
  return {presets:list};
}

const limit=v=>Math.max(-1,Math.min(1,v));
function look(x,y){
  const result={};
  for(const side of ['Left','Right']){
    const inward=side==='Left'?-x:x;
    result['eyeLookIn'+side]=Math.max(0,inward);
    result['eyeLookOut'+side]=Math.max(0,-inward);
    result['eyeLookUp'+side]=Math.max(0,y);
    result['eyeLookDown'+side]=Math.max(0,-y);
  }
  return result;
}
async function action(args){
  const {action,frame:start=0,end=start,strength=1,expressionMap={},targetId}=args;
  if(['expressions','saveExpression'].includes(action))return library(args);
  const scene=await require('./studioService').studio({action:'open',projectId:args.projectId});
  check(scene.revision===args.revision,'Reload the scene before drafting facial motion.');
  if(['dialogue','previewDialogue'].includes(action))return direction.dialogue(scene,args);
  const o=scene.objects.find(n=>n.id===args.objectId);
  check(o&&o.clip===-1&&['asset','skeleton'].includes(o.type),'Select a skinned character in pose mode.');
  if(!['controls','bind'].includes(action))check(frame(start)&&frame(end)&&start<=end&&end-start<600,'Choose 1 to 600 frames.');
  check(Number.isFinite(strength)&&strength>=0&&strength<=1,'Choose a strength between zero and one.');
  check(expressionMap&&typeof expressionMap==='object'&&!Array.isArray(expressionMap),'Supply an expression mapping object.');
  const actor=await direction.actor(scene,o.id);
  const {solver,rig}=actor;
  const driver=require('../shared/faceControls.cjs').controls(solver,action==='bind'?expressionMap:{...rig.faceControls,...expressionMap},rig.map);
  if(action==='calibrate'){
    const profile=args.calibration!==undefined?calibration.validate(args.calibration):
      calibration.learn((await direction.capture(scene,{...args,frame:start,end,smoothing:0})).samples,args.neutralFrames??5);
    const updated=await require('./studioService').studio({action:'update',projectId:scene.id,revision:scene.revision,
      operations:[{op:'edit',id:o.id,patch:{rig:{...rig,faceCalibration:profile}}}]});
    return {revision:updated.revision,calibration:profile};
  }
  if(action==='validate'){
    const probes=['jawOpen','eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight','browInnerUp','tongueUp','tongueOut','mouthPucker','mouthFunnel','eyeLookInLeft','eyeLookInRight'];
    const missing=[],hands={};
    for(const name of probes){
      const k=driver.key(start,{[name]:1});
      if(!Object.values(k.weights||{}).some(Boolean)&&!Object.values(k.rotations||{}).flat().some(Boolean))missing.push(name);
    }
    for(const side of ['left','right']){
      const joints=require('./handAnimation').suggest(solver.bones,side,rig.map?.[side+'Hand']);
      hands[side]=new Set(Object.values(joints).flat().filter(v=>v!=null)).size;
    }
    const pose=solver.solve(require('../shared/performance.cjs').compile(rig),start,o.curve,world(scene,o,start));
    check(Object.values(pose.transforms).every(t=>[...t.position,...t.orientation].every(Number.isFinite)),'Check the character pose for invalid joint transforms.');
    return {revision:scene.revision,missing,hands,probes:probes.length,joints:solver.bones.length};
  }
  if(action==='controls')return {calibration:rig.faceCalibration||{},revision:scene.revision,bones:solver.bones,morphs:solver.expressions,suggestions:driver.suggestions,saved:rig.faceControls||{}};
  if(action==='bind'){
    const updated=await require('./studioService').studio({action:'update',projectId:scene.id,revision:scene.revision,
      operations:[{op:'edit',id:o.id,patch:{rig:{...rig,faceControls:expressionMap}}}]});
    return {revision:updated.revision};
  }
  if(action==='recognize'){
    const words=await require('./phonemeTiming').recognize(args,start,end,scene.fps,await whisper());
    return {revision:scene.revision,words,cues:await voice.speech({...args,words},start,end,scene.fps)};
  }
  if(['perform','combine'].includes(action)){
    const target=targetId&&scene.objects.find(t=>t.id===targetId&&t!==o);
    check(!targetId||target,'Choose another gaze target.');
    return direction.direct(scene,actor,{...args,frame:start,end},await direction.gazeTarget(scene,target));
  }
  const missing=new Set(),keys=[];
  function key(f,weights,gain=1){
    const k=driver.key(f,calibration.balance(weights,args.asymmetry),strength*gain,missing);
    check(k.weights||k.rotations,'Map at least one compatible facial shape or bone on the character.');
    keys.push(k);
  }
  let cues,name;
  if(action==='expression'){
    const preset=args.presetId?(await library({})).presets.find(p=>p.id===args.presetId):null;
    if(args.presetId)check(preset,'Select a saved expression.');
    const weights=preset?.weights||args.weights;
    validate(weights);name=preset?.name||'Expression';
    const fade=args.fade??0;
    check(Number.isInteger(fade)&&fade>=0&&fade*2<=end-start,'Keep fades inside the selected range.');
    for(const f of new Set([start,start+fade,end-fade,end]))key(f,weights,fade&&(f===start||f===end)?0:1);
  }else if(action==='speech'){
    name='Lip sync';
    cues=await voice.speech(args,start,end,scene.fps);
    let i=-1;
    for(let f=start;f<=end;f++){
      if(cues[i+1]?.frame===f)i++;
      key(f,direction.articulate(cues,i,f,driver,scene,args.smoothing,args));
    }
    if(!keys.some(k=>Object.values(k.weights||{}).some(Boolean)||Object.values(k.rotations||{}).flat().some(Boolean)))missing.add('No active mouth movement. Check audio level or mapping.');
  }else if(action==='blink'){
    name='Blink';
    const duration=args.duration??Math.min(end-start,Math.max(2,Math.round(scene.fps*.16)));
    const interval=args.interval??Math.max(duration+1,Math.round(scene.fps*3.6));
    check(Number.isInteger(duration)&&duration>=2&&duration<=end-start&&Number.isInteger(interval)&&interval>duration,'Use at least three frames and an interval longer than the blink.');
    for(let f=start;f+duration<=end;f+=interval){
      for(const [at,v] of [[f,0],[f+Math.round(duration*.4),1],[f+duration,0]])key(at,{eyeBlinkLeft:v,eyeBlinkRight:v});
    }
  }else if(action==='gaze'){
    name='Gaze';
    const target=scene.objects.find(n=>n.id===targetId);
    check(!targetId||target&&target!==o,'Choose a different scene target.');
    const {x=0,y=0}=args;
    check([x,y].every(n=>Number.isFinite(n)&&Math.abs(n)<=1),'Choose horizontal and vertical gaze from -1 to 1.');
    const partner=await direction.gazeTarget(scene,target);
    const head=rig.map?.head;
    if(target)check(head!=null,'Map the head for object tracking.');
    const rest=target&&solver.solve({map:rig.map},0,o.curve).transforms[head];
    for(let f=start;f<=end;f++){
      let horizontal=x,vertical=y;
      if(target){
        const pose=solver.solve(rig,f,o.curve,world(scene,o,f)).transforms[head];
        const dest=partner.rig?.map?.head;
        const v=dest==null?new T.Vector3().setFromMatrixPosition(world(scene,target,f)):
          new T.Vector3(...partner.solver.solve(partner.rig,f,target.curve,world(scene,target,f)).transforms[dest].position);
        v.sub(new T.Vector3(...pose.position));
        check(v.lengthSq()>.000001,'Move the target away from the head.');
        v.applyQuaternion(new T.Quaternion(...pose.orientation).invert()).applyQuaternion(new T.Quaternion(...rest.orientation));
        horizontal+=Math.atan2(v.x,Math.max(.001,-v.y))/(Math.PI/5);
        vertical+=Math.atan2(v.z,Math.hypot(v.x,v.y))/(Math.PI/7);
      }
      key(f,look(limit(horizontal),limit(vertical)));
      if(!target)break;
    }
  }else throw Error('Choose a facial animation operation.');
  return {revision:scene.revision,plan:{name,start,end,keys,...(cues?{cues}:{}),curve:action==='blink'?'smooth':'linear'},cues,unmapped:[...missing]};
}
module.exports={action,setWhisper:get=>{whisper=get;}};

require('./storageOperations').protect(module.exports, ['action']);
