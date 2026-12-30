const path=require('path'),fs=require('fs-extra');
const {promisify}=require('util');
const exec=promisify(require('child_process').execFile);
const {media}=require('./studioMedia');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const {check}=require('../shared/performance.cjs');
const schema=require('../shared/studioNodes.cjs');
const external=require('./studioExternal');

async function copyImage(source,target){
 check(typeof source==='string'&&/\.(png|jpe?g|webp)$/i.test(source),'Choose a PNG, JPEG or WebP image.');
 const {url}=await media(source);
 check(url,'Choose a local photo.');
 await fs.writeFile(target,Buffer.from(url.split(',')[1],'base64'),{flag:'wx'});
}
async function parallax({args,job,dir,worker,helper,signal,app,py}){
 const type='depthShot',defaults=schema.definitions[type].configDefaults;
 const options=args.reconstruction||{};
 const c={...defaults};
 for(const k of Object.keys(defaults))if(Object.hasOwn(options,k))c[k]=options[k];
 const error=schema.validate({type,config:c});
 if(error)throw Error(error);
 const warnings=[];
 const flat=c.flat,estimate=!flat&&!options.depthPath;
 const linked=await external.resolve('depth').catch(e=>{if(estimate)throw e;});
 const python=linked?.[0]||py('triposr');
 if(!linked)await safe(require('./configService').getAppPaths().toolsRoot,python);
 check(await fs.pathExists(python),'Link Depth Anything or install TripoSR for image processing.');
 const distance=Math.hypot(c.travelX,c.travelY);
 const factor=distance>2?2/distance:1;
 if(distance>2)warnings.push('Camera travel was limited to 2% to reduce exposed edges.');
 if(estimate)warnings.push('Estimated relative depth can misplace edges and transparent surfaces. It does not measure real distances.');
 if(!flat)warnings.push('Hidden areas use nearby colors. Inspect fine outlines before delivery.');
 await copyImage(args.filePath,path.join(dir,'image.png'));
 if(!flat&&!estimate)await copyImage(options.depthPath,path.join(dir,'input.png'));
 const config=path.join(dir,'shot.json');
 const settings={...c,travelX:c.travelX*factor,travelY:c.travelY*factor,estimate};
 await fs.writeJson(config,{...settings,dir,root:linked&&path.dirname(linked[2])});
 job.message=estimate?'Estimating relative depth on CPU':'Preparing camera layers';
 const result=await worker(python,['-I',helper('studio_depth.py'),config],signal);
 if(!flat&&result.planes.length<2)throw Error('Choose a depth map with distinct near and far areas.');
 job.message='Packing the animated Blender scene';
 await fs.writeJson(config,{...settings,dir,...result});
 await worker(app.exe,['-b','--factory-startup','--offline-mode','--disable-autoexec','--python-exit-code','1','-P',helper('studio_depth_scene.py'),'--',config],signal);
 job.message='Encoding camera motion';
 await exec(require('./mediaCompositionService').resolveFfmpegPath(),
  ['-nostdin','-filter_threads','1','-threads','1','-v','error','-framerate',String(c.fps),'-i','frame%04d.png','-c:v','libx264','-threads',String(Math.max(1,require('./workerResources').threads()-2)),'-x264-params','lookahead_threads=1','-pix_fmt','yuv420p','-movflags','+faststart','shot.mp4'],
  {cwd:dir,signal,windowsHide:true,timeout:180000});
 job.shot={...settings,...result};
 job.warnings=warnings;
 return {videoPath:'shot.mp4',blendPath:'shot.blend',depthPath:'depth.png'};
}

async function run(context){
 const {dir,folder,job,signal}=context;
 const files=job.action==='photogrammetry'
  ?await require('./studioPhotogrammetry').reconstruct(context,copyImage):await parallax(context);
 signal.throwIfAborted();
 job.status='publishing';
 const outputs={};
 try{
  await fs.ensureDir(path.dirname(folder));
  await fs.mkdir(folder);
  for(const [key,name] of Object.entries(files)){
   const target=path.join(folder,name);
   await fs.copyFile(path.join(dir,name),target,fs.constants.COPYFILE_EXCL);
   outputs[key]=target;
  }
  Object.assign(job,outputs);
 }catch(error){
  for(const file of Object.values(outputs))await fs.unlink(file).catch(()=>{});
  throw error;
 }
}
module.exports={run};
