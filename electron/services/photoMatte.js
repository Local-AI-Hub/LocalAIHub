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
    await runCommand(resolveFfmpegPath(),[...args,'-frames:v','1','-pix_fmt',gray===16?'gray16le':gray?'gray':'rgba','-f','rawvideo',raw],{signal,errorMessage:'Could not read the pixels for this cutout.'});
    const pixels=await fs.readFile(raw);
    if(pixels.length!==width*height*(gray===16?2:gray?1:4))throw Error('The decoded image dimensions changed. Reopen the source and retry.');
    return {pixels:gray===16?new Uint16Array(pixels.buffer,pixels.byteOffset,width*height):pixels,width,height};
  } finally {await fs.remove(raw);}
}
async function hydrate(mask,dir,max=255) {
  if(mask?.combine){
    const combine=[];
    for(const step of mask.combine)combine.push({...step,selection:await hydrate(step.selection,dir,max)});
    mask={...mask,combine};
  }
  return mask?.shape==='matte'?{...mask,plane:await readPlane(mask.filePath,dir,max===65535?16:true)}:mask;
}
async function writeMatte(file,pixels,width,height,dir) {
  const raw=path.join(dir,randomUUID()+'.gray');
  try{
    await fs.writeFile(raw,pixels);
    await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-f','rawvideo','-pixel_format',pixels.BYTES_PER_ELEMENT===2?'gray16le':'gray','-video_size',width+'x'+height,'-i',raw,'-frames:v','1','-threads','1',file],{errorMessage:'Could not save the new alpha channel.'});
  }finally{await fs.remove(raw);}
}
module.exports={readPlane,hydrate,writeMatte};
