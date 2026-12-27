// Optional private fixtures contain saved mesh.ply, dense.mvs and dense/{images,sparse}.
// Only exercise the surface stage. No registration, densification or mesh rebuild.
const path=require('node:path'),fs=require('fs-extra'),assert=require('node:assert/strict');
const {promisify}=require('node:util');
const exec=promisify(require('node:child_process').execFile);
const {finishSurface,command}=require('../electron/services/studioPhotogrammetry');
const {media}=require('../electron/services/studioMedia');
const helper=file=>path.resolve('electron/helpers',file);
async function worker(exe,args,signal){
 const {stdout}=await exec(exe,args,{signal,windowsHide:true,timeout:120000});
 return JSON.parse(stdout.split(/\r?\n/).find(line=>line.startsWith('HUB_RESULT ')).slice(11));
}
async function verify(dir,mode){
 const {BLENDER_EXE:exe,COLMAP_EXE:colmap,TEXTURE_EXE:texture}=process.env;
 const job={registration:{total:10,registered:10}};
 const controller=new AbortController(),signal=controller.signal;
 const run=async(message,file,...args)=>{
  if(file===texture){
   for(const key of ['--global-seam-leveling','--local-seam-leveling']){
    assert(args.includes(key));
    assert.equal(args[args.indexOf(key)+1],'0');
   }
   if(mode==='cancel'){controller.abort();signal.throwIfAborted();}
   if(mode==='missing')return; // A successful process may have written no usable atlas.
   if(mode==='corrupt'){
    await fs.copyFile(path.join(dir,'broken.glb'),path.join(dir,'textured.glb'));
    return;
   }
  }
  return command(file,args,dir,signal,message);
 };
 const context={dir,job,worker,helper,signal,app:{exe},run,colmap,texture,threads:['--max-threads','5']};
 if(mode==='cancel'){
  await assert.rejects(finishSurface(context),{name:'AbortError'});
  assert(!job.inspection);
  return;
 }
 const result=await finishSurface(context);
 const report=await fs.readJson(path.join(dir,result.reportPath));
 const deps=new Set();
 const {model}=await media(path.join(dir,result.filePath),deps);
 assert.equal(deps.size,1);
 assert(report.inspection.faces>0);
 const textured=!['missing','corrupt'].includes(mode);
 assert.equal(report.textured,textured);
 if(textured){
  assert(report.appearance.passed);
  assert(model.images.length);
  if(mode==='dark')assert(report.appearance.views.every(v=>v.meanError<5));
  assert(report.appearance.views.every(v=>v.samples>=64));
 }else{
  assert.equal(result.filePath,'Geometry.glb');
  assert(!model.images?.length);
  assert(report.warnings.some(w=>w.includes('geometry only')));
  if(mode==='corrupt')assert.equal(report.appearance.passed,false);
 }
 console.log(mode,result.filePath,report.inspection.faces,report.appearance?.views.map(v=>v.meanError));
}
(async()=>{
 const [root,...cases]=process.argv.slice(2);
 assert(root&&cases.length,'Provide a private fixture root and case names.');
 for(const mode of cases){
  assert(['p2','temple','dark','missing','corrupt','cancel'].includes(mode));
  const source=path.resolve(root,mode);
  const dir=await fs.mkdtemp(path.join(path.resolve(root),'surface-test-'));
  try{
   for(const name of ['mesh.ply','dense','undist','dense.mvs','broken.glb']){
    const from=path.join(source,name);
    if(await fs.pathExists(from))await fs.copy(from,path.join(dir,name));
   }
   await verify(dir,mode);
  }finally{await fs.remove(dir);}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
