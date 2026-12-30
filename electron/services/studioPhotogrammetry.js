// External CPU tools only. Never open an existing database or accept a user command.
const fs=require('fs-extra'),path=require('path');
const {execFile}=require('child_process');
const {check}=require('../shared/performance.cjs');
const {media}=require('./studioMedia');
const resources=require('./workerResources');
const external=require('./studioExternal');

function command(exe,args,dir,signal,message){
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  // Wait for process exit before disposing the working directory on Windows.
  let failed=false;
  const child=execFile(exe,args,{cwd:dir,windowsHide:true,maxBuffer:8*1024*1024,
    env:resources.env({...process.env,CUDA_VISIBLE_DEVICES:'-1'})},
    (err,out,log)=>{
     failed=!!err;
     if(!err)resolve(out+'\n'+log);
    });
  resources.monitor(child,signal,30*60*1000);
  child.once('close',code=>{
    if(failed||code!==0||signal.aborted)reject(Error(message+' failed. Check the photos, local installation and free disk space.'));
  });
 });
}
function registration(log,total){
 const registered=Number(/Registered images:\s*(\d+)/i.exec(log)?.[1]);
 const errorPx=Number(/Mean reprojection error:\s*([\d.e+-]+)px/i.exec(log)?.[1]);
 const sparsePoints=Number(/Points:\s*(\d+)/i.exec(log)?.[1]);
 check(registered>=Math.max(6,Math.ceil(.8*total))&&registered<=total&&sparsePoints>=100&&errorPx<=2,
  'Too few reliable camera matches. Use overlapping, sharp photos of a rigid textured subject with the same lens.');
 return {total,registered,errorPx,sparsePoints};
}
// OpenMVS 2.4 writes external PNGs even when the container is GLB.
// media() has validated the dependencies and resolved them to data URIs.
// Keep positions, triangle indices and UVs byte-for-byte.
async function embedTextures(source,target){
 const {model}=await media(source);
 check(model.buffers?.length===1&&model.images?.length,'No textured surface was produced.');
 const parts=[];
 let size=0;
 function append(uri){
  const bytes=Buffer.from(uri.split(',')[1],'base64'),offset=size;
  const pad=Buffer.alloc((4-bytes.length%4)%4);
  parts.push(bytes,pad);
  size+=bytes.length+pad.length;
  return {buffer:0,byteOffset:offset,byteLength:bytes.length};
 }
 append(model.buffers[0].uri);
 for(const image of model.images)if(image.uri){
  image.mimeType=image.uri.slice(5,image.uri.indexOf(';'));
  image.bufferView=model.bufferViews.push(append(image.uri))-1;
  delete image.uri;
 }
 model.buffers=[{byteLength:size}];
 const json=Buffer.from(JSON.stringify(model));
 const length=json.length+(4-json.length%4)%4;
 const header=Buffer.alloc(20),bin=Buffer.alloc(8);
 header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+length+size,8);
 header.writeUInt32LE(length,12);header.write('JSON',16);
 bin.writeUInt32LE(size);bin.write('BIN',4);
 await fs.writeFile(target,Buffer.concat([header,json,Buffer.alloc(length-json.length,32),bin,...parts]),{flag:'wx'});
}
async function reconstruct({args,job,dir,worker,helper,signal,app},copyImage){
 const {images,focalPx=0}=args.reconstruction||{};
 check(Array.isArray(images)&&images.length>=8&&images.length<=48&&images.every(x=>typeof x==='string')&&
  new Set(images.map(x=>path.resolve(x).toLowerCase())).size===images.length,'Choose 8 to 48 different photos.');
 check(Number.isFinite(focalPx)&&focalPx>=0&&focalPx<=100000,'Enter a focal length in pixels or zero to estimate it.');
 const [colmap]=await external.resolve('colmap');
 const [convert,densify,mesh,texture]=await external.resolve('openmvs');
 const disk=await fs.statfs(dir);
 check(disk.bavail*disk.bsize>4*1024**3,'Free at least 4 GB for temporary photo reconstruction files.');
 const stageSeconds={};
 const run=async(message,exe,...args)=>{
  job.message=message;
  const start=Date.now();
  const result=await command(exe,args,dir,signal,message);
  if(exe!==probe)stageSeconds[message]=(Date.now()-start)/1000;
  return result;
 };
 const photos=path.join(dir,'images');
 await fs.mkdir(photos);
 await fs.mkdir(path.join(dir,'sparse'));
 let width,height;
 const probe=require('./mediaCompositionService').resolveFfprobePath();
 for(const [i,src] of images.entries()){
  signal.throwIfAborted();
  check(/\.(png|jpe?g)$/i.test(src),'Choose JPEG or PNG photos.');
  const target=path.join(photos,String(i).padStart(3,'0')+path.extname(src).toLowerCase());
  await copyImage(src,target);
  const output=await run('Checking photo '+(i+1),probe,'-v','error','-protocol_whitelist','file','-f','image2','-pattern_type','none','-show_entries','stream=width,height','-of','csv=p=0',target);
  const [w,h]=output.trim().split(',').map(Number);
  if(!i){width=w;height=h;}
  check(width===w&&height===h&&Math.min(w,h)>=256&&Math.max(w,h)<=4096,'Use matching photos from 256 to 4096 pixels per side.');
 }
 const db=['--database_path','data.db'],input=['--image_path','images'];
 const camera=focalPx?['--ImageReader.camera_model','PINHOLE','--ImageReader.camera_params',[focalPx,focalPx,width/2,height/2].join(',')]:['--ImageReader.camera_model','SIMPLE_RADIAL'];
 await run('Finding photo features',colmap,'feature_extractor',...db,...input,'--ImageReader.single_camera','1',...camera,
  '--FeatureExtraction.use_gpu','0','--FeatureExtraction.num_threads',String(resources.threads()),'--SiftExtraction.max_num_features','2500');
 await run('Matching photos',colmap,'exhaustive_matcher',...db,'--FeatureMatching.use_gpu','0','--FeatureMatching.num_threads',String(resources.threads()));
 await run('Registering cameras',colmap,'mapper',...db,...input,'--output_path','sparse','--Mapper.num_threads',String(resources.threads()),
  ...(focalPx?['--Mapper.ba_refine_focal_length','0','--Mapper.ba_refine_extra_params','0']:[]));
 check(await fs.pathExists(path.join(dir,'sparse/0/images.bin')),'No camera set matched. Increase overlap and avoid reflections.');
 const log=await run('Measuring camera alignment',colmap,'model_analyzer','--path','sparse/0');
 const stats=registration(log,images.length);
 job.registration={...stats,focalPx,width,height,stageSeconds};
 await run('Undistorting photos',colmap,'image_undistorter',...input,'--input_path','sparse/0','--output_path','dense','--output_type','COLMAP','--max_image_size','1024');
 const threads=['--max-threads',String(resources.threads())];
 await run('Converting calibrated cameras',convert,...threads,'-i','dense','-o','scene.mvs');
 await run('Fusing dense depth maps on CPU',densify,...threads,'-i','scene.mvs','-o','dense.mvs','--resolution-level','0','--number-views','4');
 const cloud=await fs.open(path.join(dir,'dense.ply'),'r').catch(()=>null);
 check(cloud,'Dense fusion produced no surface samples.');
 try{
  const header=Buffer.alloc(4096);
  await fs.read(cloud,header,0,header.length,0);
  const count=Number(/element vertex (\d+)/.exec(header.toString('ascii'))?.[1]);
  check(count>0,'No dense points survived fusion. Improve lighting and camera overlap.');
  job.registration.densePoints=count;
 }finally{await fs.close(cloud);}
 await run('Reconstructing triangles',mesh,...threads,'-i','dense.mvs','-o','mesh.mvs');
 return finishSurface({job,dir,worker,helper,signal,app,run,colmap,texture,threads});
}

async function finishSurface({job,dir,worker,helper,signal,app,run,colmap,texture,threads}){
 const config=path.join(dir,'inspect.json');
 const inspect=async settings=>{
  signal.throwIfAborted();
  await fs.writeJson(config,{...settings,inspect:true});
  return worker(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helper('studio_mesh.py'),'--',config],signal);
 };
 const stats=job.registration;
 let filePath='Reconstruction.glb';
 job.warnings=['Camera scale and orientation are relative. Check the background and unseen surfaces.'];
 let reason='Texture creation failed.';
 try{
  // OpenMVS 2.4 can turn even well-exposed patches black with either leveling pass.
  await run('Building the texture atlas',texture,...threads,'-i','dense.mvs','-m','mesh.ply','-o','textured.mvs','--export-type','glb','--resolution-level','0',
   '--global-seam-leveling','0','--local-seam-leveling','0');
  const source=path.join(dir,filePath);
  reason='A complete embedded texture could not be read.';
  await embedTextures(path.join(dir,'textured.glb'),source);
  const dependencies=new Set();
  const {model}=await media(source,dependencies);
  check(dependencies.size===1&&model?.images?.length&&model.meshes?.length&&model.meshes.every(m=>m.primitives.every(p=>
   (p.mode??4)===4&&p.attributes?.TEXCOORD_0!=null&&model.materials?.[p.material]?.pbrMetallicRoughness?.baseColorTexture)),reason);
  reason='The texture could not be checked against the photographs.';
  await run('Reading the registered cameras',colmap,'model_converter','--input_path','dense/sparse','--output_path','dense','--output_type','TXT');
  job.message='Comparing visible surface colors with the input photos';
  const {appearance,...inspection}=await inspect({source,photoCheck:path.join(dir,'dense')});
  job.appearance=appearance;
  if(appearance?.views?.length>=3)reason='The texture failed the color comparison with the input photos.';
  check(appearance?.passed&&inspection.faces>0,reason);
  job.inspection=inspection;
  job.textured=true;
 }catch(error){
  signal.throwIfAborted();
  filePath='Geometry.glb';
  const output=path.join(dir,filePath);
  job.message='Keeping the reconstructed geometry without a texture';
  job.inspection=await inspect({source:path.join(dir,'mesh.ply'),geometryOnly:true,output});
  const {model}=await media(output);
  check(model?.meshes?.length,'The reconstructed surface could not be opened.');
  job.textured=false;
  job.warnings.push(reason+' Saved geometry only. No texture was applied.');
 }
 const {faces,components,boundary,nonManifold,collapsedUV}=job.inspection;
 check(faces>0,'No triangles were reconstructed.');
 if(components>1||boundary||nonManifold||collapsedUV)job.warnings.push('Review mesh quality. Parts '+components+', '+boundary+' boundary edges, '+nonManifold+' non-manifold edges and '+collapsedUV+' collapsed UV triangles.');
 if(stats.registered<stats.total)job.warnings.push('Some cameras did not register and were excluded.');
 await fs.writeJson(path.join(dir,'reconstruction.json'),{...job.registration,textured:job.textured,appearance:job.appearance,inspection:job.inspection,warnings:job.warnings});
 return {filePath,reportPath:'reconstruction.json'};
}
module.exports={finishSurface,embedTextures,reconstruct,registration,command};
