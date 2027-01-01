const {studio}=require('./studioService');
const {library}=require('./studioMedia');
let jobs,last;
function settings(scene,args){
  const mode=args.mode||'still',spin=mode==='turntable',thumbnail=mode==='thumbnail';
  if(!['still','sequence','mp4','thumbnail','turntable','blend'].includes(mode))throw Error('Choose a studio output format.');
  if(!scene.camera&&!spin&&!thumbnail&&mode!=='blend')throw Error('Add an active camera first.');
  if(scene.missing.length)throw Error('Relink missing media before rendering.');
  const start=args.start??0,end=thumbnail||mode==='still'?start:args.end??start+scene.fps*4-1;
  const size=thumbnail?384:args.size??960,samples=args.samples??4;
  if(![start,end,size,samples].every(Number.isInteger)||start<0||end>100000||end<start||end-start>=10000||size<64||size>3840||samples<1||samples>128)
    throw Error('Check frame range, resolution (64 to 3840) and samples (1 to 128).');
  return {quality:require('./studioPipeline').quality(args.quality),mode,start,end,size,samples,fps:scene.fps,format:thumbnail?'still':spin?'mp4':mode};
}
async function action(args){
  if(['clothBake','hairBake'].includes(args.action))return jobs.bake(args);
  if(args.action==='motionQA')return jobs.motion(args);
  const paths=require('./configService').getAppPaths(),editors=require('./editorProjectService');
  if(['mapMotion','transferMotion','mapBlender','applyBlender','extractRig'].includes(args.action)){
    const scene=await studio({action:'open',projectId:args.projectId});
    if(scene.revision!==args.revision)throw Error('Reload the scene before transferring motion.');
    const transfer=require('./studioTransfer');
    if(args.action.endsWith('Motion'))return transfer.transfer(scene,args,studio);
    return transfer.blenderJob(scene,args,jobs,await findBlender());
  }
  async function send(filePath,seconds){
    const video=await editors.open(args.entryId);
    if(video.type!=='sceneEditor')throw Error('Choose a video project.');
    if(seconds)return editors.change({projectId:video.id,revision:video.revision,action:'appendStudioRender',filePath,seconds}).then(v=>({filePath,videoRevision:v.revision}));
    await editors.change({projectId:video.id,revision:video.revision,action:'importMedia',files:[filePath]});
    return {filePath};
  }
  if(args.action==='production')return require('./studioPipeline').production(args,{jobs,paths,studio,settings,findBlender,send});
  if(args.action==='sharePhoto'){
    const result=await editors.sharedPhoto(args);
    return args.entryId?send(result.filePath):result;
  }
  if(['previewContact','shareContact','removeContact'].includes(args.action))return require('./sharedContact').contact(args,studio);
  if(['diagnose','optimize','handoff'].includes(args.action))
    return require('./studioReview').action(args,paths,studio);
  if(args.action==='rig'){
    const scene=await studio({action:'open',projectId:args.projectId});
    return require('./characterService').inspect(scene,args.objectId,args.frame,args.skin);
  }
  if(args.action==='render'){
    const scene=await studio({action:'open',projectId:args.projectId});
    if(scene.revision!==args.revision)throw Error('Reload the scene before rendering.');
    const options=settings(scene,args);
    await require('./studioPipeline').autoPreview(options);
    const blender=await require('./blenderService').discover(paths);
    if(!blender)throw Error('Link Blender from the Library or install it first.');
    const status=jobs.start(blender,{studio:scene,settings:options});
    last={id:status.id,projectId:scene.id,revision:scene.revision};
    return clean(status);
  }
  function clean({selection,...status}){return {...status,projectId:last?.projectId,revision:last?.revision};}
  if(['status','cancel','sendVideo'].includes(args.action)){
    const job=jobs.status();
    if(!last||last.id!==job.id||args.jobId&&args.jobId!==last.id){
      if(args.action==='status')return {status:'idle'};
      throw Error('Select the latest Studio render.');
    }
    if(args.action==='status')return clean(job);
    if(args.jobId!==last.id)throw Error('Choose the current render ID.');
    if(args.action==='cancel'){jobs.cancel(job.id);return clean(jobs.status());}
    if(job.status!=='completed'||!job.filePath||job.settings?.format==='blend')throw Error('Finish a PNG or MP4 render first.');
    return send(job.filePath);
  }
  return library(args,paths,studio,editors);
}
async function findBlender(){
  return require('./blenderService').discover(require('./configService').getAppPaths());
}
async function blenderTool(){
  if(await findBlender())return {id:'blender',name:'Blender',installed:true,status:(jobs?.inUse?.()||jobs?.busy())?'running':'ready',
    capabilities:{operations:['hub_blender','hub_studio_action','hub_worker_jobs'],headless:true}};
}
async function blender(args){
  if(args.action==='motionReport')return jobs.motionPage(args);
  if(['inspectGodot','convertGodot','readPlan'].includes(args.action))return jobs.walk(args);
  if(['clothBake','hairBake'].includes(args.action))return jobs.bake(args);
  if(args.action==='motionQA')return jobs.motion(args);
  const job=jobs.status();
  if(args.action==='status'||args.action==='cancel'){
    if(args.jobId&&args.jobId!==job.id){
      let other;
      try{other=jobs.status(args.jobId);}
      catch(error){
        if(!jobs.action)throw error;
        const saved=await jobs.action({action:'status',jobId:args.jobId});
        if(saved.engine!=='externalRender')throw error;
        other=jobs.status(args.jobId);
      }
      if(other.id!==args.jobId)throw Error('That Blender job is no longer current.');
    }
    if(args.action==='cancel'&&(!args.jobId||!jobs.cancel(args.jobId)))throw Error('Choose a running Blender job.');
    return jobs.status(args.jobId);
  }
  const app=await findBlender();
  if(!app)throw Error('Install or link Blender in the Hub first.');
  if(args.action==='inspect'){
    const file=args.filePath;
    if(!file||!require('path').isAbsolute(file)||/^[\\/]{2}/.test(file)||file.slice(2).includes(':')||!/\.blend$/i.test(file))
      throw Error('Choose an absolute local .blend file.');
    return jobs.start(app,{source:file});
  }
  const {selectionId,scene,camera,start,end,format,draft}=args;
  if(!selectionId||!scene||!camera)throw Error('Inspect the file and select a scene and camera first.');
  return jobs.start(app,{selectionId,scene,camera,start,end,format,draft,queue:args.queue,requestId:args.requestId});
}
module.exports={motionDraft:args=>jobs.motionDraft(args),motion:args=>jobs.motion(args),workerJobs:args=>jobs.action(args),busy:()=>!!jobs?.busy(),settings,action,blender,blenderTool,setJobs:value=>{jobs=value;}};

const storageOperations = require('./storageOperations');
storageOperations.watch(() => jobs?.busy());
storageOperations.protect(module.exports, ['action', 'blender']);
