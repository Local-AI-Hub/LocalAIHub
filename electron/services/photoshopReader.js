const fs=require('fs-extra'),path=require('path'),{randomUUID}=require('crypto');
const {png}=require('./photoCompositeService');
const {writeMatte}=require('./photoMatte');
const {fits}=require('../shared/photoLimits.cjs');
const modes=Object.fromEntries(Object.entries(require('./photoshopWriter').modes).filter(([k])=>k!=='src-atop').map(([k,v])=>[v,k]));
function check(ok){if(!ok)throw Error('Damaged or oversized Photoshop structure. Use a compatible flattened RGB copy.');}
class Reader {
  constructor(b){this.b=b;this.i=0;}
  get left(){return this.b.length-this.i;}
  take(n){check(Number.isSafeInteger(n)&&n>=0&&n<=this.left);const begin=this.i;this.i+=n;return this.b.subarray(begin,this.i);}
  part(n){return new Reader(this.take(n));}
  str(n){return this.take(n).toString('latin1');}
  u(n=4){return n===8?Number(this.take(8).readBigUInt64BE()):this.take(n).readUIntBE(0,n);}
  signed(n=4){return this.take(n).readIntBE(0,n);}
}
function decode(r,w,h,large,channels=1){
  const method=r.u(2),size=w*h*channels;
  if(method===0)return r.take(size);
  if(method===2){
    try{
      const b=require('zlib').inflateSync(r.take(r.left),{maxOutputLength:size});check(b.length===size);return b;
    }catch{throw Error('The compressed Photoshop pixels are damaged or exceed the layer dimensions.');}
  }
  if(method!==1)throw Error('Unsupported Photoshop compression. Save with raw or RLE compression.');
  const rows=h*channels,counts=r.part(rows*(large?4:2)),out=Buffer.alloc(size);
  for(let y=0;y<rows;y++){
    const line=r.part(counts.u(large?4:2));check(line.left<=2*w+64);let pos=y*w;
    while(line.left){
      const code=line.signed(1);
      if(code===-128)continue;
      const n=1+Math.abs(code);check(pos+n<=(y+1)*w);
      if(code<0)out.fill(line.u(1),pos,pos+n);else line.take(n).copy(out,pos);
      pos+=n;
    }
    check(pos===(y+1)*w);
  }
  return out;
}
function box(r){
  const y=r.signed(),x=r.signed(),h=r.signed()-y,w=r.signed()-x;
  check(w>=0&&h>=0&&(!w||!h||fits(w,h)));
  return {x,y,w,h};
}
function record(r,large,warn){
  const rect=box(r),count=r.u(2);check(count<=56);
  const channels=Array.from({length:count},()=>({id:r.signed(2),size:r.u(large?8:4)}));
  check(r.str(4)==='8BIM');
  let section,mode=modes[r.str(4)];const opacity=r.u(1)/255,clipped=r.u(1),flags=r.u(1);r.take(1);

  const extra=r.part(r.u()),m=extra.part(extra.u());
  let mask;
  if(m.left){
    mask={...box(m),outside:m.u(1),flags:m.u(1)};
    if(mask.flags&1){mask.x+=rect.x;mask.y+=rect.y;}
    if(mask.flags&24||m.left>2)warn.add('Advanced mask');
  }
  if(mask&&!(mask.flags&2)&&!channels.some(c=>c.id===-2))warn.add('Missing mask pixels');
  const ranges=extra.take(extra.u());
  for(let i=0;i<ranges.length;i++)if(ranges[i]!==((i%4)<2?0:255)){warn.add('Custom blending ranges');break;}
  const length=extra.u(1);let name=extra.str(length);extra.take(3-length%4);
  while(extra.left>=12){
    const sig=extra.str(4);check(sig==='8BIM'||sig==='8B64');
    const tag=extra.str(4),n=extra.u(large&&['LMsk','Lr16','Lr32','Layr','Mt16','Mt32','Mtrn','Alph','FMsk','lnk2','FEid','FXid','PxSD'].includes(tag)?8:4);
    const block=extra.part(n);if(n%2&&extra.left)extra.take(1);
    if(tag==='lsct'||tag==='lsdk'){
      section=block.u();
      if(block.left>=8){check(block.str(4)==='8BIM');mode=modes[block.str(4)];}
      if(![1,2,3].includes(section)||section!==3&&(!mode||flags&2))throw Error('Use visible isolated Photoshop folders with a supported blend mode.');
    }else if(tag==='luni'){
      const chars=block.u();check(chars<=32768);
      name=Buffer.from(block.take(chars*2)).swap16().toString('utf16le');
    }else if(!['lyid','lclr','lspf','shmd','lnsr','fxrp','lyvr','clbl','infx','knko','tsly','brst','lmgm','vmgm'].includes(tag))warn.add('Unsupported layer metadata');
  }
  if(clipped||!section&&(!mode||flags&16))warn.add('Unsupported blend, clipping or non-pixel layer');
  if(!section&&(!rect.w||!rect.h||![0,1,2].every(id=>channels.some(c=>c.id===id))))warn.add('Non-raster content');
  if(channels.some(c=>c.id<-2||c.id>2)||new Set(channels.map(c=>c.id)).size!==count)warn.add('Extra channels');
  return {...rect,section,name:name.replace(/[\x00-\x1f]/g,' ').trim().slice(0,200)||'Layer',mode,opacity,hidden:!!(flags&2),locked:!!(flags&1),channels,mask};
}
async function readPhotoshop(file,dir){
  await require('./pathSafetyService').assertNoReparsePointTraversal(path.parse(file).root,file);
  const handle=await fs.open(file,'r');
  let buffer;
  try{
    const stat=await fs.fstat(handle);
    if(!stat.isFile()||stat.size>512*1024**2)throw Error('Choose a PSD or PSB up to 512 MiB.');
    if(require('os').freemem()<stat.size+256*1024**2)throw Error('Close other applications before opening this Photoshop file.');
    buffer=Buffer.alloc(stat.size);
    check((await fs.read(handle,buffer,0,buffer.length,0)).bytesRead===buffer.length);
  }finally{await fs.close(handle);}
  const r=new Reader(buffer);check(r.str(4)==='8BPS');
  const version=r.u(2),large=version===2;check(large||version===1);r.take(6);
  const channels=r.u(2),h=r.u(),w=r.u();
  const depth=r.u(2),deep=depth===16,bps=deep?2:1;
  if(!fits(w,h)||channels<3||channels>8||![8,16].includes(depth)||r.u(2)!==3)throw Error('Import supports 8-bit and 16-bit RGB Photoshop files up to 50.3 MP and 8 channels.');
  await require('./photoTiles').guard(dir,w*h*bps);
  r.take(r.u());const resources=r.take(r.u());
  const warnings=[],warn=new Set();
  let savedVariants,variants,icc,working='srgb';
  {
    const res=new Reader(resources);
    while(res.left){
      check(res.str(4)==='8BIM');
      const key=res.u(2),len=res.u(1);res.take(len+(len+1)%2);
      const n=res.u(),data=res.take(n);if(n%2)res.take(1);
      if(key===4001&&n<=2097152&&data.toString('ascii',0,20)==='LocalAIHubVariants1:'){
        try{savedVariants=JSON.parse(data.subarray(20).toString('utf8'));}catch{warnings.push('Unreadable Hub variants omitted.');}
      }
      if(key===1039){
        check(n<=16777216);
        const profile=require('./photoICC').embedded(data);
        if(!deep&&profile!=='srgb')throw Error('Convert 8-bit Photoshop artwork to sRGB before importing this profile.');
        if(typeof profile==='string')working=profile;
        else warnings.push('Embedded RGB matrix profile converted to sRGB working space.');
        icc=data;
      }
    }
    if(resources.length)warnings.push(depth+'-bit RGB import. Photoshop-specific image resources are omitted.');
  }
  const section=r.part(r.u(large?8:4));
  let layers=section.left?section.part(section.u(large?8:4)):null;
  if(deep&&!layers?.left&&section.left>=4){
    section.take(section.u());
    while(section.left>=12){
      check(['8BIM','8B64'].includes(section.str(4)));
      const key=section.str(4),n=section.u(large&&['Lr16','Mt16','Layr','Lr32','Mtrn','LMsk'].includes(key)?8:4);
      const part=section.part(n);
      if(key==='Lr16'){check(!layers?.left);layers=part;}
      else if(key!=='Mt16')warn.add('Unsupported global layer block');
      section.take((4-n%4)%4);
    }
  }
  const count=layers?.left?layers.signed(2):0;
  if(Math.abs(count)>256)throw Error('Use up to 256 Photoshop layers.');
  const rows=Array.from({length:Math.abs(count)},()=>record(layers,large,warn));
  if(section.left>=4){
    if(section.u()!==0)warn.add('Global mask');
    if(section.left>3)warn.add('Additional document structures');
  }
  if(rows.some(row=>row.mask?.flags&2))warnings.push('Disabled Photoshop masks were omitted.');
  const pixels=rows.reduce((a,b)=>a+b.w*b.h+(b.mask?Math.max(b.mask.w*b.mask.h,b.section?w*h:0):0),0);
  if(pixels*bps>200000000)throw Error('Reduce total layer and mask area below 200 megapixels.');
  for(const row of rows){
    if(row.x<0||row.y<0||row.x+row.w>w||row.y+row.h>h)warn.add('Off-canvas layers');
    for(const c of row.channels){
      c.data=layers.part(c.size);
      if(c.size<2||c.data.b.readUInt16BE()>2)warn.add('Unsupported channel compression');
    }
  }
  const source=path.join(dir,'canvas.png'),strokes=[],groupEffects={},stack=[];
  async function save(file,data,width,height){
    if(!deep)return png(file,data,width,height);
    const raw=file+'.raw';
    try{
      await fs.writeFile(raw,data);
      await require('./commandService').runCommand(require('./mediaCompositionService').resolveFfmpegPath(),['-v','error','-nostdin','-f','rawvideo','-pixel_format','rgba64be','-video_size',width+'x'+height,'-i',raw,'-frames:v','1','-threads','1',file],{errorMessage:'Could not store the 16-bit layer.'});
      if(icc)await require('./photoProfile').tag(file,width,height,icc);
    }finally{await fs.remove(raw);}
  }
  const canvas=Buffer.alloc(w*h*4*bps);
  if(!count||warn.size){
    if(!r.left)throw Error('This Photoshop file needs a merged compatibility image. Save with Maximize Compatibility enabled.');
    if(deep)throw Error('Unsupported 16-bit Photoshop structures. Export a compatible raster copy or a tagged TIFF first.');
    const merged=decode(r,w,h,large,channels);
    for(let i=0;i<w*h;i++){
      for(let k=0;k<3;k++)canvas[i*4+k]=merged[i+k*w*h];
      canvas[i*4+3]=count<0&&channels>=4?merged[i+3*w*h]:255;
    }
    warnings.push(([...warn].join(', ')||'No layer records')+'. Imported the merged raster only. Photoshop layers are unavailable.');
  }else for(const row of rows){
    if(row.section===3){check(stack.length<6);stack.push({id:randomUUID(),start:strokes.length});continue;}
    const {mask,name,opacity,hidden,locked}=row;
    const {x,y,w:width,h:height}=row.section?{x:0,y:0,w,h}:row;
    const rgba=row.section?null:Buffer.alloc(width*height*4*bps,255),effects={blend:row.mode};
    for(const c of row.channels){
      if(c.id===-2){
        if(!mask||mask.flags&2)continue;
        const plane=Buffer.alloc(width*height*bps,mask.outside);
        if(mask.w&&mask.h){
          const values=decode(c.data,mask.w*bps,mask.h,large);
          for(let j=0;j<height;j++){
            const sy=y+j-mask.y,lo=Math.max(0,mask.x-x),hi=Math.min(width,mask.x+mask.w-x);
            if(sy>=0&&sy<mask.h&&hi>lo)values.copy(plane,(j*width+lo)*bps,(sy*mask.w+x+lo-mask.x)*bps,(sy*mask.w+x+hi-mask.x)*bps);
          }
        }
        const filePath=path.join(dir,randomUUID()+'.png');
        await writeMatte(filePath,deep?new Uint16Array(plane.swap16().buffer,plane.byteOffset,width*height):plane,width,height,dir);
        effects.mask={shape:'matte',filePath,invert:!!(mask.flags&4)};
      }else if(!row.section){
        const plane=decode(c.data,width*bps,height,large),k=c.id===-1?3:c.id;
        for(let i=0;i<width*height;i++)for(let j=0;j<bps;j++)rgba[(4*i+k)*bps+j]=plane[i*bps+j];
      }
    }
    const filePath=path.join(dir,randomUUID()+'.png');
    if(row.section){
      const group=stack.pop();check(group&&group.start<strokes.length);
      groupEffects[group.id]={...effects,name,opacity,...(stack.length?{parentId:stack.at(-1).id}:{})};
      continue;
    }
    await save(filePath,rgba,width,height);
    strokes.push({id:randomUUID(),shape:'image',groupId:stack.at(-1)?.id,name,opacity,hidden,locked,effects,filePath,color:'#ffffff',width:.01,points:[[x/w,y/h],[(x+width)/w,(y+height)/h]]});
  }
  check(!stack.length);
  if(savedVariants){
    try{
      check(JSON.stringify(savedVariants.names)===JSON.stringify(strokes.map(l=>l.name)));
      check(Array.isArray(savedVariants.variants)&&savedVariants.variants.length<=32);
      const mapped=savedVariants.variants.map(v=>({...v,layers:v.layers?.map(l=>{
        check(Number.isInteger(l.id)&&strokes[l.id]);return {...l,id:strokes[l.id].id};
      })}));
      variants=require('../shared/mediaEdits.cjs').validateRecipe('photoEditor',{variants:mapped}).variants;
    }catch{warnings.push('Layer order or variant data changed. Hub variants omitted.');}
  }
  await save(source,canvas,w,h);
  return [{id:randomUUID(),source,name:path.parse(file).name.slice(0,200),recipe:{strokes,groupEffects,variants,compositeLayers:true,...(deep?{depth16:{working,output:working,photoshop16:true}}:{})},warnings}];
}
module.exports={readPhotoshop};
