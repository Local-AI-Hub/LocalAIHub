const fs=require('fs-extra');
const path=require('path');
const {pipeline}=require('stream/promises');
const {compose}=require('./photoCompositeService');
const {renderMediaEdit}=require('./mediaEditorService');

const bytes=(value,n=4)=>{
  const b=Buffer.alloc(n);
  if(n===8)b.writeBigUInt64BE(BigInt(value));
  else b.writeUIntBE(n===2?value&65535:value,0,n);
  return b;
};
const word=n=>bytes(n,2);
const modes={'soft-light':'sLit','hard-light':'hLit','color-dodge':'div ','color-burn':'idiv',difference:'diff',exclusion:'smud',hue:'hue ',saturation:'sat ',color:'colr',luminosity:'lum ',normal:'norm',multiply:'mul ',screen:'scrn',overlay:'over',darken:'dark',lighten:'lite','src-atop':'norm'};
// Some readers decode planes in RGBA order regardless of the channel IDs.
const channels=[0,1,2,3];
function record(layer,size,bps){
  const {x,y,width,height,name,mode,opacity,locked,hidden}=layer;
  const legacy=Buffer.from(name.slice(0,255),'latin1');
  const unicode=Buffer.from(name,'utf16le').swap16();
  if(!modes[mode])throw Error('Unsupported Photoshop blend mode. Choose an RGB-compatible blend before export.');
  const mask=layer.mask;
  const info=mask?Buffer.concat([bytes(20),bytes(mask.y),bytes(mask.x),bytes(mask.y+mask.height),bytes(mask.x+mask.width),Buffer.alloc(4)]):bytes(0);
  const folder=layer.section?Buffer.concat([Buffer.from('8BIMlsct'),bytes(12),bytes(layer.section),Buffer.from('8BIM'+modes[mode])]):Buffer.alloc(0);
  const extra=Buffer.concat([info,bytes(0),Buffer.from([legacy.length]),legacy,
    Buffer.alloc(3-legacy.length%4),Buffer.from('8BIMluni'),bytes(4+unicode.length),bytes(name.length),unicode,folder]);
  return Buffer.concat([bytes(y),bytes(x),bytes(y+height),bytes(x+width),word(mask?5:4),
    ...channels.flatMap(id=>[word(id===3?-1:id),size(2+width*height*bps)]),
    ...(mask?[word(-2),size(2+mask.width*mask.height*bps)]:[]),
    Buffer.from('8BIM'+modes[mode]),Buffer.from([Math.round(255*opacity),mode==='src-atop'?1:0,(locked?1:0)|(hidden?2:0),0]),
    bytes(extra.length),extra]);
}

// One bounded strip at a time. Trim empty margins so sparse artwork does
// not consume a full photo's worth of disk for every stroke.
async function bounds(data,w,h,signal){
  let x=w,y=h,right=-1,bottom=-1;
  for(let row=0;row<h;row++){
    if(!(row%512)){await new Promise(setImmediate);signal.throwIfAborted();}
    const start=row*w*4+3;
    let a=0,b=w-1;
    while(a<w&&!data[start+4*a])a++;
    if(a===w)continue;
    while(!data[start+4*b])b--;
    x=Math.min(x,a);right=Math.max(right,b);y=Math.min(y,row);bottom=row;
  }
  return right<0?{x:0,y:0,width:1,height:1}:{x,y,width:right-x+1,height:bottom-y+1};
}
async function planes(file,data,w,box,merged,signal){
  const {x,y,width,height}=box;
  const bps=data.BYTES_PER_ELEMENT;
  const rows=Math.min(height,Math.max(1,Math.floor(1048576/width/bps)));
  const strip=Buffer.allocUnsafe(width*rows*bps);
  if(merged)await fs.appendFile(file,word(0));
  for(const channel of channels){
    if(!merged)await fs.appendFile(file,word(0));
    for(let top=y;top<y+height;top+=rows){
      signal.throwIfAborted();
      let n=0;
      for(let r=top;r<Math.min(y+height,top+rows);r++){
        let i=4*(r*w+x);
        for(let j=0;j<width;j++,i+=4){if(bps===2){strip.writeUInt16BE(data[i+channel],n);n+=2;}else strip[n++]=data[i+channel];}
      }
      await fs.appendFile(file,strip.subarray(0,n));
    }
  }
}
async function writePhotoshop(doc,dir,target,w,h,large,signal,progress){
  const spool=path.join(dir,'channels.bin'),size=n=>bytes(n,large?8:4);
  const limit=large?8*1024**3:2*1024**3-1;
  const deep=doc.recipe.depth16,bps=deep?2:1;
  let total=4*bps*w*h+1048576,count=0;
  async function emit(data){
    const box=await bounds(data,w,h,signal);
    total+=4*bps*box.width*box.height+8;
    if(total>limit)throw Error(large?'Reduce layer area to stay within the 8 GB PSB export budget.':'Choose PSB for a document larger than 2 GB.');
    await planes(spool,data,w,box,false,signal);
    progress('Wrote layer '+(++count));
    return box;
  }
  async function matte(mask,width=w,height=h,x=0,y=0){
    const {hydrate}=require('./photoMatte');
    const values=require('../shared/layerEffects.cjs').coverage(await hydrate(mask,dir,deep?65535:255),width,height,{length:width*height*4},0,deep?65535:255);
    const raw=Buffer.from(values.buffer,values.byteOffset,values.byteLength);
    if(deep)raw.swap16();
    total+=raw.length+2;
    if(total>limit)throw Error('Reduce mask area before Photoshop export.');
    await fs.appendFile(spool,word(0));await fs.appendFile(spool,raw);
    return {mask:{x,y,width,height}};
  }
  const empty=()=>fs.appendFile(spool,Buffer.alloc(8));
  emit.groups=true;
  emit.open=empty;
  emit.close=empty;
  emit.mask=matte;
  emit.original=async(data,s,mode,opacity,out)=>{
    const mask=s.effects?.mask;
    if(s.shape!=='image'||s.clipped||s.atop||s.warp||s.layout||s.rotation||(s.scale??1)!==1||s.filters?.length||
      Object.keys(s.effects||{}).some(k=>!['mask','blend'].includes(k))||mask&&(mask.shape!=='matte'||mask.combine?.length||mask.paint?.length||mask.expand)||doc.recipe.strokes[doc.recipe.strokes.indexOf(s)+1]?.clipped)return false;
    const [[left,top],[right,bottom]]=s.points;
    const x=Math.round(left*w),y=Math.round(top*h),width=Math.round(right*w)-x,height=Math.round(bottom*h)-y;
    if(x<0||y<0||x+width>w||y+height>h)return false;
    const meta=await require('./mediaCompositionService').probeVideoFile(s.filePath);
    if(meta.rotated||meta.width!==width||meta.height!==height)return false;
    const pixels=deep?await require('./photoDeep').read(s.filePath,width,height,deep.working,dir,signal):
      (await require('./photoMatte').readPlane(await require('./photoProfile').normalized(s.filePath,dir,signal),dir,false,undefined,signal)).pixels;
    const box={x:0,y:0,width,height};
    total+=4*bps*width*height+8;
    if(total>limit)throw Error('Reduce Photoshop layer area.');
    await planes(spool,pixels,width,box,false,signal);
    out.push({...box,x,y,name:s.name||'Image',mode,opacity,hidden:s.hidden,locked:s.locked,...(mask?await matte(mask,width,height,x,y):{})});
    return true;
  };
  emit.bakeClips=true;emit.deep=!!deep;
  const {pixels,layers}=await compose(renderMediaEdit,doc.asset,doc.recipe,w,h,dir,signal,undefined,emit);
  const flat=[];
  function append(l){
    if(!l.children)return flat.push(l);
    const bounds={x:0,y:0,width:0,height:0};
    flat.push({...bounds,section:3,name:'</Layer group>',mode:'normal',opacity:1});
    l.children.forEach(append);
    flat.push({...bounds,...l,section:1});
  }
  layers.forEach(append);
  if(flat.length>256)throw Error('Use at most 256 Photoshop records including both folder dividers.');
  const records=Buffer.concat(flat.map(l=>record(l,size,bps)));
  const length=2+records.length+(await fs.stat(spool)).size;
  const padded=length+length%2;
  let resources=Buffer.alloc(0);
  {
    const icc=require('./photoICC').profile(deep?.working||'srgb').bytes;
    resources=Buffer.concat([Buffer.from('8BIM'),word(1039),word(0),bytes(icc.length),icc]);
  }
  // A private resource carries only declarative variant geometry and
  // layer states. Never copy paths, history or executable descriptors.
  if(doc.recipe.variants?.length){
    const raster=flat.filter(l=>!l.section);
    if(raster.length!==doc.recipe.strokes.length+1||doc.recipe.strokes.some(s=>s.clipped||s.atop||s.shape==='adjustment'))
      throw Error('Export variants separately before baking combined layers, or use a native project package.');
    const indices=new Map(doc.recipe.strokes.map((s,i)=>[s.id,i+1]));
    const variants=doc.recipe.variants.map(v=>({...v,layers:v.layers?.map(l=>{
      if(!indices.has(l.id))throw Error('Recapture the variant before exporting removed layers.');
      return {...l,id:indices.get(l.id)};
    })}));
    const block=Buffer.from('LocalAIHubVariants1:'+JSON.stringify({names:raster.map(l=>l.name),variants}));
    resources=Buffer.concat([resources,Buffer.from('8BIM'),word(4001),word(0),bytes(block.length),block,Buffer.alloc(block.length%2)]);
  }
  // 16-bit channels live in the global Lr16 additional layer information block.
  const prefix=deep?Buffer.concat([size(0),bytes(0),Buffer.from('8BIMLr16'),size(padded)]):size(padded);
  const suffix=deep?(4-padded%4)%4:4;
  await fs.writeFile(target,Buffer.concat([Buffer.from('8BPS'),word(large?2:1),Buffer.alloc(6),
    word(4),bytes(h),bytes(w),word(8*bps),word(3),bytes(0),bytes(resources.length),resources,
    size(prefix.length+padded+suffix),prefix,word(-flat.length),records]),{flag:'wx'});
  progress('Writing composite');
  await pipeline(fs.createReadStream(spool),fs.createWriteStream(target,{flags:'a'}),{signal});
  await fs.appendFile(target,Buffer.alloc(length%2+suffix));
  await planes(target,pixels,w,{x:0,y:0,width:w,height:h},true,signal);
}
module.exports={writePhotoshop,modes};
