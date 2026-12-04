const finite=(v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi;
const clamp=v=>Math.min(1,Math.max(0,v));
function points(value,min,max){
  if(!Array.isArray(value)||value.length<min||value.length>max||value.some(p=>!Array.isArray(p)||p.length!==2||!p.every(x=>finite(x,0,1))))throw Error('Use normalized points within the image.');
  return value.map(p=>p.slice());
}
function selection(s){
  if(!s||!['rectangle','ellipse','freehand','color','all'].includes(s.shape))throw Error('Choose a supported selection.');
  const out={shape:s.shape,feather:s.feather??0,invert:!!s.invert};
  if(!finite(out.feather,0,.5))throw Error('Use feather from 0 to 0.5 of the image width.');
  if(s.shape==='color'){
    if(!/^#[a-f0-9]{6}$/i.test(s.color)||!finite(s.tolerance??.1,0,1))throw Error('Choose a hex color and tolerance between zero and one.');
    Object.assign(out,{color:s.color,tolerance:s.tolerance??.1});
  }else if(s.shape!=='all')out.points=points(s.points,s.shape==='freehand'?3:2,s.shape==='freehand'?256:2);
  if(s.paint){
    if(!Array.isArray(s.paint)||s.paint.length>100)throw Error('Use at most 100 mask brush strokes.');
    let count=0;
    out.paint=s.paint.map(p=>{
      const ps=points(p.points,1,2048);
      if((count+=ps.length)>8000||!finite(p.radius,.001,.5)||!['paint','erase'].includes(p.mode))throw Error('Choose valid mask brush strokes.');
      return {mode:p.mode,radius:p.radius,points:ps};
    });
  }
  return out;
}
function effects(v){
  const out={};
  if(v.mask)out.mask=selection(v.mask);
  if(v.adjustments)out.adjustments=require('./photoFinish.cjs').validateAdjustments(v.adjustments);
  if(v.levels){
    const {black=0,white=1,gamma=1}=v.levels;
    if(!finite(black,0,1)||!finite(white,0,1)||white<=black||!finite(gamma,.1,10))throw Error('Use ordered black and white levels and gamma from 0.1 to 10.');
    out.levels={black,white,gamma};
  }
  if(v.curve){
    out.curve=points(v.curve,2,16);
    if(out.curve[0][0]!==0||out.curve.at(-1)[0]!==1||out.curve.some((p,i)=>i&&p[0]<=out.curve[i-1][0]))throw Error('Order curve points from input 0 through 1.');
  }
  if(v.blend&&!['normal','multiply','screen','overlay','darken','lighten'].includes(v.blend))throw Error('Choose a supported blend mode.');
  if(v.blend)out.blend=v.blend;
  return out;
}
function distance(x,y,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],t=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1));
  return Math.hypot(x-a[0]-dx*t,y-a[1]-dy*t);
}
function coverage(s,w,h,data,top){
  const rows=data.length/(4*w),mask=new Uint8Array(rows*w),ps=s.points?.map(([x,y])=>[x*w,y*h]);
  const color=s.color&&[1,3,5].map(i=>parseInt(s.color.slice(i,i+2),16));
  const feather=s.feather*w;
  let crossings=[],edgeDistances;
  for(let i=0;i<mask.length;i++){
    const col=i%w,x=col+.5,y=top+Math.floor(i/w)+.5;
    if(s.shape==='freehand'&&col===0){
      crossings=[];
      edgeDistances=feather?new Float32Array(w).fill(feather):null;
      for(let j=0,k=ps.length-1;j<ps.length;k=j++){
        const a=ps[k],b=ps[j];
        if((a[1]>y)!==(b[1]>y))crossings.push(a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]));
        if(!feather||y<Math.min(a[1],b[1])-feather||y>Math.max(a[1],b[1])+feather)continue;
        const left=Math.max(0,Math.floor(Math.min(a[0],b[0])-feather)),right=Math.min(w-1,Math.ceil(Math.max(a[0],b[0])+feather));
        for(let xi=left;xi<=right;xi++)edgeDistances[xi]=Math.min(edgeDistances[xi],distance(xi+.5,y,a,b));
      }
      crossings.sort((a,b)=>b-a);
    }
    let v=1;
    if(s.shape==='color'){
      const d=Math.hypot(data[i*4]-color[0],data[i*4+1]-color[1],data[i*4+2]-color[2])/(255*Math.sqrt(3));
      v=s.feather?clamp(.5+(s.tolerance-d)/s.feather):Number(d<=s.tolerance);
    }else if(ps){
      let d;
      if(s.shape==='freehand'){
        while(crossings.length&&crossings.at(-1)<=x)crossings.pop();
        d=(crossings.length%2?1:-1)*(edgeDistances?edgeDistances[col]:1);
      }else{
        const [a,b]=ps,rx=Math.max(.001,Math.abs(b[0]-a[0])/2),ry=Math.max(.001,Math.abs(b[1]-a[1])/2);
        const dx=Math.abs(x-(a[0]+b[0])/2),dy=Math.abs(y-(a[1]+b[1])/2);
        d=s.shape==='ellipse'?(1-Math.hypot(dx/rx,dy/ry))*Math.min(rx,ry):Math.min(rx-dx,ry-dy);
      }
      v=feather?clamp(.5+d/feather):Number(d>=0);
    }
    mask[i]=Math.round(255*(s.invert?1-v:v));
  }
  for(const brush of s.paint||[]){
    const band=require('./photoFinish.cjs').maskBand([brush],w,h,top,rows);
    for(let i=0;i<mask.length;i++)mask[i]=Math.round(brush.mode==='erase'?mask[i]*(1-band[i]/255):mask[i]+(255-mask[i])*band[i]/255);
  }
  return mask;
}
function processBand(data,w,h,top,fx){
  const mask=fx.mask&&coverage(fx.mask,w,h,data,top);
  if(fx.adjustments)require('./photoFinish.cjs').adjustBand(data,w,h,top,fx.adjustments);
  const lut=Uint8Array.from({length:256},(_,i)=>{
    let x=i/255;
    if(fx.levels){const {black,white,gamma}=fx.levels;x=clamp((x-black)/(white-black))**(1/gamma);}
    if(fx.curve){const j=fx.curve.findIndex(p=>p[0]>=x),b=fx.curve[j],a=fx.curve[Math.max(0,j-1)];x=a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]||1);}
    return Math.round(x*255);
  });
  for(let i=0;i<data.length;i+=4){
    for(let k=0;k<3;k++)data[i+k]=lut[data[i+k]];
    if(mask)data[i+3]=Math.round(data[i+3]*mask[i/4]/255);
  }
}
function composite(base,layer,mode){
  for(let i=0;i<base.length;i+=4){
    const a=layer[i+3]/255,b=base[i+3]/255,out=a+b*(1-a);
    if(!a)continue;
    for(let k=0;k<3;k++){
      const s=layer[i+k]/255,d=base[i+k]/255;
      const blend=mode==='multiply'?s*d:mode==='screen'?s+d-s*d:mode==='overlay'?(d<=.5?2*d*s:1-2*(1-d)*(1-s)):mode==='darken'?Math.min(d,s):mode==='lighten'?Math.max(d,s):s;
      base[i+k]=Math.round(255*(a*(1-b)*s+a*b*blend+(1-a)*b*d)/out);
    }
    base[i+3]=Math.round(255*out);
  }
}
module.exports={selection,effects,processBand,composite};

