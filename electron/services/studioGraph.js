// Pipeline adapter. Transforming nodes fork the upstream scene. Workers only
// receive local, validated inputs and never share the interactive generation ID.
const fs=require('fs-extra'),path=require('path');
const {randomUUID,createHash}=require('crypto');
const {pipelineStudio:studio}=require('./studioService');
const stage=require('./studioActions');
const generation=require('./studioGeneration');
const {media,portable}=require('./studioMedia');
const {buildFileArtifact,createTextArtifact,createArtifactCollection,summarizeArtifact}=require('./pipelineArtifactService');
const {definitions,validate}=require('../shared/studioNodes.cjs');
const {check}=require('../shared/stage.cjs');
const pause=()=>new Promise(r=>setTimeout(r,350));
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>o?.[k]!==undefined).map(k=>[k,o[k]]));
const asReport=value=>createTextArtifact(JSON.stringify(value,null,2),{displayName:'Studio report'});
const open=projectId=>studio({action:'open',projectId});
const ref=s=>({projectId:s.id,revision:s.revision});
async function fork(s,name){
 const {id,revision,missing,canUndo,canRedo,...snapshot}=s;
 return studio({action:'create',portableScene:{...snapshot,name:name.slice(0,120)}});
}
async function modelArtifact(filePath,dir,job){
 const resources=new Set();
 const {model}=await media(filePath,resources);
 check(model?.meshes?.length,'Choose a model containing mesh geometry.');
 const materials=(model.materials||[]).map(m=>m.name||'Material');
 const dependencies=[...(model.buffers||[]),...(model.images||[])].length;
 const positions=model.meshes.flatMap(m=>m.primitives.map(p=>model.accessors?.[p.attributes?.POSITION])).filter(a=>a?.min&&a?.max);
 const bounds=positions.length?['min','max'].map(key=>[0,1,2].map(i=>positions.reduce((v,a)=>Math[key](v,a[key][i]),positions[0][key][i]))):null;
 if(!job){
   // Resolve external buffers and textures before branches can outlive the input.
   const binary=resources.size===1&&/\.glb$/i.test(filePath);
   const dest=path.join(dir,randomUUID()+(binary?'.glb':'.gltf'));
   if(binary)await fs.copyFile(filePath,dest);
   else await fs.writeJson(dest,model);
   filePath=dest;
 }
 const artifact=await buildFileArtifact(filePath,{kind:'file'});
 artifact.studio={type:job?.rig?'character':'mesh',units:'meters',localBounds:bounds,materials,
  embeddedResources:dependencies,skins:model.skins?.length||0,clips:model.animations?.length||0};
 if(job?.rig)artifact.studio.rig=job.profile||{skin:0,map:job.map};
 return artifact;
}
async function execute({node,input,dir,signal,progress,review}){
 const {type}=node,c={...definitions[type].configDefaults,...node.config},extra=c.options||{};
 const invalid=validate(node);
 if(invalid)throw Error(invalid);
 signal?.throwIfAborted();
 await fs.ensureDir(dir);
 const name=('Pipeline '+path.basename(path.dirname(dir)).slice(-8)+' - '+node.label).slice(0,120);
 const file=async (value,kind)=>{
  const target=path.join(dir,kind+'-'+randomUUID()+'.json');
  await fs.writeJson(target,value);
  const a=await buildFileArtifact(target,{kind:'file',displayName:name});
  a.studio={type:kind,...pick(value,['projectId','revision','key'])};
  return a;
 };
 const finish=(outputs,message='Studio step completed.',partial=false)=>({outputs,message,partial,preview:summarizeArtifact(Object.values(outputs)[0])});
 const saveScene=async(s,r={})=>{
  return finish({scene:await file(ref(s),'scene3d'),report:asReport({...ref(s),...r})});};
 const job=async args=>generation.generateForRun(args,dir,signal,progress);
 const accept=async(a,context)=>{
  const choice=await review(a,context);
  check(choice?.decision==='pass','Studio review was declined.');
 };
 if(['clothBake','hairBake','blenderMotionQA'].includes(type)){
  const inspection=await stage.blender({action:'inspect',filePath:c.filePath});
  let current=inspection;
  try{
    while(['running','canceling','queued'].includes(current.status)){
      signal?.throwIfAborted();await pause();
      current=await stage.blender({action:'status',jobId:inspection.id});
    }
    check(current.status==='ready',current.message);
  }finally{
    if(signal?.aborted)await stage.blender({action:'cancel',jobId:inspection.id}).catch(()=>{});
  }
  if(type!=='blenderMotionQA'){
    const job=await stage.blender({action:type,phase:'start',selectionId:current.selection.id,
      scene:c.scene,start:c.start,end:c.end,bake:{...extra,target:c.target}});
    const r=await require('./motionWorkers').wait(job,signal,progress);
    const file=await buildFileArtifact(r.filePath,{kind:'file'});
    file.blenderBake={engine:type==='clothBake'?'cloth':'hair',files:r.artifact.files};
    return finish({file,report:asReport({...r.artifact.summary,folder:r.folder,jobId:r.id})},'Review simulation and keep the cache folder intact.');
  }
  const job=await stage.blender({action:'motionQA',selectionId:current.selection.id,
    scene:c.scene,armature:c.armature,start:c.start,end:c.end,qa:extra});
  const result=await require('./motionWorkers').wait(job,signal,progress);
  return finish({file:await buildFileArtifact(result.filePath,{kind:'file'}),report:asReport(result.artifact.summary)},'Evaluated motion QA · '+result.artifact.summary.status);
 }
 if(type==='blenderWalkthrough'){
  const inspect=c.task==='inspect';
  const job=await stage.blender({action:inspect?'inspectGodot':'convertGodot',filePath:c.filePath,scene:c.scene,frame:c.frame,trusted:c.trusted,plan:extra});
  const result=await require('./motionWorkers').wait(job,signal,progress);
  const details=inspect?await stage.blender({action:'readPlan',jobId:job.id}):result.artifact.summary;
  return finish({file:await buildFileArtifact(result.filePath,{kind:'file'}),report:asReport({jobId:job.id,...details})},result.message);
 }
 if(type==='godotProject'){
  const app=await require('./godotService').discover(require('./configService').getAppPaths());
  const assets=Object.fromEntries(['model','texture','audio'].map(k=>[k,input(k)?.filePath]));
  const {zip,report}=await require('./godotProject').run({app,config:c,assets,dir,signal,progress});
  return finish({file:await buildFileArtifact(zip,{kind:'file'}),report:asReport(report)},
   report.build?'Verified Windows executable and reloaded exported resources.':'Verified the Godot compatibility copy.');
 }
 if(type==='photogrammetry'){
  const images=input('images')?.items?.map(x=>x.artifact.filePath);
  const result=await job({action:'photogrammetry',reconstruction:{images,focalPx:c.focalPx}});
  const mesh=await modelArtifact(result.filePath,dir,result);
  delete mesh.studio.units;
  return finish({mesh,report:asReport(pick(result,['registration','inspection','textured','appearance','warnings','elapsedSeconds']))},
   result.textured?'Textured mesh checked against photos.':'Saved geometry only. Texture unavailable. See the report.');
 }
 if(type==='depthShot'){
  const result=await job({action:'parallax',filePath:input('image')?.filePath,reconstruction:{...c,depthPath:input('depth')?.filePath}});
  return finish({video:await buildFileArtifact(result.videoPath,{kind:'video'}),
   depthMap:await buildFileArtifact(result.depthPath,{kind:'image'}),
   blend:await buildFileArtifact(result.blendPath,{kind:'file'}),report:asReport({...result.shot,warnings:result.warnings})});
 }
 if(type==='humanoitCharacter'){
  let filePath,fit;
  const source=c.nativeGlb||c.portableGlb;
  if(source){
    check(!(c.nativeGlb&&c.portableGlb),'Choose only one character source.');
    const files=new Set();
    check(/\.glb$/i.test(source),'Choose a portable GLB export.');
    const {model,binary}=await media(source,files,true);
    check(files.size===1&&model.skins?.length,'Use a self-contained rigged GLB with embedded images.');
    filePath=path.join(dir,randomUUID()+'.glb');
    const details=c.nativeGlb?require('./humanoit').inspectAnimation(model):null;
    await fs.writeFile(filePath,binary,{flag:'wx'});
    fit={source:'portable GLB',meshes:model.meshes.length,images:model.images?.length||0,joints:model.skins[0].joints.length,materials:model.materials?.length||0,...details};
  }else ({filePath,fit}=await require('./humanoit').exportCharacter(dir,c,signal));
  // Validate and bind the original binary. Re-encoding a textured GLB as
  // base64 glTF here would expand it by a third and discard the binary copy.
  const packaged={};
  await require('./characterPackage').prepare({action:'packageCharacter',filePath},{job:packaged,inspectOnly:true});
  const character=await modelArtifact(filePath,dir,packaged);
  if(!packaged.rig?.passed)await accept(character,{studioWarnings:packaged.rig?.warnings||['Review Humanoit deformation.']});
  return finish({character,report:asReport({...character.studio,fit})});
 }
 if(type==='meshInput'){
  const mesh=await modelArtifact(c.filePath,dir);
  return finish({mesh,report:asReport(mesh.studio)});
 }
 if(type==='studioFile')return finish({file:{...input('asset'),kind:'file'}});
 if(['imageTo3D','batchImageTo3D','multiView3D','turntable3D','meshCleanup','characterPreparation'].includes(type)){
  const images=input('images')?.items?.map(x=>x.artifact.filePath);
  async function generate(filePath){
   let args={filePath};
   if(['meshCleanup','imageTo3D','batchImageTo3D'].includes(type))
    args.refine=pick(c,Object.keys(require('../shared/assetRefinement.cjs').defaults));
   if(type==='meshCleanup'){
    Object.assign(args,pick(c,['weld','ratio','normalize','largest']),pick(extra,['smooth','material','color','metalness','roughness']),
      {action:'cleanup',repair:pick(c,['holes','smoothing','uv'])});
   }else if(type==='characterPreparation'){
    check(['packageCharacter','fit','skeleton'].includes(c.method),'Choose packaging, fitting or a skeleton.');
    Object.assign(args,{action:c.method,pose:c.pose},pick(extra,['marks','gap','confirmRepair','avatar','name']));
    if(c.method==='skeleton')args.skeleton={type:c.skeleton,rigid:c.rigid,...pick(extra,['segments','bones','weights'])};
   }else{
    const multi=type==='multiView3D',turn=type==='turntable3D';
    const reconstruction={...pick(c,['isolation','depth','single']),threshold:c.threshold||extra.threshold,engine:multi||turn?'hull':c.engine};
    if(multi)Object.assign(reconstruction,{images,angles:c.angles?.length?c.angles:undefined});
    if(turn)Object.assign(reconstruction,pick(c,['count','start','duration','reverse']));
    Object.assign(args,{action:turn?'turntable':'generate',reconstruction},pick(c,['environment','mode','resolution','bake']),pick(extra,['ratio','weld','normalize','material','color','roughness','metalness']));
   }
   const result=await job(args);
   const model=await modelArtifact(result.filePath,dir,result);
   if(result.partial)model.studio.refinement=pick(result,['partial','failures','selectedStage','finalTriangles','recordPath']);
   const report={...model.studio,...pick(result,['partial','failures','selectedStage','finalTriangles','mesh','preparation','benchmark','bake','warnings','recordPath','rawPath','texturedPath','inspection','stages','highPath','geometryPath','photoPath','detailPath','pbrPath','quadPath','refinement']),...pick(result.rig,['joints','passed','warnings','unweighted','deformations'])};
   if(result.rig&&!result.rig.passed)await accept(model,{studioWarnings:result.rig.warnings||['Review deformation before use.']});
   return {model,report,cutout:result.cutoutPath};
  }
  if(type==='batchImageTo3D'){
   check(images?.length,'Supply an image collection.');
   const models=[],reports=[];
   for(const image of images){
    const {model,report}=await generate(image);
    models.push(model);reports.push(report);
   }
   return finish({models:createArtifactCollection(models,{itemKind:'file'}),report:asReport(reports)},
     reports.some(r=>r.partial)?'Partial refinement. See the batch report for saved stages.':undefined,reports.some(r=>r.partial));
  }
  const {model,report,cutout}=await generate(images?.[0]||input('image')?.filePath||input('video')?.filePath||input('mesh')?.filePath);
  return finish({[type==='characterPreparation'?'character':'mesh']:model,report:asReport(report),
    ...(cutout?{mask:await buildFileArtifact(cutout,{kind:'image'})}:{})},
    report.partial?'Partial refinement. '+report.warnings.join(' ')+' Verified checkpoints: '+report.recordPath:undefined,!!report.partial);
 }
 if(type==='studioScene'){
  if(c.folderPath)return saveScene(await portable(c.folderPath,{mode:'open'},studio));
  const scene=await open(c.projectId);
  check(!c.revision||scene.revision===c.revision,'The chosen Studio revision changed. Check the input.');
  return saveScene(await fork(scene,name));
 }
 let s;
 const source=input('scene');
 if(source){
  const saved=await fs.readJson(source.filePath);
  const scene=await open(saved.projectId);
  check(scene.revision===saved.revision,'The upstream Studio scene changed. Run the input again.');
  s=await fork(scene,name);
 }else if(['studioAssembly','studioPreview'].includes(type)){
  s=await studio({action:'create',name});
 }
 const edit=async operations=>{s=await studio({action:'update',...ref(s),operations});};
 const produce=async (task,settings={},entryId)=>{
  signal?.throwIfAborted();
  const r=await stage.action({action:'production',...ref(s),production:{...settings,task},entryId});
  if(r.revision&&!r.key)s=await open(s.id);
  return r;
 };
 const add=(id,a)=>({op:'add',id,type:a.studio?.rig?'skeleton':'asset',patch:{source:a.filePath,name:id,...(a.studio?.rig?{rig:a.studio.rig,clip:-1}:{})}});
 if(type==='studioAssembly'){
  if(!source)await edit([{op:'scene',patch:{fps:c.fps}}]);
  const assets=['actor','prop','extra'].filter(k=>input(k)).map(k=>add(c[k],input(k)));
  if(assets.length)await edit(assets);
  if(c.steps.length)await produce('set',{steps:c.steps});
  if(c.operations.length)await edit(c.operations);
  const results=[];
  for(const step of c.actions){
   results.push(await produce(step.task,step));
  }
  return saveScene(s,{actions:results});
 }
 if(type==='studioReview'){
  await accept(await file(ref(s),'scene3d'),{studioProjectId:s.id});
  s=await open(s.id);
  check(!s.missing.length,'Relink missing Studio assets before continuing.');
  return saveScene(s);
 }
 if(type==='studioPhysics'){
  check(['rigid','cloth','collisions'].includes(c.task),'Choose a simulation or collision scan.');
  const r=await produce(c.task,{...extra,...pick(c,['id','start','end','floor'])});
  return saveScene(s,r);
 }

 const performance=require('./performanceService');
 async function signature(){
  const actor=s.objects.find(o=>o.id===c.objectId);
  check(actor?.rig,'Choose a mapped character in the scene.');
  const {bones}=await stage.action({action:'rig',...ref(s),objectId:c.objectId,frame:0});
  return createHash('sha256').update(JSON.stringify([s.fps,bones.map(b=>[b.id,b.name,b.parent])])).digest('hex');
 }
 if(type==='bodyMotion'||type==='motionCapture3D'||type==='facialMotion'){
  const rig=await signature();
  const base={objectId:c.objectId,frame:c.start,end:c.end};
  let draft;
  if(type==='bodyMotion'){
   draft=await performance.action({...ref(s),action:'body',...base,body:{...extra,motion:c.motion,backend:c.backend}});
  }else if(type==='motionCapture3D'){
   s=await performance.action({...ref(s),action:'link',filePath:input('video').filePath});
   draft=await performance.action({...ref(s),action:'capture',...base,mode:c.mode,backend:c.backend,body:c.backend==='sam'?{...extra,motion:'capture',smoothing:c.smoothing}:undefined,smoothing:c.smoothing,crop:extra.crop});
  }else{
   check(['speech','expression','blink','gaze'].includes(c.action),'Choose a facial performance.');
   if(c.action==='speech')check(input('audio')||extra.words||extra.phonemes||extra.cues,'Connect audio or supply timed speech.');
   draft=await require('./facialAnimation').action({...extra,...ref(s),action:c.action,...base,weights:c.weights,filePath:input('audio')?.filePath});
  }
  if(draft.engine==='capture'){
   const completed=await require('./motionWorkers').wait(draft,signal,progress);
   draft=await stage.motionDraft({...ref(s),objectId:c.objectId,planId:completed.planId});
  }
  check(draft.plan?.keys?.length,'No usable motion was detected.');
  const {plan,...report}=draft;
  const affinity=type==='bodyMotion'||c.backend==='sam'?{scene:await fs.readJson(source.filePath),actor:c.objectId}:undefined;
  return finish({motion:await file({rig,plan,affinity},'motion'),report:asReport(report)});
 }
 if(type==='applyMotion'||type==='retargetMotion'){
  let result;
  if(type==='applyMotion'){
   const {rig,plan,affinity}=await fs.readJson(input('motion').filePath);
   if(affinity){
     const upstream=await fs.readJson(source.filePath);
     check(affinity.scene.projectId===upstream.projectId&&affinity.scene.revision===upstream.revision&&affinity.actor===c.objectId,'Apply body motion to the same upstream scene, revision and actor.');
   }
   check(rig===await signature(),'Apply the motion to its matching skeleton and frame rate before retargeting.');
   result=await performance.action({...ref(s),action:'direct',objectId:c.objectId,plan});
  }else result=await stage.action({...pick(c,['objectId','sourceId','start','end','at','rootScale','mapping','clip']),...ref(s),action:'transferMotion'});
  return saveScene(await open(s.id),result);
 }
 async function render(options,task='queue'){
  const {key}=await produce(task,options);
  let last='';
  try{
   for(;;){
    const row=await produce('status',{key});
    if(row.status==='completed')return {...row,revision:s.revision};
    check(['queued','running'].includes(row.status),row.message||'The Studio render stopped.');
    const message='Studio '+row.status+' '+(row.progress||0)+' / '+(row.total||'?')+' ('+(row.workerId||key)+')';
    if(last!==message){last=message;progress?.({message});}
    await pause();
   }
  }finally{
   if(signal?.aborted)await stage.action({...ref(s),action:'production',production:{task:'stop',key}}).catch(()=>{});
  }
 }
 async function delivery(row,manifest,format){
  const actual=row.options.format==='still'?'image':row.options.format==='mp4'?'video':'file';
  check(!format||format===actual,'Match the delivery format to the upstream render.');
  return {[actual]:row.filePath?await buildFileArtifact(row.filePath,{kind:actual}):manifest};
 }
 if(type==='studioPreview'||type==='studioRender'){
  if(type==='studioPreview'){
   check(['thumbnail','turntable'].includes(c.mode),'Choose a preview still or turntable.');
   await edit([add('model',input('mesh'))]);
  }
  const quality={...pick(c,['engine','device','textureLimit','lod','denoise','qc','correct','passes']),...pick(extra,['threads','noise','blur','transparent','bounces','subject'])};
  if(type==='studioPreview'&&quality.engine==='auto'){
    delete quality.engine;
    if(quality.device==='cpu')delete quality.device;
  }
  const row=await render({...pick(c,['mode','size','samples','start','end']),quality,name});
  const manifest=await file(row,'renderset');
  return finish({render:manifest,...await delivery(row,manifest)});
 }
 if(type==='renderReview'||type==='renderDelivery'){
  let manifest=input('render'),row=await fs.readJson(manifest.filePath);
  s=await open(row.projectId);
  if(type==='renderDelivery'){
   const outputs=await delivery(row,manifest,c.format);
   if(c.videoProjectId)await produce('deliver',{key:row.key,append:c.append,seconds:c.seconds},c.videoProjectId);
   return finish(outputs);
  }
  check(row.options.mode!=='blend','Review a rendered image or movie.');
  if(c.correct)check(s.revision===row.revision,'The render scene changed. Render a fresh copy before correction.');
  if(c.correct&&row.review?.issues&&row.key){
   const current=await produce('status',{key:row.key});
   check(current.review?.file===row.review.file,'Choose the latest version of this reviewed render.');
   row=await render({key:row.key},'repairFrames');
   manifest=await file(row,'renderset');
  }else if(!row.review){
   check(s.revision===row.revision,'The render scene changed. Render a fresh copy before reviewing.');
   row=await render({...row.options,quality:{...row.options.quality,qc:true,correct:c.correct}});
   manifest=await file(row,'renderset');
  }
  check(row.review?.file,'No review measurements were produced.');
  const measurements=await fs.readJson(row.review.file);
  const flagged=require('./studioQuality').detect(measurements,s.stage?.shots).map(x=>x.frame);
  check(!c.failOnIssues||!flagged.length,'Review flagged frames '+flagged.slice(0,20).join(', ')+'.');
  return finish({render:manifest,report:asReport(row.review),flagged:asReport(flagged)});
 }
 throw Error('Choose a Studio pipeline operation.');
}
module.exports={execute:args=>require('./studioService').withPipelineCopies(()=>execute(args))};
