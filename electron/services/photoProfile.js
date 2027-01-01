const fs=require('fs-extra');
const path=require('path');
const zlib=require('zlib');
const {randomUUID}=require('crypto');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath}=require('./mediaCompositionService');
const profilePath=()=>path.join(process.env.SystemRoot,'System32','spool','drivers','color','sRGB Color Space Profile.icm');
const invalid=()=>{throw Error('The embedded image color profile could not be read.');};
function extract(b){
  const four=(i)=>b.toString('latin1',i,i+4);
  if(b[0]===137&&four(1)==='PNG\r'){
    for(let i=8;i+12<=b.length;){const n=b.readUInt32BE(i),type=four(i+4);
      if(type==='iCCP'){const z=b.indexOf(0,i+8);if(z<i+8||z>=i+8+n-2)invalid();return zlib.inflateSync(b.subarray(z+2,i+8+n),{maxOutputLength:16*1024*1024});}
      if(type==='IDAT')break;i+=n+12;
    }
  }else if(b[0]===255&&b[1]===216){
    const chunks=new Map();let count=0;
    for(let i=2;b[i]===255&&i+4<=b.length;){const marker=b[i+1];if(marker===218||marker===217)break;
      const n=b.readUInt16BE(i+2);if(n<2)invalid();
      if(marker===226&&b.toString('latin1',i+4,i+16)==='ICC_PROFILE\0'){count=b[i+17];chunks.set(b[i+16],b.subarray(i+18,i+2+n));}i+=2+n;
    }
    if(count){if(chunks.size!==count)invalid();return Buffer.concat(Array.from({length:count},(_,i)=>chunks.get(i+1)));}
  }else if(four(8)==='WEBP'){
    for(let i=12;i+8<=b.length;){const n=b.readUInt32LE(i+4);if(four(i)==='ICCP')return b.subarray(i+8,i+8+n);i+=8+n+(n%2);}
  }else if(['II','MM'].includes(b.toString('ascii',0,2))&&b.length>=8){
    const le=b[0]===73,u16=i=>le?b.readUInt16LE(i):b.readUInt16BE(i),u32=i=>le?b.readUInt32LE(i):b.readUInt32BE(i);
    if(u16(2)===42){const dir=u32(4);if(dir+2>b.length)invalid();for(let j=0;j<u16(dir);j++){const i=dir+2+j*12;if(i+12>b.length)invalid();if(u16(i)===34675)return b.subarray(u32(i+8),u32(i+8)+u32(i+4));}}
  }else if(b.toString('ascii',0,3)==='GIF'){
    const label=b.indexOf(Buffer.from([0x21,0xff,0x0b,...Buffer.from('ICCRGBG1012')]));
    if(label>=0){const chunks=[];for(let i=label+14;i<b.length&&b[i];i+=1+b[i])chunks.push(b.subarray(i+1,i+1+b[i]));return Buffer.concat(chunks);}
  }else if(b.length>=138&&b.toString('ascii',0,2)==='BM'&&b.readUInt32LE(14)>=124&&b.readUInt32LE(70)===0x4d424544){
    const start=14+b.readUInt32LE(126),size=b.readUInt32LE(130);if(start+size>b.length)invalid();return b.subarray(start,start+size);
  }else if(four(4)==='ftyp'){
    let at=0;while((at=b.indexOf('colr',at+1,'latin1'))>=4){const size=b.readUInt32BE(at-4);if(['prof','rICC'].includes(four(at+4))&&size>=140&&at-4+size<=b.length)return b.subarray(at+8,at-4+size);}
  }
  return null;
}
function describe(icc){
  if(!icc)return {embedded:false,workingSpace:'sRGB'};
  if(icc.length<132||icc.toString('ascii',36,40)!=='acsp')invalid();
  let name='Embedded ICC';
  for(let j=0;j<icc.readUInt32BE(128);j++){
    const i=132+12*j;if(i+12>icc.length)invalid();
    if(icc.toString('ascii',i,i+4)!=='desc')continue;
    const p=icc.readUInt32BE(i+4),n=icc.readUInt32BE(i+8);if(p+n>icc.length||n<12)invalid();
    const tag=icc.toString('ascii',p,p+4);
    if(tag==='desc')name=icc.toString('latin1',p+12,p+Math.min(n,11+icc.readUInt32BE(p+8)));
    if(tag==='mluc'&&n>=28){const start=icc.readUInt32BE(p+24),len=icc.readUInt32BE(p+20);if(start+len<=n&&!(len%2))name=Buffer.from(icc.subarray(p+start,p+start+len)).swap16().toString('utf16le');}
    break;
  }
  name=name.split('\0',1)[0].trim()||'Embedded ICC';
  return {embedded:true,name,colorSpace:icc.toString('ascii',16,20).trim(),workingSpace:'sRGB'};
}
async function profile(file){return extract(await fs.readFile(file));}
async function normalized(file,dir,signal){
  const icc=await profile(file);
  if(!icc||icc.equals(await fs.readFile(profilePath())))return file;
  if(describe(icc).colorSpace!=='RGB')throw Error('Convert this image to an RGB profile before editing.');
  await fs.ensureDir(dir);const prefix=path.join(dir,randomUUID()),decoded=prefix+'.png',out=prefix+'-srgb.png';
  await fs.writeFile(prefix+'.icc',icc);
  await runCommand(resolveFfmpegPath(),['-v','error','-i',file,'-frames:v','1','-vf','sidedata=mode=delete:type=ICC_PROFILE','-pix_fmt','rgba',decoded],{signal,errorMessage:'Could not decode the profiled image.'});
  const script=await fs.readFile(path.join(__dirname,'convertPhotoProfile.ps1'),'utf8');
  await runCommand('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{signal,env:{HUB_ICC_PROOF:"no",HUB_ICC_WARN:"no",HUB_ICC_INPUT:decoded,HUB_ICC_PROFILE:prefix+'.icc',HUB_ICC_SRGB:profilePath(),HUB_ICC_OUTPUT:out},errorMessage:'Windows could not convert the embedded RGB profile to sRGB.'});
  return out;
}
function crc(bytes){let c=-1;for(const b of bytes){c^=b;for(let n=0;n<8;n++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^-1)>>>0;}
async function tag(file,w,h,custom){
  const icc=custom||await fs.readFile(profilePath()),b=await fs.readFile(file);let result;
  if(custom&&b.toString('ascii',0,2)==='II'){
    // Relocate only the directory. Existing strip and rational offsets stay valid.
    const old=b.readUInt32LE(4),n=b.readUInt16LE(old),start=b.length+b.length%2;
    const entries=Array.from({length:n},(_,i)=>b.subarray(old+2+i*12,old+14+i*12)).filter(e=>e.readUInt16LE(0)!==34675);
    const dir=Buffer.alloc(6+12*(entries.length+1)),entry=Buffer.alloc(12);
    entry.writeUInt16LE(34675);entry.writeUInt16LE(7,2);entry.writeUInt32LE(icc.length,4);entry.writeUInt32LE(start+dir.length,8);
    entries.push(entry);dir.writeUInt16LE(entries.length);
    entries.sort((a,b)=>a.readUInt16LE()-b.readUInt16LE()).forEach((e,i)=>e.copy(dir,2+12*i));
    b.writeUInt32LE(start,4);
    result=Buffer.concat([b,Buffer.alloc(start-b.length),dir,icc]);
  }else if(file.endsWith('.png')){
    const data=Buffer.concat([Buffer.from(custom?'iCCPRGB\0\0':'iCCPsRGB\0\0','latin1'),zlib.deflateSync(icc)]),chunk=Buffer.alloc(data.length+8);
    chunk.writeUInt32BE(data.length-4);data.copy(chunk,4);chunk.writeUInt32BE(crc(data),chunk.length-4);
    const parts=[b.subarray(0,33),chunk];for(let i=33;i<b.length;){const end=i+12+b.readUInt32BE(i);if(!['iCCP','sRGB'].includes(b.toString('ascii',i+4,i+8)))parts.push(b.subarray(i,end));i=end;}result=Buffer.concat(parts);
  }else if(custom)throw Error('Could not embed the 16-bit output profile.');
  else if(file.endsWith('.jpg')){
    const head=Buffer.from('\xff\xe2\0\0ICC_PROFILE\0\x01\x01','latin1');head.writeUInt16BE(icc.length+16,2);result=Buffer.concat([b.subarray(0,2),head,icc,b.subarray(2)]);
  }else{
    const chunk=(name,data)=>{const c=Buffer.alloc(8+data.length+data.length%2);c.write(name);c.writeUInt32LE(data.length,4);data.copy(c,8);return c;};
    const extended=b.toString('ascii',12,16)==='VP8X';const x=extended?Buffer.from(b.subarray(20,30)):Buffer.alloc(10);
    if(!extended){x.writeUIntLE(w-1,4,3);x.writeUIntLE(h-1,7,3);if(b.toString('ascii',12,16)==='VP8L'&&(b[24]&16))x[0]|=16;}
    x[0]|=32;result=Buffer.concat([b.subarray(0,12),chunk('VP8X',x),chunk('ICCP',icc),b.subarray(extended?30:12)]);result.writeUInt32LE(result.length-8,4);
  }
  await fs.writeFile(file,result);
}
module.exports={describe,profile,normalized,tag};
