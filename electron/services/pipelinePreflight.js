const fs=require('fs/promises'),path=require('path');
const schema=require('../shared/pipelineSchema.cjs');
const {definitions}=require('../shared/studioNodes.cjs');
const reconstruction='threshold ratio weld normalize material color roughness metalness';
const bakeOptions='colliders twoSided pins grabs zones rig head cuts gravity friction clearance damping bend memory cohesion selfDistance steps iterations settle guideStride';
const options={
 clothBake:bakeOptions,hairBake:bakeOptions,
 imageTo3D:reconstruction,batchImageTo3D:reconstruction,multiView3D:reconstruction,turntable3D:reconstruction,
 motionCapture3D:'crop cameras heightMeters trackHands fingers level floorMeters clearance confidence smoothing scale maxGap yaw plant',bodyMotion:'heightMeters trackHands fingers level floorMeters clearance contactFrame selfCalibrate baselineMeters clapSync cameras confidence smoothing tolerance scale calibrationFrame maxGap origin distance steps side yaw balance breathing style target targetId path follow natural assist coordinated expressiveness seatHeight corrections pins blendIn blendOut plant spikeDegrees face hands gestures',
 facialMotion:'alignAudio words phonemes cues smoothing emotion targetId expressionMap strength reaction gaze asymmetry captureMix inSeconds lead gate fade duration interval x y presetId',
 meshCleanup:'smooth material color metalness roughness',
 characterPreparation:'marks gap confirmRepair avatar name segments bones weights',
 studioRender:'threads noise blur transparent bounces subject',studioPreview:'threads noise blur transparent bounces subject'
};
async function inspect(analysis,input,open=id=>require('./studioService').studio({action:'open',projectId:id})){
 const nodes=analysis.pipeline.nodes,edges=analysis.pipeline.edges;
 const readiness=[];
 let structural=!(schema.buildPipelineGraph(input).errors?.length);
 function issue(n,message,tone='error',kind='readiness'){
   const row={nodeId:n.id,nodeLabel:n.label,message,tone,kind};
   if(kind==='configuration')structural=false;
   else readiness.push(row);
   analysis.issues.push(row);
   if(tone==='error'){
     if(analysis.executable)analysis.primaryIssue=row;
     analysis.executable=false;
   }
 }
 const scenes=new Map();
 for(const n of nodes){
   const c=n.config,raw=input.nodes.find(r=>r.id===n.id)?.config||{};
   if(definitions[n.type]||['videoInput','audioInput','imageInput'].includes(n.type)){
     if(definitions[n.type]&&require('../shared/studioNodes.cjs').validate(n))structural=false;
     const defaults=schema.getNodeTypeDefinition(n.type).configDefaults;
     for(const k of Object.keys(raw))if(!Object.hasOwn(defaults,k))issue(n,'Unknown '+n.type+' field '+k+'.','error','configuration');
     if(Object.hasOwn(options,n.type))for(const key of Object.keys(c.options||{}))
       if(!options[n.type].split(' ').includes(key))issue(n,'Unknown '+n.type+' option '+key+'.','error','configuration');
     if(n.type==='facialMotion'){
       const extra=c.options||{};
       if(c.action==='speech'&&!extra.cues&&!extra.words&&!extra.phonemes&&!edges.some(e=>e.target.nodeId===n.id&&e.target.portId==='audio'))issue(n,'Connect audio or supply timed speech.','error','configuration');
       if(c.action!=='speech'&&(extra.words||extra.phonemes||extra.cues))issue(n,'Use speech for timed mouth cues.','error','configuration');
       if(extra.smoothing!=null&&(!Number.isFinite(extra.smoothing)||extra.smoothing<0||extra.smoothing>.95))issue(n,'smoothing must be a number from 0 to 0.95.','error','configuration');
     }
     if(n.type==='applyMotion'){
       const motion=nodes.find(m=>m.id===edges.find(e=>e.target.nodeId===n.id&&e.target.portId==='motion')?.source.nodeId);
       const from=node=>edges.find(e=>e.target.nodeId===node.id&&e.target.portId==='scene')?.source.nodeId;
       if(motion?.type==='bodyMotion'&&(from(n)!==from(motion)||c.objectId!==motion.config.objectId))issue(n,'Apply body motion to its original scene and actor.','error','configuration');
     }
     if(n.type==='bodyMotion'&&c.options?.balance!==undefined&&(!Number.isFinite(c.options.balance)||c.options.balance<0||c.options.balance>1))issue(n,'balance must be a number from 0 to 1.','error','configuration');
   }
   if(!analysis.reachableNodeIds.includes(n.id))continue;
   if(['bodyMotion','motionCapture3D'].includes(n.type)&&c.backend==='sam'&&!(await require('./samRuntime').setup('status')).linked)
     issue(n,'Link an authorized SAM runtime in Capture setup.');
   if(['clothBake','hairBake','blenderMotionQA'].includes(n.type)&&!(await fs.stat(c.filePath).catch(()=>null))?.isFile())issue(n,'Choose an existing trusted Blender scene.');
   if(n.type==='bodyMotion'&&c.motion==='stereo'){
     const o=c.options||{};
     if(!Array.isArray(o.cameras)||o.cameras.length!==2)issue(n,'Supply two camera clips.','error','configuration');
     else for(const cam of o.cameras){
       const f=cam?.filePath;
       if(typeof f!=='string'||!path.isAbsolute(f)||/^[/\\]{2}/.test(f)||!(await fs.stat(f).catch(()=>null))?.isFile())issue(n,'Choose an existing local camera clip.');
       try{if(c.backend!=='sam'||!o.selfCalibrate||cam.fov!=null)require('./bodyCapture').camera(o.selfCalibrate?{position:[0,0,0],lookAt:[0,1,0],fov:cam.fov,fovAxis:cam.fovAxis}:cam);}
       catch{issue(n,'Check both camera fields of view and poses.','error','configuration');}
     }
     if(o.selfCalibrate&&c.backend==='sam'&&!o.baselineMeters&&!o.heightMeters)issue(n,'Supply camera separation or measured height.','error','configuration');
     if(o.selfCalibrate&&c.backend!=='sam'&&(!Number.isFinite(o.baselineMeters)||o.baselineMeters<.1||o.baselineMeters>30||!o.cameras?.every?.(c=>['vertical','horizontal'].includes(c?.fovAxis))))issue(n,'Supply both FOV axes and a measured baseline in meters.','error','configuration');
   }
   if(n.type==='blenderWalkthrough'){
     if(!await fs.stat(c.filePath).then(s=>s.isFile()).catch(()=>false))issue(n,'Select an accessible packed Blender file.');
     if(c.task==='convert'){
       const app=await require('./godotService').discover(require('./configService').getAppPaths());
       if(!app||app.missing||!/^4\.8(?:\.|$)/.test(app.version))issue(n,'Link a Godot 4.8 editor for Forward Plus conversion.');
     }
   }
   if(n.type==='godotProject'){
     const app=await require('./godotService').discover(require('./configService').getAppPaths());
     if(!app||app.missing)issue(n,'Install or link Godot in Library.');
     if(!require('./godotService').local(c.projectFolder)||!await fs.stat(path.join(c.projectFolder,'project.godot')).then(s=>s.isFile()).catch(()=>false))issue(n,'Choose a local folder containing project.godot.');
   }
   const file=n.type==='humanoitCharacter'?(c.nativeGlb||c.portableGlb):n.type==='studioScene'?c.folderPath:['videoInput','audioInput','imageInput','meshInput'].includes(n.type)?c.filePath:null;
   if(file){
     const stat=typeof file==='string'&&path.isAbsolute(file)&&!/^[/\\]{2}/.test(file)&&await fs.stat(file).catch(()=>null);
     if(!(n.type==='studioScene'?stat?.isDirectory():stat?.isFile()))issue(n,'The local input is missing or inaccessible. Relink it before running.');
   }
   if(n.type==='studioScene'&&!c.folderPath){
     try{
       const s=await open(c.projectId);
       if(c.revision&&c.revision!==s.revision)issue(n,'The selected project revision changed.');
       if(s.missing?.length)issue(n,'Relink missing Studio media.');
       scenes.set(n.id,s);
     }catch{issue(n,'The selected Studio project cannot be opened.');}
   }
 }
 for(const n of nodes){
   if(!analysis.reachableNodeIds.includes(n.id)||!['bodyMotion','motionCapture3D','facialMotion','applyMotion','retargetMotion'].includes(n.type))continue;
   let id=n.id,seen=new Set();
   while(id&&!seen.has(id)&&!scenes.has(id)){
     seen.add(id);
     const parent=edges.find(e=>e.target.nodeId===id&&e.target.portId==='scene')?.source.nodeId;
     if(nodes.find(r=>r.id===parent)?.type==='studioAssembly')break;
     id=parent;
   }
   const s=scenes.get(id);
   if(!s)issue(n,'Verify actor mapping when the upstream scene is built.','warning');
   else for(const key of n.type==='retargetMotion'?['sourceId','objectId']:['objectId']){
     const actor=s.objects.find(o=>o.id===n.config[key]);
     if(!actor||!['asset','skeleton'].includes(actor.type)||n.type!=='retargetMotion'&&!actor.rig)issue(n,'Choose a mapped actor for '+key+' in the selected scene.');
   }
 }
 analysis.structurallyValid=structural&&!analysis.issues.some(i=>i.tone==='error'&&i.kind!=='readiness');
 analysis.readiness=readiness;
 return analysis;
}
module.exports={inspect};
