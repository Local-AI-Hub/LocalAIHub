const fs=require('fs-extra');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath}=require('./mediaCompositionService');
const {adjustBand}=require('../shared/photoFinish.cjs');

async function adjustedSource(source,destination,w,h,adjustments,signal,effects) {
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe','-i',source,'-frames:v','1','-pix_fmt','rgba','-c:v','pam',destination],{signal,errorMessage:'Could not read the image for color adjustment.'});
  if(effects?.mask)effects={...effects,mask:await require('./photoMatte').hydrate(effects.mask,require('path').dirname(destination))};
  const radius=require('../shared/cutout.cjs').radiusPixels(effects?.mask&&effects.refine,w);
  // Refinement samples both sides of an edge. Keep input rows immutable across strip boundaries.
  const halo=(radius?radius*2+2:0)+Math.abs(effects?.mask?.expand||0)+
    Math.max(0,...(effects?.mask?.combine||[]).map(v=>Math.abs(v.selection.expand||0)));
  const original=destination+'.input';
  if(halo)await fs.copyFile(destination,original);
  const handle=await fs.promises.open(destination,'r+');
  let reader=handle;
  try {
    if(halo)reader=await fs.promises.open(original,'r');
    const head=Buffer.alloc(256);
    await handle.read(head,0,head.length,0);
    const marker='ENDHDR\n',end=head.indexOf(marker);
    if(end<0||(await handle.stat()).size!==end+marker.length+w*h*4)throw Error('Could not read the source image dimensions.');
    const connected=effects?.mask?.seed||effects?.mask?.combine?.some(v=>v.selection.seed);
    if(connected&&require('os').freemem()<w*h*24)throw Error('Free memory for connected selection.');
    const rows=connected?h:Math.max(1,Math.min(128,Math.floor(4194304/(4*w))));
    const buffer=Buffer.alloc((rows+2*halo)*w*4);
    for(let y=0;y<h;y+=rows) {
      signal?.throwIfAborted();
      const top=Math.max(0,y-halo),bottom=Math.min(h,y+rows+halo);
      const band=buffer.subarray(0,(bottom-top)*w*4),offset=end+marker.length+top*w*4;

      let read=0,written=0;
      while(read<band.length){
        const {bytesRead}=await reader.read(band,read,band.length-read,offset+read);
        if(!bytesRead)throw Error('The source image ended unexpectedly.');
        read+=bytesRead;
      }
      if(effects)require('../shared/layerEffects.cjs').processBand(band,w,h,top,effects);
      const start=(y-top)*w*4, output=band.subarray(start,start+Math.min(rows,h-y)*w*4);
      if(adjustments)adjustBand(output,w,h,y,adjustments);
      while(written<output.length)written+=(await handle.write(output,written,output.length-written,offset+start+written)).bytesWritten;
    }
  } finally { await handle.close(); if(reader!==handle)await reader.close(); if(halo)await fs.remove(original); }
}
module.exports={adjustedSource};
