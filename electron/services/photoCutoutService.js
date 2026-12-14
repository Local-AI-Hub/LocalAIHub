const fs=require('fs-extra');
const os=require('os');
const path=require('path');
const {createHash,randomUUID}=require('crypto');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {runCommand}=require('./commandService');
const {readPlane,hydrate,writeMatte}=require('./photoMatte');
const effects=require('../shared/layerEffects.cjs');
const {point,refine}=require('../shared/cutout.cjs');
const {connected,contrastSubject}=require('../shared/cutoutSelection.cjs');

async function neuralTools(paths){
  const search=[process.env.U2NET_HOME,path.join(os.homedir(),'.u2net'),paths.modelsRoot && path.join(paths.modelsRoot,'cutout')].filter(Boolean);
  let model;
  for(const dir of search)for(const name of ['u2net.onnx','u2netp.onnx']){
    const file=path.join(dir,name);if(!model&&await fs.pathExists(file))model=file;
  }
  if(!model)return null;
  if(paths.runtimesRoot){
    const python=path.join(paths.runtimesRoot,'photo-cutout','Scripts','python.exe');
    if(await fs.pathExists(path.join(paths.runtimesRoot,'photo-cutout','ready.json'))&&await fs.pathExists(python))return {model,python};
  }
  const roots=paths.toolsRoot?[paths.toolsRoot]:[];
  for(const root of roots)for(const id of ['facefusion','forge','invokeai','automatic1111','comfyui','whisper','rvc']){
    for(const env of ['.venv','venv']){
      const base=path.join(root,id,env),python=path.join(base,'Scripts','python.exe'),libs=path.join(base,'Lib','site-packages');
      if(await fs.pathExists(python) && (await Promise.all(['onnxruntime','numpy','PIL'].map(mod=>fs.pathExists(path.join(libs,mod))))).every(Boolean))return {model,python};
    }
  }
  return null;
}
async function generateSubject(image,settings,dir,paths) {
  const {width:w,height:h,pixels}=image;
  const box=settings.box||[[0,0],[1,1]];
  if(!Array.isArray(box)||box.length!==2||!box.every(point))throw Error('Draw an object box inside the image.');
  const left=Math.floor(Math.min(box[0][0],box[1][0])*w),top=Math.floor(Math.min(box[0][1],box[1][1])*h);
  const right=Math.ceil(Math.max(box[0][0],box[1][0])*w),bottom=Math.ceil(Math.max(box[0][1],box[1][1])*h);
  const width=right-left,height=bottom-top;
  if(width<2||height<2)throw Error('Draw a larger box around the object, leaving a little background.');
  const crop=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++)pixels.copy(crop,y*width*4,4*((y+top)*w+left),4*((y+top)*w+right));
  const method=settings.method||'auto';
  if(!['auto','ai','contrast'].includes(method))throw Error('Choose automatic, AI or contrast selection.');
  const runtime=method==='contrast'?null:await neuralTools(paths);
  if(method==='ai'&&!runtime)throw Error('AI selection needs a local u2net.onnx or u2netp.onnx in the Hub models/cutout folder or rembg cache and a Hub tool with ONNX Runtime. Contrast selection works offline without either.');
  let selection,used='Background contrast';
  if(runtime){
    const input=path.join(dir,'subject.rgba'),output=path.join(dir,'subject.gray');
    const helper=path.join(process.resourcesPath||'','helpers','photo_subject.py');
    const script=process.resourcesPath&&await fs.pathExists(helper)?helper:path.join(__dirname,'../helpers/photo_subject.py');
    await fs.writeFile(input,crop);
    await runCommand(runtime.python,['-I',script,runtime.model,input,output,String(width),String(height)],{
      timeoutMs:180000,timeoutMessage:'Subject detection took too long. Try a smaller object box or contrast selection.',
      errorMessage:'The local subject model could not process this image. Check the ONNX runtime or choose contrast selection.'});
    selection=await fs.readFile(output);used='U-2-Net (CPU)';
    if(selection.length!==width*height)throw Error('The subject model returned an incomplete mask.');
  }else selection=contrastSubject(crop,width,height);
  if(!selection.some(v=>v>=128))throw Error('No subject was found. Try another object box or draw a path.');
  const mask=Buffer.alloc(w*h);
  for(let y=0;y<height;y++)mask.set(selection.subarray(y*width,(y+1)*width),(y+top)*w+left);
  return {mask,used};
}
async function applyCutout(doc,recipe,options,paths){
  if(doc.type!=='photoEditor')throw Error('Open a photo project to make a cutout.');
  const {operation,layerId}=options||{};
  const layer=layerId && recipe.strokes.find(s=>s.id===layerId);
  if(layerId && (!layer||layer.shape!=='image'||layer.locked))throw Error('Choose an unlocked image layer.');
  if(!['subject','connected','saveChannel','loadChannel','deleteChannel','importChannel'].includes(operation))throw Error('Choose a cutout operation.');
  const fx=layer?(layer.effects||={}):(recipe.sourceEffects||={});
  const channels=recipe.alphaChannels||[];
  const name=typeof options.name==='string'?options.name.trim():'';
  const named=channels.find(ch=>ch.name.toLowerCase()===name.toLowerCase());
  function apply(mask){
    recipe.selection=mask;fx.mask=structuredClone(mask);
    if(layer)recipe.selectionLayerId=layer.id;else delete recipe.selectionLayerId;
    // A saved alpha channel already contains its refined coverage.
    if(fx.refine)fx.refine={...fx.refine,strength:0};
  }
  if(operation==='deleteChannel'||operation==='loadChannel'){
    if(!named)throw Error('Choose a saved alpha channel.');
    if(operation==='deleteChannel')recipe.alphaChannels=channels.filter(ch=>ch!==named);
    else apply({shape:'matte',filePath:named.filePath});
    return {recipe};
  }
  const creatingChannel=operation==='saveChannel'||operation==='importChannel';
  if(creatingChannel&&(!name||name.length>80||named||channels.length>=64))throw Error('Choose a unique channel name of up to 80 characters. A project can hold 64 channels.');
  const maskToSave=options.from==='selection'?recipe.selection:fx.mask||recipe.selection;
  if(operation==='saveChannel'&&!maskToSave)throw Error('Make a selection before saving an alpha channel.');
  await fs.ensureDir(paths.tempRoot);
  const dir=await fs.mkdtemp(path.join(paths.tempRoot,'photo-cutout-'));
  try{
    const importing=operation==='importChannel';
    const file=importing?effects.selection({shape:'matte',filePath:options.filePath}).filePath:
      await require('./photoProfile').normalized(layer?.filePath||doc.asset.filePath,dir);
    const image=await readPlane(file,dir,importing,operation==='subject'?1280:undefined);
    const {pixels,width,height}=image;
    let mask,used;
    if(importing){
      mask=pixels;
    }else if(operation==='connected'){
      if(!point(options.seed)||!Number.isFinite(options.tolerance)||options.tolerance<0||options.tolerance>1)throw Error('Choose a seed pixel and tolerance from zero to one.');
      mask=connected(pixels,width,height,options.seed,options.tolerance);
    }else if(operation==='subject'){
      ({mask,used}=await generateSubject(image,options,dir,paths));
    }else{
      const selection=await hydrate(maskToSave,dir);
      mask=effects.coverage(selection,width,height,pixels,0);
      if(maskToSave===fx.mask&&fx.refine){
        const radius=require('../shared/cutout.cjs').radiusPixels(fx.refine,width);
        if(radius){
          const original=mask,halo=2*radius+2;
          mask=new Uint8Array(original.length);
          for(let top=0;top<height;top+=128){
            const y0=Math.max(0,top-halo),end=Math.min(height,top+128),y1=Math.min(height,end+halo);
            const strip=original.slice(y0*width,y1*width);
            const rgba=Buffer.from(pixels.subarray(y0*width*4,y1*width*4));
            refine(strip,rgba,width,fx.refine,y0,height);
            mask.set(strip.subarray((top-y0)*width,(end-y0)*width),top*width);
          }
        }
      }
    }
    const root=path.join(paths.projectsRoot,'editor-assets','alpha');
    const hash=createHash('sha256').update(width+'x'+height+'\n').update(mask).digest('hex');
    const target=path.join(root,hash+'.png');
    await assertNoReparsePointTraversal(paths.projectsRoot,target);
    await fs.ensureDir(root);
    if(!await fs.pathExists(target)){
      const tmp=path.join(root,randomUUID()+'.png');
      try{await writeMatte(tmp,mask,width,height,dir);await fs.rename(tmp,target);}
      finally{await fs.remove(tmp);}
    }
    if(creatingChannel)recipe.alphaChannels=[...channels,{name,filePath:target}];
    else apply({shape:'matte',filePath:target});
    return {recipe,used};
  }finally{await fs.remove(dir);}
}
let installing;
async function installBackend(paths){
  if(await neuralTools(paths))return {ready:true};
  const root=path.join(paths.runtimesRoot,'photo-cutout');
  const modelDir=path.join(paths.modelsRoot,'cutout');
  const model=path.join(modelDir,'u2netp.onnx');
  await assertNoReparsePointTraversal(paths.modelsRoot,model);
  await assertNoReparsePointTraversal(paths.runtimesRoot,path.join(root,'Scripts','python.exe'));
  await fs.ensureDir(modelDir);
  if(!await fs.pathExists(model)){
    const tmp=path.join(modelDir,randomUUID()+'.part');
    try{
      const response=await fetch('https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx',{signal:AbortSignal.timeout(120000)});
      if(!response.ok)throw Error('The subject model download is unavailable. Try the installation again later.');
      const bytes=Buffer.from(await response.arrayBuffer());
      if(createHash('sha256').update(bytes).digest('hex')!=='309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8')throw Error('The subject model download did not match its checksum.');
      await fs.writeFile(tmp,bytes);await fs.rename(tmp,model);
    }catch(e){if(e.message==='fetch failed')throw Error('Could not download the subject model. Check the connection and retry.');throw e;}
    finally{await fs.remove(tmp);}
  }
  if(await neuralTools(paths))return {ready:true};
  const runtime=await require('./pythonRuntimeService').ensureManagedPythonRuntime({kind:'minor-list',supportedMinors:[11]},{
    logger:require('./logService').createLogger('photo-cutout-install'),toolId:'photo-cutout',toolName:'Photo subject selection'});
  const python=path.join(root,'Scripts','python.exe');
  await runCommand(runtime.pythonPath,['-m','venv',root],{errorMessage:'Could not prepare the local photo selection environment.'});
  await runCommand(python,['-m','pip','install','--disable-pip-version-check','--only-binary=:all:','onnxruntime==1.20.1','numpy==1.26.4','Pillow==11.3.0'],{
    timeoutMs:600000,errorMessage:'Could not install the CPU image-selection packages. Check the connection and retry.'});
  await runCommand(python,['-I','-c','import numpy, onnxruntime; from PIL import Image'],{errorMessage:'The installed CPU image runtime could not start.'});
  await fs.writeJson(path.join(root,'ready.json'),{version:1});
  return {ready:true};
}
function install(paths){
  if(!installing)installing=installBackend(paths).finally(()=>{installing=null;});
  return installing;
}
module.exports={applyCutout,install};
