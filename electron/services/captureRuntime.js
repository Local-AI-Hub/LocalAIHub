const fs=require('fs-extra'),path=require('path'),os=require('os');
const {randomUUID}=require('crypto');
const {promisify}=require('util');
const exec=promisify(require('child_process').execFile);
const {check}=require('../shared/performance.cjs');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const variants=['lite','full','heavy'];
const filename=id=>['face','hand'].includes(id)?id+'_landmarker':'pose_landmarker_'+id;
const paths=()=>require('./configService').getAppPaths();
const settingsFile=()=>path.join(paths().configRoot,'studio-capture.json');
const root=()=>path.join(paths().runtimesRoot,'mediapipe');
const executable=dir=>path.join(dir,'Scripts','python.exe');
let job={state:'idle'};
function settings(){
  try{return fs.readJsonSync(settingsFile());}
  catch(e){if(e.code==='ENOENT')return {};throw Error('Could not read local capture settings.');}
}
function save(config){
  const tmp=settingsFile()+'.'+randomUUID();
  try{fs.outputJsonSync(tmp,config,{flag:'wx'});fs.renameSync(tmp,settingsFile());}
  finally{fs.removeSync(tmp);}
}
function configure(component,file){
  check(job.state!=='running','Wait for capture setup to finish.');
  check(['body','face','hand','python'].includes(component)&&path.isAbsolute(file)&&!file.startsWith('\\\\')&&
    (component==='python'?path.basename(file).toLowerCase()==='python.exe':path.extname(file).toLowerCase()==='.task'),'Choose a local python.exe or landmarker task.');
  const config=settings();
  if(component==='python'){config.python=file;config.environment='linked';}
  else {config[component]=file;if(component==='body')config.variant='linked';}
  save(config);
  return {configured:component};
}
function resolve(c=settings()){
  const home=process.env.LOCALAIHUB_CAPTURE_HOME||path.join(os.homedir(),'LocalAIHubCapture');
  const options={linked:c.python,managed:c.managed,default:process.env.LOCALAIHUB_CAPTURE_PYTHON||executable(home)};
  for(const name of ['invokeai','forge']){
    if(paths().toolsRoot)options[name]=executable(path.join(paths().toolsRoot,name,'.venv'));
  }
  const environment=c.environment||(c.python?'linked':'default');
  const variant=c.variant||'linked';
  const models=c.models||{};
  return {options,environment,python:options[environment],variant,
    body:variant==='linked'?c.body||process.env.LOCALAIHUB_POSE_TASK||path.join(home,'pose_landmarker_heavy.task'):models[variant],
    hand:c.hand||process.env.LOCALAIHUB_HAND_TASK||path.join(home,'hand_landmarker.task'),
    face:c.face||process.env.LOCALAIHUB_FACE_TASK||path.join(home,'face_landmarker.task')};
}
const probe=`
import json,sys,numpy,mediapipe
from mediapipe.tasks.python import vision,BaseOptions
result=dict(version=mediapipe.__version__,body=False,face=False,hand=False)
for mode,file in json.load(sys.stdin).items():
    if not file: continue
    try:
        face=mode=='face'
        cls=vision.HandLandmarker if mode=='hand' else vision.FaceLandmarker if face else vision.PoseLandmarker
        opts=vision.HandLandmarkerOptions if mode=='hand' else vision.FaceLandmarkerOptions if face else vision.PoseLandmarkerOptions
        with cls.create_from_options(opts(base_options=BaseOptions(model_asset_path=file,delegate=BaseOptions.Delegate.CPU),
            running_mode=vision.RunningMode.VIDEO,**({'output_face_blendshapes':True} if face else {}))) as task:
            result[mode]=True
    except Exception: pass
print(json.dumps(result))
`;
const exists=file=>typeof file==='string'&&fs.existsSync(file);
async function verify(python,body,face,hand,strict=false){
  if(!exists(python))return null;
  try{
    const proc=exec(python,['-I','-c',probe],{windowsHide:true,timeout:45000});
    proc.child.stdin.on('error',()=>{});
    proc.child.stdin.end(JSON.stringify({body:exists(body)?body:null,face:exists(face)?face:null,hand:exists(hand)?hand:null}));
    return JSON.parse((await proc).stdout.trim().split('\n').at(-1));
  }catch(error){if(strict)throw error;return null;}
}
async function inspect(discover){
  const c=settings(),r=resolve(c);
  const environments=[];
  const active=await verify(r.python,r.body,r.face,r.hand);
  for(const [id,file] of Object.entries(r.options)){
    if(!exists(file))continue;
    const result=file===r.python?active:discover?await verify(file):null;
    if(result)environments.push({id,version:result.version});
  }
  return {job,environment:r.environment,variant:r.variant,environments,
    variants:['linked',...variants].filter(variant=>exists(resolve({...c,variant}).body)),
    pythonReady:!!active,bodyReady:!!active?.body,faceReady:!!active?.face,handReady:!!active?.hand,handPresent:exists(r.hand),
    bodyPresent:exists(r.body),facePresent:exists(r.face)};
}
async function download(id,file){
  const name=filename(id);
  const url='https://storage.googleapis.com/mediapipe-models/'+(['face','hand'].includes(id)?id:'pose')+'_landmarker/'+name+'/float16/1/'+name+'.task';
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(180000)});
  if(!response.ok)throw Object.assign(Error('Model download failed.'),{httpStatus:response.status});
  const out=await fs.promises.open(file,'wx');
  try{
    let size=0;
    for await(const bytes of response.body){
      size+=bytes.length;
      check(size<=64000000);
      await out.writeFile(bytes);
    }
    check(size>100000);
  }finally{await out.close();}
}
async function install(action,variant){
  const c=settings(),initial=JSON.stringify(c);
  const dir=path.join(root(),randomUUID());
  await safe(paths().runtimesRoot,dir);
  await fs.ensureDir(dir);
  try{
    if(action!=='models'){
      job.message='Preparing Python 3.11';
      const runtime=await require('./pythonRuntimeService').ensureManagedPythonRuntime({kind:'minor-list',supportedMinors:[11]},
        {toolId:'mediapipe',toolName:'Motion capture',logger:{info:async()=>{},warn:async()=>{},error:async()=>{}}});
      job.message='Creating isolated capture environment';
      const opts={windowsHide:true,timeout:900000,maxBuffer:4000000};
      await exec(runtime.pythonPath||runtime.executable,['-I','-m','venv',dir],opts);
      job.message='Installing MediaPipe and dependencies';
      c.managed=executable(dir);
      await require('./captureDependencies').installDependencies(exec,c.managed,opts);
      c.environment='managed';
    }
    job.message='Verifying MediaPipe dependencies';
    check(await verify(resolve(c).python,null,null,null,true),'Select a working MediaPipe interpreter first.');
    c.models={...c.models};
    for(const id of [variant,'face','hand']){
      job.message='Downloading '+id+' model';
      const file=path.join(dir,filename(id)+'.task');
      await download(id,file);
      if(id==='face'||id==='hand')c[id]=file;
      else {c.models[id]=file;c.variant=id;}
    }
    job.message='Checking all trackers';
    const r=resolve(c),result=await verify(r.python,r.body,r.face,r.hand,true);
    const missing=['body','face','hand'].filter(id=>!result?.[id]);
    if(missing.length){job.message='Loading the '+missing.join(', ')+' tracker models';throw Error('Tracker verification failed.');}
    check(initial===JSON.stringify(settings()),'Local settings changed.');
    save(c);
  }catch(e){await fs.remove(dir).catch(()=>{});throw e;}
}
async function setup({action,variant,environment}){
  if(action==='status')return {job};
  if(action==='discover'||action==='check')return inspect(action==='discover');
  check(job.state!=='running','A capture setup job is already running.');
  if(action==='select'){
    const c=settings(),before=JSON.stringify(c),r=resolve(c);
    if(environment!=null){
      check(Object.hasOwn(r.options,environment)&&exists(r.options[environment]),'Choose a discovered environment.');
      c.environment=environment;
    }
    if(variant!=null){
      check([...variants,'linked'].includes(variant),'Choose a listed model.');
      c.variant=variant;
    }
    const next=resolve(c),result=await verify(next.python,next.body,next.face,next.hand);
    check(result&&(!variant||result.body),'The selected environment or body model could not be verified.');
    check(job.state!=='running'&&before===JSON.stringify(settings()),'Capture settings changed. Refresh and try again.');
    save(c);
    return inspect(false);
  }
  check(['install','repair','models'].includes(action),'Choose a capture setup operation.');
  variant??=action==='repair'&&variants.includes(settings().variant)?settings().variant:'full';
  check(variants.includes(variant),'Choose lite, full or heavy.');
  job={id:randomUUID(),state:'running',message:'Starting capture setup'};
  install(action,variant).then(()=>{job={...job,state:'completed',message:'Body, face and hand capture verified'};},
    error=>{
      const stage=job.message,{explain,diagnostics}=require('./captureDependencies');
      job={...job,state:'failed',stage,diagnostics:diagnostics(error),
        message:stage+' failed. '+explain(error)+' Previous settings were kept.'};
    });
  return {job};
}
module.exports={setup,resolve,configure};

const storageOperations = require('./storageOperations');
storageOperations.watch(() => job.state === 'running');
storageOperations.protect(module.exports, ['setup']);
