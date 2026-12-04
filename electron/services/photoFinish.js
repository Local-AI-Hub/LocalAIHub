const fs=require('fs-extra');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath}=require('./mediaCompositionService');
const {adjustBand}=require('../shared/photoFinish.cjs');

async function adjustedSource(source,destination,w,h,adjustments,signal,effects) {
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe','-i',source,'-frames:v','1','-pix_fmt','rgba','-c:v','pam',destination],{signal,errorMessage:'Could not read the image for color adjustment.'});
  const handle=await fs.promises.open(destination,'r+');
  try {
    const head=Buffer.alloc(256);
    await handle.read(head,0,head.length,0);
    const marker='ENDHDR\n',end=head.indexOf(marker);
    if(end<0||(await handle.stat()).size!==end+marker.length+w*h*4)throw Error('Could not read the source image dimensions.');
    const rows=Math.max(1,Math.min(128,Math.floor(4194304/(4*w))));
    const buffer=Buffer.alloc(rows*w*4);
    for(let y=0;y<h;y+=rows) {
      signal?.throwIfAborted();
      const band=buffer.subarray(0,Math.min(rows,h-y)*w*4),offset=end+marker.length+y*w*4;

      let read=0,written=0;
      while(read<band.length){
        const {bytesRead}=await handle.read(band,read,band.length-read,offset+read);
        if(!bytesRead)throw Error('The source image ended unexpectedly.');
        read+=bytesRead;
      }
      if(effects)require('../shared/layerEffects.cjs').processBand(band,w,h,y,effects);
      if(adjustments)adjustBand(band,w,h,y,adjustments);
      while(written<band.length)written+=(await handle.write(band,written,band.length-written,offset+written)).bytesWritten;
    }
  } finally { await handle.close(); }
}
module.exports={adjustedSource};
