const fs=require('fs-extra');
const path=require('path');
const {randomUUID,createHash}=require('crypto');
const {spawn}=require('child_process');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {fits}=require('../shared/photoLimits.cjs');

const extensions='3fr arw cr2 cr3 crw dcr dng erf fff iiq kdc mef mos mrw nef nrw orf pef raf raw rw2 rwl sr2 srf srw x3f'.split(' ');
const missing='Open Store → darktable. Install the Windows desktop app or link its bin folder containing darktable.exe and darktable-cli.exe.';
const local=f=>typeof f==='string'&&/^[a-z]:[\\/]/i.test(f)&&!f.slice(2).includes(':');
const config=paths=>path.join(paths.configRoot,'camera-darktable.json');
async function binaries(dir){
  if(!local(dir))return null;
  for(const bin of [dir,path.join(dir,'bin')]){
    const gui=path.join(bin,'darktable.exe'),cli=path.join(bin,'darktable-cli.exe');
    if((await fs.stat(gui).catch(()=>null))?.isFile()&&(await fs.stat(cli).catch(()=>null))?.isFile())return {bin,gui,cli};
  }
  return null;
}
async function disconnect(paths){
  const tools=await discover(paths);
  await fs.outputJson(config(paths),{bin:tools?.bin,disconnected:true});
}
async function discover(paths,selected,{reconnect=false}={}){
  if(selected){
    const tools=await binaries(selected);
    if(!tools)throw Error(missing);
    await fs.outputJson(config(paths),{bin:tools.bin});
    return tools;
  }
  const saved=await fs.readJson(config(paths)).catch(()=>null);
  if(saved?.disconnected&&!reconnect)return null;
  for(const folder of [saved?.bin,paths.toolsRoot&&path.join(paths.toolsRoot,"darktable","app"),process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,"Programs","darktable"),...[process.env.ProgramW6432,process.env.ProgramFiles].filter(Boolean).map(d=>path.join(d,'darktable'))]){
    const found=await binaries(folder);
    if(found)return saved?.disconnected?discover(paths,found.bin):found;
  }
  return null;
}
async function launch(paths,file){
  const tools=await discover(paths);
  if(!tools)throw Error(missing);
  if(file)await check(file,false);
  await new Promise((resolve,reject)=>{
    const child=spawn(tools.gui,file?[file]:[],{cwd:tools.bin,detached:true,stdio:'ignore'});
    child.once('error',()=>reject(Error('Could not start darktable. Check its installation in Store.')));
    child.once('spawn',()=>{child.unref();resolve();});
  });
}
async function check(file,xmp){
  if(!local(file)||!(xmp?/\.xmp$/i.test(file):extensions.includes(path.extname(file).slice(1).toLowerCase())))
    throw Error(xmp?'Choose a local darktable XMP sidecar.':'Choose a local camera RAW file.');
  const stat=await fs.stat(file).catch(()=>null);
  if(!stat?.isFile()||!stat.size||stat.size>(xmp?32:1024)*1024**2)
    throw Error(xmp?'Locate the saved XMP sidecar (up to 32 MB).':'Locate the original RAW file (up to 1 GB).');
}
async function hash(file){
  const digest=createHash('sha256');
  for await(const chunk of fs.createReadStream(file))digest.update(chunk);
  return digest.digest('hex');
}
function plan(doc,args){
  if(doc.type!=='photoEditor')throw Error('Choose a photo project.');
  const previous=args.versionId?doc.cameraVersions?.find(v=>v.id===args.versionId):null;
  if(args.versionId&&!previous)throw Error('Choose a saved camera version in this project.');
  const layerId=args.layerId||previous?.layerId||(doc.blankCanvas?doc.layers[0].id:randomUUID());
  const layer=doc.layers.find(l=>l.id===layerId);
  if((previous||args.layerId)&&!layer)throw Error('The placement was removed. Choose a current image layer.');
  if(layer?.locked)throw Error('Unlock the placed image before updating it.');
  if(layer&&layer!==doc.layers[0]&&layer.shape!=='image')throw Error('Choose an image layer for the developed photo.');
  return {previous,layerId,original:previous?.original||args.filePath};
}
async function develop(paths,plan,args,signal,progress,deps={}){
  const {original,previous,layerId}=plan;
  const tools=await (deps.discover||discover)(paths);
  if(!tools)throw Error(missing);
  await check(original,false);
  let sidecar=args.sidecarPath||previous?.sidecarPath;
  if(args.useCurrent||(!sidecar&&!previous&&await fs.pathExists(original+'.xmp')))sidecar=original+'.xmp';
  if(sidecar)await check(sidecar,true);
  signal.throwIfAborted();
  const id=randomUUID(),dir=path.join(paths.projectsRoot,'editor-assets','camera',id);
  await assertNoReparsePointTraversal(paths.projectsRoot,dir);
  await fs.ensureDir(dir);
  const copy=path.join(dir,'input'+path.extname(original)),settings=path.join(dir,'settings.xmp');
  const tiff=path.join(dir,'master.tif'),filePath=path.join(dir,'developed.png');
  try{
    progress('Copying camera input');
    await fs.copyFile(original,copy);
    const sha256=await hash(copy);
    if(previous&&sha256!==previous.sha256)throw Error('The RAW file changed. Import it as a new camera photo to preserve the previous versions.');
    if(sidecar){
      await fs.copyFile(sidecar,settings);
      if(sidecar===previous?.sidecarPath&&previous.settingsHash&&await hash(settings)!==previous.settingsHash)
        throw Error('The saved settings changed. Select a new XMP or restore an earlier development.');
      const xml=await fs.readFile(settings,'utf8');
      const parser=require('sax').parser(true);
      parser.ondoctype=()=>{throw Error();};
      try{parser.write(xml).close();}
      catch{throw Error('The XMP is incomplete or invalid. Save it again in darktable.');}
      if(!xml.includes('darktable:'))throw Error('Choose an XMP saved by darktable with the development history.');
    }
    signal.throwIfAborted();
    const options=['--hq','1','--upscale','0','--apply-custom-presets','0','--icc-type','sRGB',
      '--core','--disable-opencl','--conf','plugins/imageio/format/tiff/bpp=16','--conf','plugins/imageio/format/tiff/compress=0'];
    progress('Developing 16-bit sRGB TIFF in darktable');
    // darktable treats the output path as a template with backslash escapes.
    // Keep the process in this version's folder so any relative writes stay local.
    const output=tiff.replaceAll('\\','/');
    await (deps.run||runCommand)(tools.cli,[copy,...(sidecar?[settings]:[]),output,...options],
      {signal,cwd:dir,outputTailLimit:32768,timeoutMs:600000,timeoutMessage:'darktable timed out. Close other photo jobs and retry.',
       errorMessage:'darktable could not develop this RAW. Check camera support and the XMP history in darktable.'});
    signal.throwIfAborted();
    if(!await fs.pathExists(tiff)&&await fs.pathExists(tiff+'f'))await fs.rename(tiff+'f',tiff);
    progress('Checking precision and preparing the Hub image');
    const info=await runCommand(resolveFfprobePath(),['-v','error','-show_entries','stream=width,height,pix_fmt','-of','json',tiff],
      {signal,errorMessage:'darktable did not return a readable TIFF. Check its export settings.'});
    const image=JSON.parse(info.stdout).streams[0];
    if(!image||!['rgb48le','rgb48be','rgba64le','rgba64be','gbrp16le','gbrp16be'].includes(image.pix_fmt))throw Error('Expected a 16-bit RGB TIFF from darktable. Check the installed version.');
    if(!fits(image.width,image.height))throw Error('Crop in darktable to 50.3 megapixels and 16,384 pixels per side or less.');
    // Keep the tagged TIFF intact. The working copy is already sRGB, so
    // remove the ICC tag before Hub's legacy Windows 8-bit conversion.
    await runCommand(resolveFfmpegPath(),['-v','error','-i',tiff,'-vf','sidedata=mode=delete:type=ICC_PROFILE','-frames:v','1','-threads','1','-pix_fmt','rgb48be',filePath],
      {signal,errorMessage:'Could not create the 16-bit camera layer. Check free space.'});
    if(await hash(original)!==sha256)throw Error('The camera original changed while developing. Try again.');
    if(!sidecar&&await fs.pathExists(copy+'.xmp')){await fs.copyFile(copy+'.xmp',settings);sidecar=settings;}
    await fs.remove(copy);await fs.remove(copy+'.xmp');
    const version={id,layerId,original,sha256,settingsHash:sidecar?await hash(settings):null,sidecarPath:sidecar?settings:null,masterPath:tiff,filePath,
      createdAt:new Date().toISOString(),width:image.width,height:image.height,options};
    await fs.writeJson(path.join(dir,'development.json'),version);
    return version;
  }catch(e){await fs.remove(dir);throw e;}
}
module.exports={disconnect,binaries,extensions,discover,launch,plan,develop,missing};
