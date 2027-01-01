const fs=require('fs-extra'),path=require('path');
const {randomUUID}=require('crypto');
const icc=require('./photoICC');
const color=require('./photoProfile');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,probeVideoFile}=require('./mediaCompositionService');
// Inverse mapping with premultiplied bilinear samples prevents transparent
// border colors leaking into rotated and subpixel-positioned image plates.
function place(data,width,height,layer,w,h,signal){
  const box=require('../shared/photoLayout.cjs').box(layer,w,h);
  if(box.x===box.anchorX*w&&box.y===box.anchorY*h&&box.width===w&&box.height===h&&
     !layer.rotation&&(layer.scale??1)===1&&width===w&&height===h)return data;
  const r=(layer.rotation||0)*Math.PI/180,cos=Math.cos(r),sin=Math.sin(r);
  const sx=width/box.width/(layer.scale||1),sy=height/box.height/(layer.scale||1);
  const result=new Uint16Array(w*h*4);
  for(let y=0;y<h;y++){
    signal?.throwIfAborted();
    for(let x=0;x<w;x++){
      const dx=x+.5-box.x,dy=y+.5-box.y;
      const u=(dx*cos+dy*sin)*sx+box.anchorX*width-.5,v=(dy*cos-dx*sin)*sy+box.anchorY*height-.5;
      if(u<=-1||v<=-1||u>=width||v>=height)continue;
      const left=Math.floor(u),top=Math.floor(v),j=(y*w+x)*4;
      let alpha=0,red=0,green=0,blue=0;
      for(let row=top;row<=top+1;row++)for(let col=left;col<=left+1;col++){
        if(row<0||col<0||row>=height||col>=width)continue;
        const i=(row*width+col)*4,a=data[i+3]*(1-Math.abs(u-col))*(1-Math.abs(v-row));
        alpha+=a;red+=a*data[i];green+=a*data[i+1];blue+=a*data[i+2];
      }
      if(alpha){
        result[j]=Math.round(red/alpha);result[j+1]=Math.round(green/alpha);
        result[j+2]=Math.round(blue/alpha);result[j+3]=Math.round(alpha);
      }
    }
  }
  return result;
}
async function read(file,w,h,working,dir,signal,layer){
  const meta=await probeVideoFile(file);
  const [width,height]=meta.rotated?[meta.height,meta.width]:[meta.width,meta.height];
  if(!require('../shared/photoLimits.cjs').fits(width,height)||!layer&&(width!==w||height!==h))
    throw Error('Check the layer dimensions before compositing in 16-bit mode.');
  await require('./photoTiles').guard(dir,width*height*2);
  const from=icc.embedded(await color.profile(file));
  const raw=path.join(dir,randomUUID()+'.rgba');
  try{
    await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-filter_threads','1','-protocol_whitelist','file,pipe','-i',file,
      '-frames:v','1','-pix_fmt','rgba64le','-f','rawvideo',raw],{signal,errorMessage:'Could not read this layer at 16 bits.'});
    const data=await fs.readFile(raw);
    if(data.length!==width*height*8)throw Error('The layer size changed while rendering.');
    const pixels=new Uint16Array(data.buffer,data.byteOffset,width*height*4);
    icc.convert(pixels,from,working);
    if(layer?.shape==='image'&&layer.effects){
      const mask=await require('./photoMatte').hydrate(layer.effects.mask,dir,65535);
      require('../shared/layerEffects.cjs').processBand(pixels,width,height,0,{...layer.effects,mask},65535);
    }
    if(layer?.warp){
      const warped=await require('./designPixels').warp({pixels,width,height},layer.warp,width,height,signal);
      return place(warped,width,height,layer,w,h,signal);
    }
    return layer?place(pixels,width,height,layer,w,h,signal):pixels;
  }finally{await fs.remove(raw);}
}
module.exports={read};
