const cutout=require('./cutout.cjs');
const finite=(v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi;
const clamp=v=>Math.min(1,Math.max(0,v));
function points(value,min,max){
  if(!Array.isArray(value)||value.length<min||value.length>max||value.some(p=>!Array.isArray(p)||p.length!==2||!p.every(x=>finite(x,0,1))))throw Error('Use normalized points within the image.');
  return value.map(p=>p.slice());
}
function selection(s){
  if(!s||!['rectangle','ellipse','freehand','color','all','bezier','matte'].includes(s.shape))throw Error('Choose a supported selection.');
  const out={shape:s.shape,feather:s.feather??0,invert:!!s.invert};
  if(!finite(out.feather,0,.5))throw Error('Use feather from 0 to 0.5 of the image width.');
  if(s.shape==='bezier')out.contours=cutout.contours(s.contours);
  else if(s.shape==='matte'){
    if(typeof s.filePath!=='string'||!(/^[A-Za-z]:[\\/]/).test(s.filePath)||/[\x00-\x1f]/.test(s.filePath)||!(/\.png$/i).test(s.filePath))throw Error('Choose a local grayscale PNG for the alpha channel.');
    out.filePath=s.filePath;
  }else if(s.shape==='color'){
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
  if(v.refine){
    const {radius=.008,strength=0,decontaminate=0}=v.refine;
    if(!finite(radius,.0001,.1)||!finite(strength,0,1)||!finite(decontaminate,0,1))throw Error('Choose a valid refinement radius and strengths between zero and one.');
    out.refine={radius,strength,decontaminate};
    if(v.refine.regions?.length)out.refine.regions=require('./photoFinish.cjs').validateAdjustments({mask:v.refine.regions}).mask;
  }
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
  if(v.channels){
    if(typeof v.channels!=='object'||Array.isArray(v.channels)||Object.keys(v.channels).some(k=>!['red','green','blue'].includes(k)))throw Error('Choose red, green or blue curves.');
    const channels={};
    for(const [key,curve] of Object.entries(v.channels)){
      if(curve==null)continue;
      if(!Array.isArray(curve))throw Error('Supply control points for the channel curve.');
      channels[key]=effects({curve}).curve;
    }
    if(Object.keys(channels).length)out.channels=channels;
  }
  if(v.blend&&!['normal','multiply','screen','overlay','darken','lighten'].includes(v.blend))throw Error('Choose a supported blend mode.');
  if(v.blend)out.blend=v.blend;
  return out;
}
function distance(x,y,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],t=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1));
  return Math.hypot(x-a[0]-dx*t,y-a[1]-dy*t);
}
function coverage(s,w,h,data,top,max=255){
  const rows=data.length/(4*w),mask=new Uint8Array(rows*w),ps=s.points?.map(([x,y])=>[x*w,y*h]);
  const color=s.color&&[1,3,5].map(i=>parseInt(s.color.slice(i,i+2),16)*max/255);
  const feather=(s.feather||0)*w;
  const polygons=s.shape==='bezier'?s.contours.map(nodes=>cutout.flatten(nodes,w,h)):s.shape==='freehand'?[ps]:null;
  const soft=polygons && s.shape==='bezier'?Math.max(.5,feather):feather;
  if(s.shape==='matte'&&!s.plane)throw Error('The alpha channel could not be read. Relink its PNG in the media bin.');
  let crossings=[],edgeDistances;
  for(let i=0;i<mask.length;i++){
    const col=i%w,x=col+.5,y=top+Math.floor(i/w)+.5;
    if(polygons&&col===0){
      crossings=[];
      edgeDistances=soft?new Float32Array(w).fill(soft):null;
      for(const polygon of polygons)for(let j=0,k=polygon.length-1;j<polygon.length;k=j++){
        const a=polygon[k],b=polygon[j];
        if((a[1]>y)!==(b[1]>y))crossings.push(a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]));
        if(!soft||y<Math.min(a[1],b[1])-soft||y>Math.max(a[1],b[1])+soft)continue;
        const left=Math.max(0,Math.floor(Math.min(a[0],b[0])-soft)),right=Math.min(w-1,Math.ceil(Math.max(a[0],b[0])+soft));
        for(let xi=left;xi<=right;xi++)edgeDistances[xi]=Math.min(edgeDistances[xi],distance(xi+.5,y,a,b));
      }
      crossings.sort((a,b)=>b-a);
    }
    let v=1;
    if(s.shape==='color'){
      const d=Math.hypot(data[i*4]-color[0],data[i*4+1]-color[1],data[i*4+2]-color[2])/(max*Math.sqrt(3));
      v=s.feather?clamp(.5+(s.tolerance-d)/s.feather):Number(d<=s.tolerance);
    }else if(s.shape==='matte'){
      v=cutout.matteSample(s.plane,col,top+Math.floor(i/w),w,h);
    }else if(ps||polygons){
      let d;
      if(polygons){
        while(crossings.length&&crossings.at(-1)<=x)crossings.pop();
        d=(crossings.length%2?1:-1)*(edgeDistances?edgeDistances[col]:1);
      }else{
        const [a,b]=ps,rx=Math.max(.001,Math.abs(b[0]-a[0])/2),ry=Math.max(.001,Math.abs(b[1]-a[1])/2);
        const dx=Math.abs(x-(a[0]+b[0])/2),dy=Math.abs(y-(a[1]+b[1])/2);
        d=s.shape==='ellipse'?(1-Math.hypot(dx/rx,dy/ry))*Math.min(rx,ry):Math.min(rx-dx,ry-dy);
      }
      const softness=polygons?soft:feather;
      v=softness?clamp(.5+d/(s.shape==='bezier'?2*softness:softness)):Number(d>=0);
    }
    mask[i]=Math.round(255*(s.invert?1-v:v));
  }
  for(const brush of s.paint||[]){
    const band=require('./photoFinish.cjs').maskBand([brush],w,h,top,rows);
    for(let i=0;i<mask.length;i++)mask[i]=Math.round(brush.mode==='erase'?mask[i]*(1-band[i]/255):mask[i]+(255-mask[i])*band[i]/255);
  }
  return mask;
}
const tables=new WeakMap();
function curveTables(fx,max){
  if(!fx.levels&&!fx.curve&&!fx.channels)return null;
  const cached=tables.get(fx);
  if(cached?.max===max)return cached.luts;
  function apply(curve,x){
    if(!curve)return x;
    const j=curve.findIndex(p=>p[0]>=x),b=curve[j],a=curve[Math.max(0,j-1)];
    return a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]||1);
  }
  const make=curve=>(max===255?Uint8Array:Uint16Array).from({length:max+1},(_,i)=>{
    let x=i/max;
    if(fx.levels){const {black,white,gamma}=fx.levels;x=clamp((x-black)/(white-black))**(1/gamma);}
    return Math.round(apply(curve,apply(fx.curve,x))*max);
  });
  const common=make();
  const luts=['red','green','blue'].map(k=>fx.channels?.[k]?make(fx.channels[k]):common);
  tables.set(fx,{max,luts});
  return luts;
}
function processBand(data,w,h,top,fx,max=255){
  const mask=fx.mask&&coverage(fx.mask,w,h,data,top,max);
  if(mask&&fx.refine)cutout.refine(mask,data,w,fx.refine,top,h);
  if(fx.adjustments)require('./photoFinish.cjs').adjustBand(data,w,h,top,fx.adjustments,max);
  const luts=curveTables(fx,max);
  for(let i=0;i<data.length;i+=4){
    if(luts)for(let k=0;k<3;k++)data[i+k]=luts[k][data[i+k]];
    if(mask)data[i+3]=Math.round(data[i+3]*mask[i/4]/255);
  }
}
function blendColor(d,s,mode){return mode==='multiply'?s*d:mode==='screen'?s+d-s*d:mode==='overlay'?(d<=.5?2*d*s:1-2*(1-d)*(1-s)):mode==='darken'?Math.min(d,s):mode==='lighten'?Math.max(d,s):s;}
function composite(base,layer,mode,max=255){
  for(let i=0;i<base.length;i+=4){
    const a=layer[i+3]/max,b=base[i+3]/max,out=a+b*(1-a);
    if(!a)continue;
    for(let k=0;k<3;k++){
      const s=layer[i+k]/max,d=base[i+k]/max;
      const blend=blendColor(d,s,mode);
      base[i+k]=Math.round(max*(a*(1-b)*s+a*b*blend+(1-a)*b*d)/out);
    }
    base[i+3]=Math.round(max*out);
  }
}
module.exports={selection,effects,coverage,processBand,composite,blendColor};

