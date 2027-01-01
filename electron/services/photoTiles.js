const {createHash}=require('crypto');
const os=require('os'),fs=require('fs/promises');
const {composite}=require('../shared/layerEffects.cjs');
const cache=new Map();
let bytes=0;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const budget=()=>Math.min(256*1024**2,os.freemem()/10);
async function guard(dir,pixels){
  if(pixels<8000000)return;
  if(os.freemem()<pixels*20)throw Error('Close other applications before compositing this large image.');
  const disk=await fs.statfs(dir);
  if(disk.bavail*disk.bsize<pixels*12)throw Error('Free space for temporary image planes before rendering.');
}
function tileBytes(w){return w*4*Math.max(1,Math.floor(1048576/(4*w)));}
async function blend(base,layer,mode,w,signal){
  const stride=tileBytes(w*base.BYTES_PER_ELEMENT)/base.BYTES_PER_ELEMENT;
  for(let i=0;i<base.length;i+=stride){
    signal?.throwIfAborted();
    composite(base.subarray(i,i+stride),layer.subarray(i,i+stride),mode,base instanceof Uint16Array?65535:255);
    if(i&&i%(stride*8)===0)await new Promise(setImmediate);
  }
}
// Cache immutable prefix snapshots only between independent clipping chains.
function checkpoints(recipe,w,h,info,layers,paths,depth,input){
  const {groupEffects,depth16,sourceEffects,sourceFilters,sourceOpacity,adjustments}=recipe;
  const [id,links=[],files=[]]=info.dependencies;
  const span=Math.max(1,Math.ceil(layers.length/6));
  const stamps=new Map(files.map(a=>[a[0],a]));
  const keys=new Map();
  let key=hash([id,w,h,depth16,depth,input]);
  // Include only resources read by this prefix. A linked subtree may itself
  // have external media, so conservatively include its entire dependency set.
  for(let i=0;i<layers.length;i++){
    const s=layers[i],path=paths.get(s)||[];
    const state=depth||i?[s,path.slice(depth).map(g=>groupEffects[g])]:
      [{filePath:input,sourceEffects,sourceFilters,sourceOpacity,adjustments}];
    const deps=[];
    JSON.stringify(state,(k,v)=>{
      if(k==='filePath')deps.push(stamps.get(v));
      if(k==='projectId')deps.push(links,files);
      return v;
    });
    key=hash([key,state,deps]);
    const next=layers[i+1];
    const boundary=!next?.clipped&&(!path[depth]||path[depth]!==paths.get(next)?.[depth]);
    if(boundary&&(!next||i===layers.length-2||i%span===0||path[depth]||paths.get(next)?.[depth]))keys.set(i+1,key);
  }
  const stride=tileBytes(w*(depth16?2:1))/(depth16?2:1);
  function evict(extra){
    while(cache.size&&bytes+extra>budget()){
      const oldest=cache.keys().next().value;
      bytes-=cache.get(oldest).bytes;cache.delete(oldest);
    }
  }
  return {
    restore(base){
      evict(0);
      for(const [i,k] of [...keys].reverse()){
        const entry=cache.get(k);
        if(!entry)continue;
        cache.delete(k);cache.set(k,entry);
        entry.tiles.forEach((tile,j)=>base.set(tile,j*stride));
        info.reused=(info.reused||0)+i;return i;
      }
      return 0;
    },
    save(i,base){
      const k=keys.get(i);
      if(!k||cache.has(k)||base.byteLength>budget())return;
      evict(base.byteLength);
      const tiles=[];
      for(let j=0;j<base.length;j+=stride)tiles.push(Buffer.isBuffer(base)?Buffer.from(base.subarray(j,j+stride)):base.slice(j,j+stride));
      cache.set(k,{tiles,bytes:base.byteLength});bytes+=base.byteLength;
    }
  };
}
module.exports={blend,guard,checkpoints,hash};
