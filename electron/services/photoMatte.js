const photoLimits=require('../shared/photoLimits.cjs');
const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,probeVideoFile}=require('./mediaCompositionService');

async function readPlane(file,dir,gray=false,longSide,signal) {
  const probe=await probeVideoFile(file);
  const w=probe.rotated?probe.height:probe.width,h=probe.rotated?probe.width:probe.height;
  if(!w||!h)throw Error('Could not read the image dimensions.');
  const scale=Math.min(1,(longSide||Infinity)/Math.max(w,h));
  const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
  if(!photoLimits.fits(width,height))throw Error('Resize the cutout input to 50.3 megapixels or less.');
  const raw=path.join(dir,randomUUID()+'.raw');
  try {
    const args=['-v','error','-nostdin','-protocol_whitelist','file,pipe','-i',file];
    if(scale<1)args.push('-vf','scale='+width+':'+height+':flags=area');
    await runCommand(resolveFfmpegPath(),[...args,'-frames:v','1','-pix_fmt',gray?'gray':'rgba','-f','rawvideo',raw],{signal,errorMessage:'Could not read the pixels for this cutout.'});
    const pixels=await fs.readFile(raw);
    if(pixels.length!==width*height*(gray?1:4))throw Error('The decoded image dimensions changed. Reopen the source and retry.');
    return {pixels,width,height};
  } finally {await fs.remove(raw);}
}
async function hydrate(mask,dir) {
  return mask?.shape==='matte'?{...mask,plane:await readPlane(mask.filePath,dir,true)}:mask;
}
async function writeMatte(file,pixels,width,height,dir) {
  const raw=path.join(dir,randomUUID()+'.gray');
  await fs.writeFile(raw,pixels);
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-f','rawvideo','-pixel_format','gray','-video_size',width+'x'+height,'-i',raw,'-frames:v','1','-threads','1',file],{errorMessage:'Could not save the new alpha channel.'});
}
module.exports={readPlane,hydrate,writeMatte};
