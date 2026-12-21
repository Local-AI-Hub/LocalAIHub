const path=require('path'),fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {spawn,execFile}=require('child_process');
const {promisify}=require('util');
const {pipeline}=require('stream/promises');
const {check}=require('../shared/performance.cjs');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const {computeFileSha256}=require('./downloadIntegrityService');
const {media}=require('./studioMedia');
const {studio}=require('./studioService');
const digest='429e2c6b22a0923967459de24d67f05962b235f79cde6b032aa7ed2ffcd970ee';
const revision='5b521936b01fbe1890f6f9baed0254ab6351c04a';
const helper=file=>path.join(process.resourcesPath&&require('electron').app?.isPackaged?path.join(process.resourcesPath,'helpers'):path.join(__dirname,'../helpers'),file);
const paths=()=>require('./configService').getAppPaths();
const root=()=>path.join(paths().runtimesRoot,'studio-generation');
const cache=()=>path.join(paths().cacheRoot,'huggingface','hub','models--stabilityai--TripoSR','snapshots',revision,'model.ckpt');
const py=id=>path.join(paths().toolsRoot,id,'.venv','Scripts','python.exe');
let active=false;
function createSession(outputRoot){
let job={status:'idle'},controller;
const completed=new Map();
async function checkpoint(){
  for(const file of [path.join(root(),'model.ckpt'),cache()]){
    if(!await fs.pathExists(file))continue;
    await safe(file===cache()?paths().cacheRoot:paths().runtimesRoot,file);
    if(await computeFileSha256(file)===digest)return file;
  }
}
async function inspect(id){
  if(!['triposr','forge'].includes(id)||!await fs.pathExists(py(id)))return null;
  await safe(paths().toolsRoot,py(id));
  try{
    const code="import json,torch,numpy,trimesh,skimage.measure,PIL;print(json.dumps(dict(torch=torch.__version__,cuda=torch.cuda.is_available(),gpu=torch.cuda.get_device_name() if torch.cuda.is_available() else None)))";
    const {stdout}=await promisify(execFile)(py(id),['-I','-c',code],{windowsHide:true,timeout:45000});
    return {id,...JSON.parse(stdout.trim().split('\n').at(-1))};
  }catch{return null;}
}
async function prepare(dir,signal){
  if(await checkpoint())return;
  job.message='Downloading TripoSR checkpoint (1.68 GB)';
  const url='https://huggingface.co/stabilityai/TripoSR/resolve/'+revision+'/model.ckpt';
  const response=await fetch(url,{signal});
  check(response.ok,'TripoSR download failed. Check your connection.');
  const tmp=path.join(dir,'checkpoint');
  let size=0;
  await pipeline(response.body,async function*(src){
    for await(const chunk of src){
      size+=chunk.length;
      check(size<=1677246742,'Unexpected checkpoint size.');
      job.downloadedBytes=size;
      yield chunk;
    }
  },fs.createWriteStream(tmp,{flags:'wx'}),{signal});
  check(await computeFileSha256(tmp)===digest,'The TripoSR checkpoint checksum did not match.');
  signal.throwIfAborted();
  await fs.rename(tmp,path.join(root(),'model.ckpt'));
}
const creator=require('./characterCreator');
const reconstruction=require('./studioReconstruction');
function worker(exe,args,signal,env=process.env){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{env,windowsHide:true,stdio:['ignore','pipe','ignore'],signal});
    const lines=require('readline').createInterface({input:child.stdout});
    let result,diagnostic;
    lines.on('line',line=>{
      if(!signal.aborted&&line.startsWith('HUB_STAGE '))job.message=line.slice(10);
      if(line.startsWith('HUB_ERROR '))diagnostic=line.slice(10).trim();
      if(line.startsWith('HUB_RESULT '))try{result=JSON.parse(line.slice(11));}catch{}
    });
    child.on('error',()=>{if(!signal.aborted)reject(Error('Could not start the local 3D worker.'));});
    child.on('close',code=>code===0&&result?resolve(result):reject(Error(diagnostic||job.message+' failed. Check the input, available memory and local dependencies.')));
  });
}
async function work(args,signal){
  await safe(paths().runtimesRoot,root());
  await fs.ensureDir(root());
  const dir=await fs.mkdtemp(path.join(root(),'.work-'));
  try{
    if(args.action==='prepare')return await prepare(dir,signal);
    const {mode='lowVram',resolution=128,ratio=1,weld=.0001,roughness=.65,metalness=0,color='#b1bfcc',largest=false,smooth=true,normalize=true}=args;
    const avatar=['avatar','packageCharacter','openPackage'].includes(args.action);
    const generate=['generate','imageRig','turntable'].includes(args.action);
    const procedural=args.action==='skeleton';
    const character=args.action==='character';
    const fitting=character||['fit','imageRig','analyze'].includes(args.action);
    const settings=fitting?creator.settings(args):null;
    if(character)check(!settings.gap,'Foot repair applies only to static input meshes.');
    const material=args.material??(generate?'vertex':'preserve');
    check(['lowVram','cpu'].includes(mode)&&[64,96,128,192,256].includes(resolution),'Select CPU or low VRAM and a supported resolution.');
    check(['vertex','preserve','solid'].includes(material)&&/^#[0-9a-f]{6}$/i.test(color)&&[weld,ratio,metalness,roughness].every(n=>Number.isFinite(n)&&n>=0&&n<=1)&&weld<=.05&&ratio>=.05,'Check material, weld distance and reduction settings.');
    const needsBlender=!avatar||args.action==='avatar'||args.avatar?.garment;
    const app=needsBlender?await require('./blenderService').discover(paths()):null;
    check(!needsBlender||app,'Link Blender before preparing props.');
    const input=avatar||character||generate?null:await media(args.filePath);
    const config=path.join(dir,'job.json');
    let source;
    if(args.action==='openPackage'){
      check(!args.avatar&&!args.objectId&&!args.name,'Open the saved package before editing it.');
    }
    if(avatar){
      job.message='Preparing character package';
    }else if(character){
      job.message='Preparing isolated MPFB';
      check(await creator.extension(app,dir,signal),'Install MPFB in Blender Extensions first.');
    }else if(generate){
      const env=await inspect(args.environment||'triposr');
      check(env,'Install or repair TripoSR, or choose a compatible environment.');
      source=path.join(dir,'generated.glb');
      const image=await reconstruction.run({args,dir,config,source,signal,job,worker,helper,python:py(env.id)});
      if(job.preparation.engine==='triposr'){
        job.message='Checking TripoSR weights and runtime';
        const weights=await checkpoint();
        check(weights,'Download the verified TripoSR model first.');
        check(mode==='cpu'||env.cuda,'CUDA is unavailable. Select CPU mode.');
        await fs.writeJson(config,{source:image,output:source,mode,resolution,weights});
        signal.throwIfAborted();
        job.benchmark=await worker(py(env.id),['-I',helper('studio_tripo.py'),config],signal);
      }
    }else{
      check(input.model&&!input.model.skins?.length&&!input.model.animations?.length&&!input.model.meshes?.some(m=>m.primitives?.some(p=>p.targets?.length)),'Choose a static GLB or glTF without skinning, animations or morph targets.');
      source=path.join(dir,'input.gltf');
      await fs.writeJson(source,input.model);
    }
    signal.throwIfAborted();
    job.message=avatar?'Preparing character package':procedural?'Calculating skin weights':fitting?'Preparing character geometry':'Cleaning geometry and preparing Blender materials';
    const output=path.join(dir,avatar?'Character.gltf':'prop.glb');
    if(avatar){
      await require('./characterPackage').prepare(args,{job,dir,output,run:async data=>{
        await fs.writeJson(config,data);
        return worker(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helper('studio_avatar.py'),'--',config],signal);
      }});
    }else if(procedural){
      const spec=require('./studioSkeleton').settings(args.skeleton);
      await fs.writeJson(config,{source,output,spec});
      job.rig=await worker(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helper('studio_skeleton.py'),'--',config],signal);
      const {model}=await media(output);
      const solver=require('../shared/character.cjs').create(require('three'),model,0);
      job.map=solver.suggested;
      job.rig.bones=solver.bones;
    }else if(fitting){
      await fs.writeJson(config,{action:args.action,settings,source,output});
      job.rig=await worker(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helper('studio_character.py'),'--',config],signal,
        {...process.env,BLENDER_USER_RESOURCES:path.join(dir,'user')});
      if(args.action==='analyze')return;
      const {model}=await media(output);
      const solver=require('../shared/character.cjs').create(require('three'),model,0);
      job.map=solver.suggested;
      check(Object.keys(job.map).length>=15,'Generated skeleton is missing required roles.');
    }else{
      await fs.writeJson(config,{source,output,ratio,weld,largest,smooth,normalize,material,roughness,metalness,color,repair:require('./studioSkeleton').repair(args.repair)});
      job.mesh=await worker(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helper('studio_mesh.py'),'--',config],signal);
      await media(output);
    }
    signal.throwIfAborted();
    if(args.action==='openPackage'){job.filePath=args.filePath;return;}
    job.status='publishing';
    const folder=outputRoot?path.join(outputRoot,job.id):path.join(paths().runtimesRoot,'pipeline-runs','studio-'+job.id,'outputs');
    await safe(outputRoot||paths().runtimesRoot,folder);
    await fs.ensureDir(folder);
    const file=path.join(folder,avatar?'Character.gltf':(fitting||procedural?'Character-':'Prop-')+job.id.slice(0,8)+'.glb');
    if(args.action==='imageRig'){
      const raw=path.join(folder,'Unrigged-'+job.id.slice(0,8)+'.glb');
      await fs.rename(source,raw);
      job.unriggedPath=raw;
    }
    if(generate){
      job.cutoutPath=path.join(folder,'Subject-'+job.id.slice(0,8)+'.png');
      await fs.rename(path.join(dir,'cutout.png'),job.cutoutPath);
    }
    await fs.rename(output,file);
    job.filePath=file;
    if(avatar)await fs.writeJson(path.join(folder,'character.json'),{name:job.avatar.name,created:Date.now()});
  }finally{await fs.remove(dir).catch(()=>{});}
}
async function action(args){
  if(args.action==='packages')return require('./characterPackage').catalog(paths().runtimesRoot);
  if(['saveCharacter','characters'].includes(args.action))return creator.templates(paths().runtimesRoot,args);
  if(args.action==='discover'){
    const environments=[];
    for(const name of ['triposr','forge']){
      const env=await inspect(name);
      if(env)environments.push(env);
    }
    const app=await require('./blenderService').discover(paths());
    return {engines:reconstruction.engines,subjectReady:await fs.pathExists(reconstruction.segment),environments,modelReady:!!await checkpoint(),blenderReady:!!app,mpfb:await creator.extension(app).catch(()=>null)};
  }
  const selected=args.jobId&&args.jobId!==job.id?completed.get(args.jobId):job;
  check(selected,'Choose a recent generation job or reopen the file from Outputs.');
  if(args.action==='status')return {...selected};
  if(args.action==='cancel'){
    check(args.jobId&&selected===job&&job.status==='running','Choose a running generation job.');
    controller.abort();job.status='canceling';return {...job};
  }
  if(args.action==='import'){
    const job=selected;
    check(args.jobId&&job.status==='completed'&&job.filePath,'Complete a prop first.');
    check(!job.rig||job.rig.passed||args.acceptWarnings===true,'Review the rig warnings and explicitly accept them before importing.');
    const patch=job.rig?{name:job.avatar?.name||'Studio character',source:job.filePath,rig:job.profile||{skin:0,map:job.map},clip:-1}:{name:'Studio prop',source:job.filePath};
    return studio({action:'update',projectId:args.projectId,revision:args.revision,operations:[{op:'add',id:randomUUID(),type:job.rig?'skeleton':'asset',patch}]});
  }
  check(['generate','cleanup','prepare','character','fit','imageRig','analyze','turntable','skeleton','avatar','packageCharacter','openPackage'].includes(args.action),'Choose a generation action.');
  check(!['running','publishing','canceling'].includes(job.status),'Finish the current generation job first.');
  if(!['prepare','character','avatar'].includes(args.action)&&!(args.action==='packageCharacter'&&args.objectId))check(typeof args.filePath==='string'&&args.filePath,'Choose a local input file.');
  check(!active&&!require('./studioActions').busy()&&!require('./studioDynamics').busy(),'Wait for the current Studio job to finish.');
  if(!outputRoot&&job.status==='completed'&&job.filePath){
    completed.set(job.id,job);
    if(completed.size>10)completed.delete(completed.keys().next().value);
  }
  active=true;
  controller=new AbortController();
  const {signal}=controller;
  job={id:randomUUID(),action:args.action,status:'running',message:'Checking local files'};
  const started=Date.now();
  work(args,signal).then(()=>{
    job.status=signal.aborted?'canceled':'completed';
    job.message=signal.aborted?'Canceled':args.action==='openPackage'?'Package ready':job.filePath?'Saved to Outputs':args.action==='analyze'?'Mesh analysis complete':'Checkpoint verified';
  },err=>{
    job.status=signal.aborted?'canceled':'failed';
    job.message=signal.aborted?'Canceled':err.code||err.name==='TypeError'?'Could not complete this step. Check the connection, files and disk space.':err.message;
  }).finally(()=>{active=false;job.elapsedSeconds=(Date.now()-started)/1000;});
  return {...job};
}
return action;
}
const action=createSession();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function generateForRun(args,dir,signal,progress){
  check(['generate','cleanup','turntable','fit','skeleton','packageCharacter'].includes(args.action),'Choose a local mesh operation.');
  while(active||require('./studioActions').busy()||require('./studioDynamics').busy()){
    signal?.throwIfAborted();await delay(250);
  }
  signal?.throwIfAborted();
  const call=createSession(dir);
  let result=await call(args),last;
  while(['running','publishing','canceling'].includes(result.status)){
    if(signal?.aborted&&result.status==='running')await call({action:'cancel',jobId:result.id}).catch(()=>{});
    if(last!==result.message){last=result.message;progress?.({message:last});}
    await delay(200);
    result=await call({action:'status',jobId:result.id});
  }
  signal?.throwIfAborted();
  check(result.status==='completed',result.message);
  return result;
}
module.exports={action,generateForRun,busy:()=>active};
