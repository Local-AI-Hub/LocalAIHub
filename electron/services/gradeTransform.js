const fs=require('fs-extra');
const path=require('path');
const {createHash}=require('crypto');
const clamp=x=>Math.min(1,Math.max(0,x));
const pq=x=>((.8359375+18.8515625*x**.1593017578125)/(1+18.6875*x**.1593017578125))**78.84375;
function inversePq(x){
  const a=x**(1/78.84375);
  return (Math.max(0,a-.8359375)/(18.8515625-18.6875*a))**(1/.1593017578125);
}
const rec=x=>x<.018?4.5*x:1.099*x**.45-.099;
const inverseRec=x=>x<.081?x/4.5:((x+.099)/1.099)**(1/.45);
const srgb=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
// Sony S-Log3 full code values. S-Gamut3.Cine and BT.2020 matrices target linear BT.709.
const slog=x=>x*1023>=171.2102946929?.19*10**((x*1023-420)/261.5)-.01:(x*1023-95)*.01125/(171.2102946929-95);
const cineTo709=[[1.626947,-.540138,-.086809],[-.178515,1.41794,-.239425],[-.044436,-.195919,1.240355]];
const to709=[[1.66049,-.58764,-.07285],[-.12455,1.1329,-.00835],[-.01815,-.10058,1.11873]];
const to2020=[[.627404,.329283,.043313],[.069097,.91954,.011363],[.016391,.088013,.895596]];
const convert=(rgb,m)=>m.map(row=>row.reduce((v,k,i)=>v+k*rgb[i],0));
function transform(rgb,input,working){
  if(input===working)return rgb;
  if(input==='pq'){
    const linear=convert(rgb.map(inversePq),to709).map(v=>v*100);
    const peak=Math.max(...linear);
    // Shared shoulder above 75 cd/m² keeps channel ratios through highlight roll-off.
    const scale=peak>.75?(1-.25*Math.exp(-4*(peak-.75)))/peak:1;
    return linear.map(x=>clamp(rec(x*scale)));
  }
  const linear=input==='slog3'?convert(rgb.map(slog),cineTo709):rgb.map(input==='srgb'?srgb:inverseRec);
  if(working==='pq')return convert(linear,to2020).map(x=>pq(clamp(x*.01)));
  return linear.map(x=>clamp(rec(x)));
}
function primary(rgb,g){
  return rgb.map((v,i)=>clamp((v+(g.lift?.[i]||0)*(1-v))*2**(g.gain?.[i]||0))**(2**-(g.gamma?.[i]||0)));
}
function cube(size,fn){
  const lines=['LUT_3D_SIZE '+size];
  for(let i=0;i<size**3;i++){
    const coord=[i%size,Math.floor(i/size)%size,Math.floor(i/(size*size))].map(k=>k/(size-1));
    lines.push(fn(coord,i).map(v=>v.toFixed(8)).join(' '));
  }
  return lines.join('\n')+'\n';
}
function parseCube(text,intensity){
  let size;
  const rows=[];
  for(const line of text.split(/\r?\n/)){
    const clean=line.split('#')[0].trim();
    if(!clean||/^TITLE\s/.test(clean))continue;
    const parts=clean.split(/\s+/);
    if(parts[0]==='LUT_3D_SIZE'&&!size&&parts.length===2){
      size=Number(parts[1]);
      if(!Number.isInteger(size)||size<2||size>65)throw Error('Use a 3D .cube LUT between 2 and 65 points per axis.');
    }else if(/^DOMAIN_(MIN|MAX)$/.test(parts[0])){
      if(parts.length!==4||parts.slice(1).some(v=>Number(v)!==(parts[0]==='DOMAIN_MIN'?0:1)))throw Error('Use a .cube LUT with a 0 to 1 domain.');
    }else{
      const values=parts.map(Number);
      if(!size||rows.length>=size**3||parts.length!==3||values.some(v=>!Number.isFinite(v)||Math.abs(v)>64))
        throw Error('Choose a valid 3D .cube LUT with RGB rows.');
      rows.push(values);
    }
  }
  if(!size||rows.length!==size**3)throw Error('The LUT is incomplete. Check its grid size.');
  return cube(size,(rgb,i)=>rgb.map((v,k)=>clamp(v+(rows[i][k]-v)*intensity)));
}
async function readCube(lut){
  const info=await fs.stat(lut.filePath).catch(()=>null);
  if(!info?.isFile()||info.size>16*1024**2)throw Error('Relink the .cube LUT or choose a file under 16 MB.');
  return parseCube(await fs.readFile(lut.filePath,'utf8'),lut.intensity);
}
async function table(dir,settings,make){
  const name=createHash('sha256').update(JSON.stringify(settings)).digest('hex')+'.cube';
  const file=path.join(dir,name);
  if(!await fs.pathExists(file))await fs.writeFile(file,await make());
  return 'lut3d=file='+name+':interp=tetrahedral';
}
function center(s,axis){
  const keys=s.keys;
  if(!keys)return s[axis];
  let result=String(keys.at(-1)[axis]);
  for(let i=keys.length-2;i>=0;i--){
    const a=keys[i],b=keys[i+1];
    const value=a[axis]+'+('+ (b[axis]-a[axis])+')*max(0,N-'+a.frame+')/'+(b.frame-a.frame);
    result='if(lt(N,'+b.frame+'),'+value+','+result+')';
  }
  return result;
}
function secondary(s){
  const dx='((X/W-('+center(s,'x')+'))/'+s.rx+')',dy='((Y/H-('+center(s,'y')+'))/'+s.ry+')';
  const distance='sqrt('+dx+'^2+'+dy+'^2)';
  const weight=s.feather?'clip((1-'+distance+')/'+s.feather+',0,1)':'lte('+distance+',1)';
  const y='(.2126*r(X,Y)+.7152*g(X,Y)+.0722*b(X,Y))';
  const parts=['r','g','b'].map((ch,i)=>{
    const v=ch+'(X,Y)';
    const corrected='(('+y+'+('+v+'-'+y+')*'+s.saturation+')*'+2**s.exposure+'+('+(s.tint[i]*65535)+'))';
    return ch+"='clip("+v+'+('+corrected+'-'+v+')*('+(s.invert?'1-':'')+weight+"),0,65535)'";
  });
  return 'geq='+parts.join(':')+":a='alpha(X,Y)':interpolation=nearest";
}
const matrix=space=>space==='pq'?'bt2020':'bt709';
const rgb=(input,range)=>'scale=in_range='+range+':in_color_matrix='+matrix(input)+':out_range=full,format=gbrap16le';
const yuv=space=>'scale=in_range=full:out_color_matrix='+matrix(space)+':out_range=limited,format=yuva444p10le';
async function gradeChain(g={},working,dir,fx,preview){
  const {input='709',range='auto',lift,gamma,gain,lut}=g;
  const list=[rgb(input,range)];
  if(input!==working||lift||gamma||gain)
    list.push(await table(dir,{input,working,lift,gamma,gain},()=>cube(33,v=>primary(transform(v,input,working),g))));
  if(lut?.intensity)list.push(await table(dir,lut,()=>readCube(lut)));
  if(g.secondary)list.push(secondary(g.secondary));
  if(fx?.key||fx?.mask)list.push(require('./editorFx').matte(fx,preview).slice(1));
  list.push(yuv(working));
  return list.join(',');
}
module.exports={gradeChain,readCube,parseCube,transform,primary,matrix};
