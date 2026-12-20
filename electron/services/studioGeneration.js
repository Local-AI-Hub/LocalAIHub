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
let job={status:'idle'},controller;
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
function worker(exe,args,signal,env=process.env){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{env,windowsHide:true,stdio:['ignore','pipe','ignore'],signal});
    const lines=require('readline').createInterface({input:child.stdout});
    let result;
    lines.on('line',line=>{
      if(!signal.aborted&&line.startsWith('HUB_STAGE '))job.message=line.slice(10);
      if(line.startsWith('HUB_RESULT '))try{result=JSON.parse(line.slice(11));}catch{}
    });
    child.on('error',()=>{if(!signal.aborted)reject(Error('Could not start the local 3D worker.'));});
    child.on('close',code=>code===0&&result?resolve(result):reject(Error(job.message+' failed. Check the input, available memory and local dependencies.')));
  });
}
async function work(args,signal){
  await safe(paths().runtimesRoot,root());
  await fs.ensureDir(root());
  const dir=await fs.mkdtemp(path.join(root(),'.work-'));
  try{
    if(args.action==='prepare')return await prepare(dir,signal);
    const {mode='lowVram',resolution=128,ratio=1,weld=.0001,roughness=.65,metalness=0,color='#b1bfcc',largest=false,smooth=true,normalize=true}=args;
    const generate=['generate','imageRig'].includes(args.action);
    const character=args.action==='character';
    const fitting=character||['fit','imageRig','analyze'].includes(args.action);
    const settings=fitting?creator.settings(args):null;
    if(character)check(!settings.gap,'Foot repair applies only to static input meshes.');
    const material=args.material??(generate?'vertex':'preserve');
    check(['lowVram','cpu'].includes(mode)&&[64,96,128,192,256].includes(resolution),'Select CPU or low VRAM and a supported resolution.');
    check(['vertex','preserve','solid'].includes(material)&&/^#[0-9a-f]{6}$/i.test(color)&&[weld,ratio,metalness,roughness].every(n=>Number.isFinite(n)&&n>=0&&n<=1)&&weld<=.05&&ratio>=.05,'Check material, weld distance and reduction settings.');
    const app=await require('./blenderService').discover(paths());
    check(app,'Link Blender before preparing props.');
    const input=character?null:await media(args.filePath);
    const config=path.join(dir,'job.json');
    let source;
    if(character){
      job.message='Preparing isolated MPFB';
      check(await creator.extension(app,dir,signal),'Install MPFB in Blender Extensions first.');
    }else if(generate){
      check(input.url,'Choose a PNG, JPEG or WebP image.');
      job.message='Checking TripoSR weights and runtime';
      const weights=await checkpoint();
      check(weights,'Download the verified TripoSR model first.');
      const env=await inspect(args.environment||'triposr');
      check(env,'Install or repair TripoSR, or choose a compatible environment.');
      check(mode==='cpu'||env.cuda,'CUDA is unavailable. Select CPU mode.');
      const image=path.join(dir,'image'+path.extname(args.filePath));
      await fs.writeFile(image,Buffer.from(input.url.split(',')[1],'base64'));
      source=path.join(dir,'generated.glb');
      await fs.writeJson(config,{source:image,output:source,mode,resolution,weights});
      signal.throwIfAborted();
      job.benchmark=await worker(py(env.id),['-I',helper('studio_tripo.py'),config],signal);
    }else{
      check(input.model&&!input.model.skins?.length&&!input.model.animations?.length,'Choose an unanimated GLB or glTF prop.');
      source=path.join(dir,'input.gltf');
      await fs.writeJson(source,input.model);
    }
    signal.throwIfAborted();
    job.message=fitting?'Preparing character geometry':'Cleaning geometry and preparing Blender materials';
    const output=path.join(dir,'prop.glb');
    if(fitting){
      await fs.writeJson(config,{action:args.action,settings,source,output});
      job.rig=await worker(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helper('studio_character.py'),'--',config],signal,
        {...process.env,BLENDER_USER_RESOURCES:path.join(dir,'user')});
      if(args.action==='analyze')return;
      const {model}=await media(output);
      const solver=require('../shared/character.cjs').create(require('three'),model,0);
      job.map=solver.suggested;
      check(Object.keys(job.map).length>=15,'Generated skeleton is missing required roles.');
    }else{
      await fs.writeJson(config,{source,output,ratio,weld,largest,smooth,normalize,material,roughness,metalness,color});
      job.mesh=await worker(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helper('studio_mesh.py'),'--',config],signal);
      await media(output);
    }
    signal.throwIfAborted();
    job.status='publishing';
    const folder=path.join(paths().runtimesRoot,'pipeline-runs','studio-'+job.id,'outputs');
    await safe(paths().runtimesRoot,folder);
    await fs.ensureDir(folder);
    const file=path.join(folder,(fitting?'Character-':'Prop-')+job.id.slice(0,8)+'.glb');
    if(args.action==='imageRig'){
      const raw=path.join(folder,'Unrigged-'+job.id.slice(0,8)+'.glb');
      await fs.rename(source,raw);
      job.unriggedPath=raw;
    }
    await fs.rename(output,file);
    job.filePath=file;
  }finally{await fs.remove(dir).catch(()=>{});}
}
async function action(args){
  if(['saveCharacter','characters'].includes(args.action))return creator.templates(paths().runtimesRoot,args);
  if(args.action==='discover'){
    const environments=[];
    for(const name of ['triposr','forge']){
      const env=await inspect(name);
      if(env)environments.push(env);
    }
    const app=await require('./blenderService').discover(paths());
    return {environments,modelReady:!!await checkpoint(),blenderReady:!!app,mpfb:await creator.extension(app).catch(()=>null)};
  }
  if(args.jobId)check(args.jobId===job.id,'Choose the current generation job.');
  if(args.action==='status')return {...job};
  if(args.action==='cancel'){
    check(args.jobId&&job.status==='running','Choose a running generation job.');
    controller.abort();job.status='canceling';return {...job};
  }
  if(args.action==='import'){
    check(args.jobId&&job.status==='completed'&&job.filePath,'Complete a prop first.');
    check(!job.rig||job.rig.passed||args.acceptWarnings===true,'Review the rig warnings and explicitly accept them before importing.');
    const patch=job.rig?{name:'Studio character',source:job.filePath,rig:{skin:0,map:job.map},clip:-1}:{name:'Studio prop',source:job.filePath};
    return studio({action:'update',projectId:args.projectId,revision:args.revision,operations:[{op:'add',id:randomUUID(),type:job.rig?'skeleton':'asset',patch}]});
  }
  check(['generate','cleanup','prepare','character','fit','imageRig','analyze'].includes(args.action),'Choose a generation action.');
  check(!['running','publishing','canceling'].includes(job.status),'Finish the current generation job first.');
  if(!['prepare','character'].includes(args.action))check(typeof args.filePath==='string'&&args.filePath,'Choose a local input file.');
  controller=new AbortController();
  const {signal}=controller;
  job={id:randomUUID(),action:args.action,status:'running',message:'Checking local files'};
  const started=Date.now();
  work(args,signal).then(()=>{
    job.status=signal.aborted?'canceled':'completed';
    job.message=signal.aborted?'Canceled':job.filePath?'Saved to Outputs':args.action==='analyze'?'Mesh analysis complete':'Checkpoint verified';
  },err=>{
    job.status=signal.aborted?'canceled':'failed';
    job.message=signal.aborted?'Canceled':err.code||err.name==='TypeError'?'Could not complete this step. Check the connection, files and disk space.':err.message;
  }).finally(()=>{job.elapsedSeconds=(Date.now()-started)/1000;});
  return {...job};
}
module.exports={action};
