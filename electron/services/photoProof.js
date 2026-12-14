const fs=require('fs-extra');
const path=require('path');
const {runCommand}=require('./commandService');
const {describe}=require('./photoProfile');
const {resolveFfmpegPath}=require('./mediaCompositionService');
const {renderMediaEdit}=require('./mediaEditorService');
const colorDir=()=>path.join(process.env.SystemRoot,'System32','spool','drivers','color');

async function proof(doc,args,paths,signal){
  const profile=args.filePath;
  if(typeof profile!=='string'||!/^[a-z]:[\\/].+\.(icc|icm)$/i.test(profile)||
     !(await fs.stat(profile).catch(()=>null))?.isFile())throw Error('Choose a local CMYK printer profile (.icc or .icm) from your print provider.');
  if((await fs.stat(profile)).size>32*1024**2)throw Error('Choose a printer profile under 32 MB.');
  const bytes=await fs.readFile(profile);
  if(bytes.toString('ascii',12,20)!=='prtrCMYK')throw Error('Choose a CMYK output profile for the intended press and paper.');
  const {name}=describe(bytes);
  await fs.ensureDir(paths.tempRoot);
  const dir=await fs.mkdtemp(path.join(paths.tempRoot,'print-proof-'));
  try{
    const {destinationPath}=await renderMediaEdit('photoEditor',doc.asset,{...doc.recipe,delivery:undefined},dir,signal);
    const input=path.join(dir,'original.png'),output=path.join(dir,'proof.png');
    await runCommand(resolveFfmpegPath(),['-v','error','-i',destinationPath,'-vf',
      "scale=w='min(iw,1200)':h='min(ih,1200)':force_original_aspect_ratio=decrease:flags=area,format=rgba,split[art][matte];[matte]lutrgb=r=255:g=255:b=255:a=255[p];[p][art]overlay=format=rgb,format=rgb24",
      '-frames:v','1',input],{signal,errorMessage:'Could not prepare the print preview.'});
    const script=await fs.readFile(path.join(__dirname,'convertPhotoProfile.ps1'),'utf8');
    await runCommand('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
      {signal,timeoutMs:60000,env:{HUB_ICC_INPUT:input,HUB_ICC_PROFILE:profile,HUB_ICC_SRGB:path.join(colorDir(),'sRGB Color Space Profile.icm'),
      HUB_ICC_OUTPUT:output,HUB_ICC_PROOF:'yes',HUB_ICC_WARN:args.warn?'yes':'no'},errorMessage:'Windows could not round-trip this profile. Choose a CMYK printer profile with both conversion directions.'});
    const url=async f=>'data:image/png;base64,'+(await fs.readFile(f)).toString('base64');
    return {name,original:await url(input),proof:await url(output),warn:!!args.warn,revision:doc.revision};
  }finally{await fs.remove(dir);}
}
module.exports={proof,colorDir};
