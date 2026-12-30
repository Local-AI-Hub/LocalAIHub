const fs=require('fs-extra'),path=require('path');
const {promisify}=require('util');
const exec=promisify(require('child_process').execFile);
const {check}=require('../shared/performance.cjs');
const {media}=require('./studioMedia');
const {segment}=require('./studioReconstruction');

const range=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b;
function settings(h={}){
  check(h&&typeof h==='object'&&!Array.isArray(h),'Choose human capture settings.');
  const {height=1.75,isolation='subject',threshold=isolation==='subject'?.5:.18,hair='auto',
    guides={},landmarks=true,tripo=false,video=false,accessory='none',sleeves='auto',hem='auto',beard='auto',hairColor}=h;
  check(range(height,.9,2.4)&&range(threshold,.01,1)&&['alpha','subject','auto','border'].includes(isolation),
    'Use a height of 0.9 to 2.4 metres and check foreground settings.');
  check(['auto','none','short','full'].includes(beard)&&['auto','none','short','long'].includes(hair)&&['none','glasses'].includes(accessory)&&
    (hairColor===undefined||(typeof hairColor==='string'&&/^#[0-9a-f]{6}$/i.test(hairColor)))&&
    [sleeves,hem].every(x=>['auto','short','long'].includes(x))&&[tripo,video,landmarks].every(x=>typeof x==='boolean'),
    'Check the hair, clothing and capture options.');
  const limits={chin:[.09,.2],shoulder:[.14,.29],hip:[.4,.62],knee:[.65,.84],ankle:[.85,.96],
    shoulderWidth:[.15,.34],armLength:[.23,.43],depthScale:[.7,1.4]};
  check(guides&&typeof guides==='object'&&!Array.isArray(guides)&&Object.entries(guides).every(([k,v])=>
    Object.hasOwn(limits,k)&&range(v,...limits[k])),'Check landmark names and ranges.');
  return {height,isolation,threshold,hair,hairColor,beard,guides,landmarks,tripo,video,accessory,sleeves,hem};
}
async function run({args,spec,job,signal,dir,config,worker,helper,python,app,checkpoint,cuda,output}){
  const h=args.human||{};
  if(spec.isolation==='subject')check(await fs.pathExists(segment),'Set up local U²-Net or choose a transparent or plain-background image.');
  const files={},times=[];
  const local=name=>path.join(dir,name);
  async function still(role,src){
    check(typeof src==='string'&&src.length,'Choose a local photograph.');
    const {url}=await media(src);
    check(url,'Use PNG, JPEG or WebP photographs.');
    files[role]=local('input-'+role+path.extname(src));
    await fs.writeFile(files[role],Buffer.from(url.split(',')[1],'base64'));
  }
  if(spec.video){
    const {count=6,start=0,duration}=h;
    const ref=await require('./performanceService').link(args.filePath);
    check(Number.isInteger(count)&&range(count,2,12)&&range(start,0,ref.duration)&&range(duration,.1,120)&&start+duration<=ref.duration+.001,
      'Sample 2 to 12 frames within a clip of up to 120 seconds.');
    for(let i=0;i<count;i++){
      const file=local('sample'+i+'.png');
      times.push(start+duration*i/count);
      job.message='Reading candidate '+(i+1)+' of '+count;
      await exec(require('./mediaCompositionService').resolveFfmpegPath(),['-v','error','-nostdin','-filter_threads','1','-threads','1','-protocol_whitelist','file',
        '-format_whitelist','mov,matroska,webm,avi','-ss',String(times[i]),'-i',args.filePath,'-frames:v','1','-threads','1','-vf',
        'scale=1536:1536:force_original_aspect_ratio=decrease',file],{signal,windowsHide:true,timeout:45000});
      check(await fs.pathExists(file),'Could not read the selected video range.');
      files['sample'+i]=file;
    }
  }else await still('front',args.filePath);
  for(const role of ['side','back','face'])if(h[role]!=null)await still(role,h[role]);
  const data={...spec,dir,segment,files,times,single:true,engine:'human',output:local('human.glb')};
  const task=async (file,options,exe=python)=>{
    signal.throwIfAborted();
    await fs.writeJson(config,options);
    return worker(exe,['-I',helper(file),config],signal);
  };
  job.capture=await task('studio_views.py',data);
  const runtime=require('./captureRuntime').resolve();
  if(spec.landmarks&&runtime.python&&await fs.pathExists(runtime.python)){
    const models={};
    for(const key of ['body','face'])if(runtime[key]&&await fs.pathExists(runtime[key]))models[key]=runtime[key];
    if(Object.keys(models).length){
      try{
        job.capture.detected=await task('human_landmarks.py',{dir,models,portrait:!!files.face},runtime.python);
      }catch{
        signal.throwIfAborted();
        job.capture.warnings.push('Capture runtime unavailable. Check MediaPipe setup.');
      }
    }
  }
  if(spec.landmarks&&!job.capture.detected?.body)job.capture.warnings.push('Body landmarks unavailable. Check silhouette estimates and adjust guides.');
  if(!job.capture.detected?.face)job.capture.warnings.push('Using estimated facial depth. A frontal close-up and Face Landmarker improve the fit.');
  if(args.action==='human'&&spec.tripo){
    const weights=await checkpoint();
    check(weights,'Prepare the TripoSR checkpoint first or disable depth assistance.');
    check(args.mode==='cpu'||cuda,'Select CPU for TripoSR on this device.');
    data.scan=local('scan.glb');
    job.benchmark=await task('studio_tripo.py',{weights,source:local('front.png'),output:data.scan,mode:args.mode||'lowVram',resolution:args.resolution||128});
  }
  data.review=args.action==='reviewHuman';
  const fit=await task('human_fit.py',data);
  Object.assign(job.capture,fit,{warnings:[...job.capture.warnings,...fit.warnings]});
  if(data.review)return;
  await fs.writeJson(config,data);
  signal.throwIfAborted();
  const tests=await worker(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1',
    '-P',helper('human_skin.py'),'--',config],signal);
  await require('./characterPackage').prepare({action:'packageCharacter',filePath:data.output,name:args.name||'Photo character'},{dir,output,job});
  job.rig.testsPerformed=tests;
  job.rig.warnings.push(...job.capture.warnings,...tests.warnings);
  job.rig.passed=!job.rig.warnings.length;
  const model=await fs.readJson(output);
  model.extras.localAIHubCharacter.human={warnings:job.rig.warnings,measurements:fit.measurements,tests};
  await fs.writeJson(output,model);
}
module.exports={run,settings};
