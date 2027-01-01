const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {png}=require('./photoCompositeService');
const {readPlane}=require('./photoMatte');
const design=require('../shared/photoDesign.cjs');
const clamp=x=>Math.max(0,Math.min(1,x));
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const tick=async signal=>{await new Promise(setImmediate);signal?.throwIfAborted();};

async function gradient(f,w,h,signal){
  const pixels=Buffer.alloc(w*h*4),table=Buffer.alloc(4097*4);
  const stops=f.stops.map(s=>[s.at,[...rgb(s.color),255*s.opacity]]);
  for(let i=0,j=0;i<=4096;i++){
    const t=i/4096;
    while(j<stops.length-1&&stops[j][0]<t)j++;
    const [a,start]=stops[Math.max(0,j-1)],[b,end]=stops[j],mix=clamp((t-a)/(b-a||1));
    for(let k=0;k<4;k++)table[i*4+k]=Math.round(start[k]+(end[k]-start[k])*mix);
  }
  const x0=f.from[0]*w,y0=f.from[1]*h,dx=f.to[0]*w-x0,dy=f.to[1]*h-y0,d=dx*dx+dy*dy;
  for(let y=0;y<h;y++){
    if(y%128===0)await tick(signal);
    for(let x=0;x<w;x++){
      const u=x+.5-x0,v=y+.5-y0,t=f.type==='linear'?(u*dx+v*dy)/d:Math.sqrt((u*u+v*v)/d);
      pixels.writeUInt32LE(table.readUInt32LE(4*Math.round(4096*clamp(t))),4*(w*y+x));
    }
  }
  return pixels;
}

// Inverse of a square-to-quad homography. Each mesh cell maps its exact
// source interval. Mesh uses affine triangles to keep shared edges continuous.
function inverse([a,b,c,d]){
  const dx=b[0]-d[0],dy=b[1]-d[1],ex=c[0]-d[0],ey=c[1]-d[1];
  const sx=a[0]-b[0]-c[0]+d[0],sy=a[1]-b[1]-c[1]+d[1],det=dx*ey-dy*ex;
  const g=(sx*ey-sy*ex)/det,h=(dx*sy-dy*sx)/det;
  const A=b[0]*(1+g)-a[0],B=c[0]*(1+h)-a[0],C=a[0];
  const D=b[1]*(1+g)-a[1],E=c[1]*(1+h)-a[1],F=a[1];
  return [E-F*h,C*h-B,B*F-C*E,F*g-D,A-C*g,C*D-A*F,D*h-E*g,B*g-A*h,A*E-B*D];
}
async function warp(input,grid,w,h,signal){
  const {pixels:p,width:sw,height:sh}=input,out=p instanceof Uint16Array?new Uint16Array(w*h*4):Buffer.alloc(w*h*4);
  const n=grid.columns??Math.sqrt(grid.points.length),rows=grid.points.length/n;
  for(let j=0;j<rows-1;j++)for(let i=0;i<n-1;i++){
    const k=j*n+i,points=grid.points,[a,b,c,d]=[k,k+1,k+n,k+n+1].map(q=>points[q]);
    const fourth=(x,y,z)=>x.map((v,t)=>y[t]+z[t]-v);
    const maps=n===2?[inverse([a,b,c,d])]:[inverse([a,b,c,fourth(a,b,c)]),inverse([fourth(d,b,c),b,c,d])];
    for(const [index,m] of maps.entries()){
      const xs=[a,b,c,d].map(q=>q[0]*w),ys=[a,b,c,d].map(q=>q[1]*h);
      const left=Math.floor(Math.min(...xs)),right=Math.ceil(Math.max(...xs)),bottom=Math.ceil(Math.max(...ys));
      for(let y=Math.floor(Math.min(...ys));y<bottom;y++){
        if(y%128===0)await tick(signal);
        for(let x=left;x<right;x++){
          const X=(x+.5)/w,Y=(y+.5)/h,den=m[6]*X+m[7]*Y+m[8];
          if(!den)continue;
          const u=(m[0]*X+m[1]*Y+m[2])/den,v=(m[3]*X+m[4]*Y+m[5])/den;
          if(u<0||v<0||u>1||v>1||n>2&&(index?u+v<1-1e-9:u+v>1+1e-9))continue;
          const sx=Math.max(0,Math.min(sw-1,(i+u)*sw/(n-1)-.5)),sy=Math.max(0,Math.min(sh-1,(j+v)*sh/(rows-1)-.5));
          const x0=Math.floor(sx),y0=Math.floor(sy),tx=sx-x0,ty=sy-y0;
          const start=4*(x0+sw*y0),rx=x0+1<sw?4:0,ry=y0+1<sh?4*sw:0;
          const aa=p[start+3]*(1-tx)*(1-ty),ab=p[start+rx+3]*tx*(1-ty),ac=p[start+ry+3]*(1-tx)*ty,ad=p[start+rx+ry+3]*tx*ty;
          const sum=aa+ab+ac+ad,o=4*(y*w+x);
          if(sum)for(let z=0;z<3;z++)out[o+z]=Math.round((aa*p[start+z]+ab*p[start+rx+z]+ac*p[start+ry+z]+ad*p[start+rx+ry+z])/sum);
          out[o+3]=Math.round(sum);
        }
      }
    }
  }
  return out;
}
async function paint(s,w,h,signal){
  const b=s.brush,r=Math.max(.65,s.width*w/2),color=rgb(s.color);
  const bound=b.tip==='square'?1.42:1;
  const xs=s.points.map(p=>p[0]*w),ys=s.points.map(p=>p[1]*h);
  const x0=Math.floor(Math.min(...xs)-r*bound-1),y0=Math.floor(Math.min(...ys)-r*bound-1);
  const width=Math.ceil(Math.max(...xs)+r*bound+1)-x0,height=Math.ceil(Math.max(...ys)+r*bound+1)-y0;
  const data=Buffer.alloc(width*height*4);
  const angle=(b.angle||0)*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
  let cost=0,dabs=0;
  function dab(x,y,pressure){
    const radius=Math.max(.5,r*(['size','both'].includes(b.pressure)?pressure:1));
    const flow=b.flow*(['opacity','both'].includes(b.pressure)?pressure:1);
    if((cost+=(bound*radius*2+2)**2)>300000000)throw Error('Shorten the stroke or increase brush spacing.');
    if(!pressure&&b.pressure!=='off')return;
    for(let j=Math.floor(y-bound*radius);j<=Math.ceil(y+bound*radius);j++)for(let i=Math.floor(x-bound*radius);i<=Math.ceil(x+bound*radius);i++){
      const dx=i+.5-x,dy=j+.5-y;
      const u=dx*cos+dy*sin,v=(dy*cos-dx*sin)/(b.aspect||1);
      const distance=b.tip==='square'?Math.max(Math.abs(u),Math.abs(v)):Math.sqrt(u*u+v*v);
      const mix=flow*clamp((radius+.5-distance)/Math.max(1,radius*(1-b.hardness)));
      if(!mix)continue;
      const o=4*((j-y0)*width+i-x0);
      data[o]=color[0];data[o+1]=color[1];data[o+2]=color[2];data[o+3]=Math.round(data[o+3]+(255-data[o+3])*mix);
    }
  }
  const pressure=i=>s.pressures?.[i]??1,step=Math.max(.5,2*r*b.spacing);
  dab(xs[0],ys[0],pressure(0));
  let distance=step;
  for(let i=1;i<xs.length;i++){
    const dx=xs[i]-xs[i-1],dy=ys[i]-ys[i-1],length=Math.hypot(dx,dy);
    for(;distance<=length;distance+=step){
      if(++dabs%256===0)await tick(signal);
      const t=distance/length;
      dab(xs[i-1]+t*dx,ys[i-1]+t*dy,pressure(i-1)*(1-t)+pressure(i)*t);
    }
    distance-=length;
  }
  return {width,height,data,pts:[[x0,y0],[x0+width,y0+height]]};
}

async function prepare(layers,w,h,dir,signal){
  let bytes=0;
  for(const s of layers){
    if(!design.special(s))continue;
    if(s.path)s.route=design.pathPixels(s,w,h);
    if(!(s.brush||s.warp||typeof s.fill==='object'&&s.fill))continue;
    await fs.ensureDir(dir);
    const file=path.join(dir,randomUUID()+'.png');
    if(s.brush){
      const plate=await paint(s,w,h,signal);
      await png(file,plate.data,plate.width,plate.height,signal);
      s.shape='image';s.filePath=file;s.pts=plate.pts;
    }else{
      const [a,b]=s.pts,width=Math.max(1,Math.round(Math.abs(a[0]-b[0]))),height=Math.max(1,Math.round(Math.abs(a[1]-b[1])));
      const data=s.warp?await warp(await readPlane(s.filePath,dir,false,undefined,signal),s.warp,width,height,signal):await gradient(s.fill,width,height,signal);
      await png(file,data,width,height,signal);
      if(s.warp)s.filePath=file;else s.texture=file;
    }
    if((bytes+=(await fs.stat(file)).size)>1024**3)throw Error('Reduce the number of large design layers to stay within 1 GB of temporary images.');
  }
}
module.exports={prepare,paint,warp,gradient};
