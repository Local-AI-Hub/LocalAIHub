const {morph,composite}=require('../shared/layerEffects.cjs');

// Approximate a Gaussian by repeated sliding box passes on coverage only.
function blur(alpha,w,h,r){
  const line=new Int32Array(Math.max(w,h)+1);
  for(let pass=0;pass<6;pass++){
    const vertical=pass%2,n=vertical?h:w,step=vertical?w:1;
    for(let y=0;y<(vertical?w:h);y++){
      const start=vertical?y:y*w;
      for(let i=0;i<n;i++)line[i+1]=line[i]+alpha[start+i*step];
      for(let i=0;i<n;i++)alpha[start+i*step]=Math.round((line[Math.min(n,i+r+1)]-line[Math.max(0,i-r)])/(2*r+1));
    }
  }
}
function style(data,fx,w,h,profile){
  const deep=data instanceof Uint16Array,max=deep?65535:255;
  if(!fx)return data;
  if(fx.overlay||fx.bevel){
    const {overlay:o,bevel:b}=fx;
    const rgb=color=>{
      const p=Uint16Array.from([1,3,5].map(i=>parseInt(color.slice(i,i+2),16)*257).concat(65535));
      if(deep)require('./photoICC').convert(p,'srgb',profile);
      return Array.from(p,v=>v*max/65535);
    };
    const a=o&&rgb(o.color),z=o&&rgb(o.end),theta=(o?.angle||0)*Math.PI/180,dx=Math.cos(theta),dy=Math.sin(theta);
    const r=b?.radius||1,beta=(b?.angle||0)*Math.PI/180;
    const alpha=(x,y)=>x<0||x>=w||y<0||y>=h?0:data[4*(y*w+x)+3]/max;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=4*(y*w+x);if(!data[i+3])continue;
      const t=.5+((x/(w-1||1)-.5)*dx+(y/(h-1||1)-.5)*dy)/(Math.abs(dx)+Math.abs(dy));
      const light=b?b.amount*((alpha(x+r,y)-alpha(x-r,y))*Math.cos(beta)+(alpha(x,y+r)-alpha(x,y-r))*Math.sin(beta)):0;
      for(let k=0;k<3;k++){
        let v=data[i+k];
        if(o)v+=o.opacity*(a[k]+(z[k]-a[k])*t-v);
        data[i+k]=Math.round(Math.max(0,Math.min(max,v+light*(light>0?max-v:v))));
      }
    }
  }
  let out;
  for(const key of ['shadow','glow','outline']){
    const effect=fx[key];
    if(!effect?.opacity)continue;
    out??=deep?new Uint16Array(data.length):Buffer.alloc(data.length);
    const {color,radius,opacity,x=0,y=0}=effect;
    const alpha=new (deep?Uint16Array:Uint8Array)(w*h);
    for(let i=0;i<alpha.length;i++)alpha[i]=data[4*i+3];
    if(key==='outline')morph(alpha,w,radius);
    else blur(alpha,w,h,Math.max(1,Math.round(radius/2)));
    let rgb=[1,3,5].map(j=>parseInt(color.slice(j,j+2),16));
    if(deep){
      rgb=Uint16Array.from([...rgb,255],n=>n*257);
      require('./photoICC').convert(rgb,'srgb',profile);
    }
    for(let row=Math.max(0,y);row<Math.min(h,h+y);row++)for(let col=Math.max(0,x);col<Math.min(w,w+x);col++){
      const i=4*(row*w+col);
      const a=alpha[(row-y)*w+col-x]/max*opacity*(1-data[i+3]/max);
      if(!a)continue;
      const b=out[i+3]/max*(1-a);
      for(let c=0;c<3;c++)out[i+c]=Math.round((rgb[c]*a+out[i+c]*b)/(a+b));
      out[i+3]=Math.round(max*(a+b));
    }
  }
  if(fx.fillOpacity!=null&&fx.fillOpacity!==1)for(let i=3;i<data.length;i+=4)data[i]=Math.round(data[i]*fx.fillOpacity);
  if(!out)return data;
  composite(out,data,'normal',max);
  return out;
}
function interact(base,ink,fx,s,w,max){
  const gate=fx?.blendIf,paint=s?.brush?.paint;
  const wet=paint&&paint!=='normal';
  if(!gate&&!wet)return;
  const h=base.length/4/w;
  // Use the stroke direction as the pickup direction, with no feedback
  // from the current dab into the original editable layer.
  const dx=wet?(s.points.at(-1)[0]-s.points[0][0])*w:0,dy=wet?(s.points.at(-1)[1]-s.points[0][1])*h:0;
  const step=wet?s.width*w*.6/(Math.hypot(dx,dy)||1):0;
  for(let i=0;i<ink.length;i+=4){
    if(!ink[i+3])continue;
    if(wet){
      const x=Math.max(0,Math.min(w-1,i/4%w-Math.round(step*dx)));
      const y=Math.max(0,Math.min(h-1,Math.floor(i/4/w)-Math.round(step*dy)));
      const j=4*(x+y*w),mix=(paint==='mixer'?.5:1)*base[j+3]/max;
      if(paint==='smudge')ink[i+3]=Math.round(ink[i+3]*mix);
      for(let c=0;c<3;c++)ink[i+c]=Math.round(ink[i+c]+(base[j+c]-ink[i+c])*mix);
    }
    if(gate){
      const p=gate.underlying?base:ink;
      const v=(.2126*p[i]+.7152*p[i+1]+.0722*p[i+2])/max;
      const d=Math.min(v-gate.low,gate.high-v);
      ink[i+3]=Math.round(ink[i+3]*(gate.softness?Math.max(0,Math.min(1,.5+d/gate.softness)):Number(d>=0)));
    }
  }
}
function lens(data,w,h,f,mask){
  const src=Buffer.isBuffer(data)?Buffer.from(data):data.slice();
  const cx=(w-1)/2,cy=(h-1)/2;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=4*(y*w+x),m=f.opacity*(mask?mask[i/4]/(mask instanceof Uint16Array?65535:255):1);
    const k=1+f.amount*((x-cx)**2+(y-cy)**2)/(cx*cx+cy*cy||1);
    const u=cx+(x-cx)*k,v=cy+(y-cy)*k;
    const X=Math.floor(u),Y=Math.floor(v),tx=u-X,ty=v-Y;
    let alpha=(1-m)*src[i+3],red=alpha*src[i],green=alpha*src[i+1],blue=alpha*src[i+2];
    for(let b=0;b<2;b++)for(let a=0;a<2;a++){
      if(X+a<0||X+a>=w||Y+b<0||Y+b>=h)continue;
      const j=4*((Y+b)*w+X+a),weight=m*(a?tx:1-tx)*(b?ty:1-ty)*src[j+3];
      alpha+=weight;red+=weight*src[j];green+=weight*src[j+1];blue+=weight*src[j+2];
    }
    if(alpha){data[i]=Math.round(red/alpha);data[i+1]=Math.round(green/alpha);data[i+2]=Math.round(blue/alpha);}
    data[i+3]=Math.round(alpha);
  }
}
module.exports={style,lens,interact};
