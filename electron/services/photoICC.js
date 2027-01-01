// RGB matrix/shaper profiles. All matrices use the ICC D50 connection space.
// Relative colorimetric conversion, clipping only when leaving the SDR gamut.
const srgb=[.4360747,.3850649,.1430804,.2225045,.7168786,.0606169,.0139322,.0971045,.7141733];
const p3=[.515102,.291965,.157153,.241182,.692236,.066581,-.001049,.041882,.784378];
const decode=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const encode=x=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055;
const clamp=x=>Math.min(1,Math.max(0,x));
const table=f=>Float64Array.from({length:65536},(_,i)=>f(i/65535));
const linear=table(x=>x),gamma=table(decode);
const profiles=new Map();
function profile(key){
  if(profiles.has(key))return profiles.get(key);
  const matrix=key==='p3'?p3:srgb;
  const description={p3:'Display P3',linear:'Linear sRGB',srgb:'sRGB'}[key];
  if(!description)throw Error('Choose a supported RGB space.');
  const fixed=(b,i,x)=>b.writeInt32BE(Math.round(x*65536),i);
  const xyz=values=>{
    const b=Buffer.alloc(20);b.write('XYZ ');values.forEach((x,i)=>fixed(b,8+4*i,x));return b;
  };
  const white=[.9642,1,.8249],desc=Buffer.alloc(91+description.length);
  desc.write('desc');desc.writeUInt32BE(description.length+1,8);desc.write(description,12);
  const n=key==='linear'?0:4096,curve=Buffer.alloc(12+2*n);
  curve.write('curv');curve.writeUInt32BE(n,8);
  for(let i=0;i<n;i++)curve.writeUInt16BE(Math.round(65535*decode(i/(n-1))),12+i*2);
  const tags={desc,cprt:Buffer.from('text\0\0\0\0Local AI Hub\0'),wtpt:xyz(white)};
  for(const [i,c] of [...'rgb'].entries()){
    tags[c+'XYZ']=xyz([matrix[i],matrix[i+3],matrix[i+6]]);
    tags[c+'TRC']=curve;
  }
  const entries=Object.entries(tags),header=Buffer.alloc(132+entries.length*12),parts=[header];
  header.writeUInt32BE(0x02100000,8);header.write('mntrRGB XYZ ',12);
  [2026,12,31,0,0,0].forEach((v,i)=>header.writeUInt16BE(v,24+i*2));
  header.write('acspMSFT',36);header.writeUInt32BE(1,64);
  white.forEach((v,i)=>fixed(header,68+4*i,v));
  header.writeUInt32BE(entries.length,128);
  let offset=header.length;
  entries.forEach(([name,data],i)=>{
    const j=132+i*12,pad=Buffer.alloc((4-data.length%4)%4);
    header.write(name,j);header.writeUInt32BE(offset,j+4);header.writeUInt32BE(data.length,j+8);
    parts.push(data,pad);offset+=data.length+pad.length;
  });
  header.writeUInt32BE(offset);
  const result={matrix,bytes:Buffer.concat(parts),curves:Array(3).fill(key==='linear'?linear:gamma)};
  profiles.set(key,result);
  return result;
}
function embedded(b){
  if(!b)return 'srgb';
  for(const k of ['srgb','linear','p3'])if(profile(k).bytes.equals(b))return k;
  const fail=()=>{throw Error('Use an RGB matrix ICC profile with supported tone curves for 16-bit editing.');};
  if(b.length<132||b.readUInt32BE(0)!==b.length||b.toString('ascii',16,24)!=='RGB XYZ '||b.toString('ascii',36,40)!=='acsp'||b.readUInt32BE(128)>256)fail();
  const tags=new Map();
  for(let i=0;i<b.readUInt32BE(128);i++){
    const j=132+12*i;
    if(j+12>b.length)fail();
    const name=b.toString('ascii',j,j+4),pos=b.readUInt32BE(j+4),len=b.readUInt32BE(j+8);
    if(pos+len>b.length||/^[AD]2[B0-9]/.test(name))fail();
    tags.set(name,b.subarray(pos,pos+len));
  }
  const matrix=[],curves=[];
  for(const [i,c] of [...'rgb'].entries()){
    const xyz=tags.get(c+'XYZ'),v=tags.get(c+'TRC');
    if(!xyz||xyz.length<20||xyz.toString('ascii',0,4)!=='XYZ '||!v||v.length<12)fail();
    for(let j=0;j<3;j++)matrix[3*j+i]=xyz.readInt32BE(8+j*4)/65536;
    const type=v.toString('ascii',0,4);
    if(type==='curv'){
      const n=v.readUInt32BE(8);
      if(n>65536||12+n*2>v.length)fail();
      const at=j=>v.readUInt16BE(12+j*2);
      curves.push(!n?linear:n===1?table(x=>x**(at(0)/256)):table(x=>{
        const p=x*(n-1),a=Math.floor(p);
        return (at(a)+(p-a)*(at(Math.ceil(p))-at(a)))/65535;
      }));
    }else if(type==='para'){
      const kind=v.readUInt16BE(8),count=[1,3,4,5,7][kind];
      if(!count||12+4*count>v.length)fail();
      const [g,a=1,b=0,c=0,d=-b/a,e=0,f=0]=Array.from({length:count},(_,j)=>v.readInt32BE(12+j*4)/65536);
      const lut=table(x=>x>=d?(a*x+b)**g+(kind===2?c:e):kind===2?c:c*x+f);
      if(lut.some(y=>!Number.isFinite(y)))fail();
      curves.push(lut);
    }else fail();
  }
  return {matrix,curves};
}
function inverse([a,b,c,d,e,f,g,h,i]){
  const det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
  return [e*i-f*h,c*h-b*i,b*f-c*e,f*g-d*i,a*i-c*g,c*d-a*f,d*h-e*g,b*g-a*h,a*e-b*d].map(x=>x/det);
}
function convert(pixels,from,to){
  if(from===to)return;
  const {matrix:m,curves:[r,g,b]}=typeof from==='string'?profile(from):from;
  const inv=inverse(profile(to).matrix);
  const t=m.map((_,i)=>{
    const j=i-i%3,k=i%3;
    return inv[j]*m[k]+inv[j+1]*m[k+3]+inv[j+2]*m[k+6];
  });
  for(let i=0;i<pixels.length;i+=4){
    const x=r[pixels[i]],y=g[pixels[i+1]],z=b[pixels[i+2]];
    for(let k=0;k<3;k++){
      const j=3*k,v=clamp(t[j]*x+t[j+1]*y+t[j+2]*z);
      pixels[i+k]=Math.round(65535*(to==='linear'?v:encode(v)));
    }
  }
}
module.exports={profile,embedded,convert};
