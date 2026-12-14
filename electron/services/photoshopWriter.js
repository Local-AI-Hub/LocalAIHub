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
const modes={normal:'norm',multiply:'mul ',screen:'scrn',overlay:'over',darken:'dark',lighten:'lite','src-atop':'norm'};
// Some readers decode planes in RGBA order regardless of the channel IDs.
const channels=[0,1,2,3];
function record(layer,size){
  const {x,y,width,height,name,mode,opacity,locked,hidden}=layer;
  const legacy=Buffer.from(name.slice(0,255),'latin1');
  const unicode=Buffer.from(name,'utf16le').swap16();
  const extra=Buffer.concat([bytes(0),bytes(0),Buffer.from([legacy.length]),legacy,
    Buffer.alloc(3-legacy.length%4),Buffer.from('8BIMluni'),bytes(4+unicode.length),bytes(name.length),unicode]);
  return Buffer.concat([bytes(y),bytes(x),bytes(y+height),bytes(x+width),word(4),
    ...channels.flatMap(id=>[word(id===3?-1:id),size(2+width*height)]),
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
  const rows=Math.min(height,Math.max(1,Math.floor(1048576/width)));
  const strip=Buffer.allocUnsafe(width*rows);
  if(merged)await fs.appendFile(file,word(0));
  for(const channel of channels){
    if(!merged)await fs.appendFile(file,word(0));
    for(let top=y;top<y+height;top+=rows){
      signal.throwIfAborted();
      let n=0;
      for(let r=top;r<Math.min(y+height,top+rows);r++){
        let i=4*(r*w+x);
        for(let j=0;j<width;j++,i+=4)strip[n++]=data[i+channel];
      }
      await fs.appendFile(file,strip.subarray(0,n));
    }
  }
}
async function writePhotoshop(doc,dir,target,w,h,large,signal,progress){
  const spool=path.join(dir,'channels.bin'),size=n=>bytes(n,large?8:4);
  const limit=large?8*1024**3:2*1024**3-1;
  let total=4*w*h+1048576,count=0;
  async function emit(data){
    const box=await bounds(data,w,h,signal);
    total+=4*box.width*box.height+8;
    if(total>limit)throw Error(large?'Reduce layer area to stay within the 8 GB PSB export budget.':'Choose PSB for a document larger than 2 GB.');
    await planes(spool,data,w,box,false,signal);
    progress('Wrote layer '+(++count));
    return box;
  }
  emit.bakeClips=true;
  const {pixels,layers}=await compose(renderMediaEdit,doc.asset,doc.recipe,w,h,dir,signal,undefined,emit);
  const records=Buffer.concat(layers.map(l=>record(l,size)));
  const length=2+records.length+(await fs.stat(spool)).size;
  const padded=length+length%2;
  await fs.writeFile(target,Buffer.concat([Buffer.from('8BPS'),word(large?2:1),Buffer.alloc(6),
    word(4),bytes(h),bytes(w),word(8),word(3),bytes(0),bytes(0),
    size(size(0).length+padded+4),size(padded),word(-layers.length),records]),{flag:'wx'});
  progress('Writing composite');
  await pipeline(fs.createReadStream(spool),fs.createWriteStream(target,{flags:'a'}),{signal});
  await fs.appendFile(target,Buffer.alloc(length%2+4));
  await planes(target,pixels,w,{x:0,y:0,width:w,height:h},true,signal);
}
module.exports={writePhotoshop};
