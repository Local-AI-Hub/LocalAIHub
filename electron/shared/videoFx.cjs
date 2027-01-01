const {position}=require('./regionTrack.cjs');
function n(v,a=0,b=1){
  if(!Number.isFinite(v)||v<a||v>b)throw Error('Choose an effect value between '+a+' and '+b+'.');
  return v;
}
const point=p=>({x:n(p.x),y:n(p.y)});
function quad(points){
  if(!Array.isArray(points)||points.length!==4)throw Error('Place four corners clockwise from top left.');
  const q=points.map(point);
  q.forEach((a,i)=>{
    const b=q[(i+1)%4],c=q[(i+2)%4];
    if((b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x)<.0001)throw Error('Keep all four corners separated and convex.');
  });
  return q;
}
function validate(f,c,kind){
  const visual=kind==='visual',o={};
  if(c.gap||!visual&&kind!=='picture'&&kind!=='overlay')throw Error('Choose a picture or overlay for effects.');
  function keys(arr,parse,limit=64,end=c.frames-1){
    if(!Array.isArray(arr)||arr.length>limit)throw Error('Use at most '+limit+' effect keys.');
    let prev=-1;
    return arr.map(k=>{
      if(!Number.isInteger(k.frame)||k.frame<=prev||k.frame>end)throw Error('Keep effect keys ordered within the clip.');
      prev=k.frame;return {frame:prev,...parse(k)};
    });
  }
  if(f.blend!=null){
    if(visual||!['multiply','screen','addition','difference'].includes(f.blend))throw Error('Choose a supported overlay or picture blend.');
    o.blend=f.blend;
  }
  if(f.lens){
    if(f.pin||f.stabilize)throw Error('Use lens correction separately from pinning and stabilization.');
    o.lens={radial:n(f.lens.radial??0,-.5,.5),skew:n(f.lens.skew??0,-.25,.25),crop:n(f.lens.crop??1,1,2)};
  }
  if(f.key){
    const {color='#00ff00',tolerance=.22,softness=.12,spill=.65,matte}=f.key;
    if(!/^#[0-9a-f]{6}$/i.test(color))throw Error('Choose a hex key color.');
    o.key={color,tolerance:n(tolerance),softness:n(softness),spill:n(spill),matte:!!matte};
  }
  for(const name of ['mask','stabilize'])if(f[name]){
    const r=f[name];
    if(name==='stabilize'&&!visual&&kind!=='picture')throw Error('Stabilize a main picture clip.');
    o[name]={...point(r),rx:n(r.rx,.01,1),ry:n(r.ry,.01,1),keys:keys(r.keys||[],point),
      ...(name==='mask'?{invert:!!r.invert,feather:n(r.feather??.2),matte:!!r.matte}:{crop:n(r.crop??1.1,1,2),strength:n(r.strength??1)})};
  }
  if(f.pin){
    if(f.stabilize)throw Error('Choose stabilization or corner pinning.');
    if(visual)throw Error('Corner pin belongs on a replacement overlay.');
    o.pin={points:quad(f.pin.points),keys:keys(f.pin.keys||[],k=>({points:quad(k.points)}))};
  }
  if(f.ramp){
    if(!visual&&kind!=='picture'||c.freeze||c.speed)throw Error('Reset constant speed and freeze before adding a speed ramp.');
    const k=keys(f.ramp.keys,v=>({speed:n(v.speed,.25,4)}),16,c.frames);
    if(!k.length||k[0].frame!==0)throw Error('Start the speed curve at frame zero.');
    o.ramp={keys:k,flow:!!f.ramp.flow,phase:n(f.ramp.phase??0)};
  }
  return o;
}
function speed(r,f){
  const i=r.keys.findIndex(k=>k.frame>f);
  if(i<0)return r.keys.at(-1).speed;
  const a=r.keys[i-1],b=r.keys[i];
  return a.speed+(b.speed-a.speed)*(f-a.frame)/(b.frame-a.frame);
}
function offset(r,f){
  let total=r.phase||0;
  for(const [i,a] of r.keys.entries()){
    if(f<=a.frame)break;
    const end=Math.min(f,r.keys[i+1]?.frame??f);
    total+=(end-a.frame)*(a.speed+speed(r,end))/2;
  }
  return total;
}
function corners(pin,f){
  return pin.keys?.length?pin.points.map((_,i)=>position({keys:pin.keys.map(k=>({frame:k.frame,...k.points[i]}))},f)):pin.points;
}
function slice(f,start,end){
  const out={...f};
  for(const name of ['mask','stabilize','pin']){
    const r=f[name];
    if(!r?.keys?.length)continue;
    const at=frame=>({frame:frame-start,...(name==='pin'?{points:corners(r,frame)}:position(r,frame))});
    out[name]={...r,keys:[at(start),...r.keys.filter(k=>k.frame>start&&k.frame<end-1).map(k=>({...k,frame:k.frame-start})),...(end-start>1?[at(end-1)]:[])]};
  }
  if(f.ramp){
    const r=f.ramp,at=frame=>({frame:frame-start,speed:speed(r,frame)});
    const keys=[at(start),...r.keys.filter(k=>k.frame>start&&k.frame<end).map(k=>({...k,frame:k.frame-start}))];
    if(keys.at(-1).speed!==speed(r,end))keys.push(at(end));
    out.ramp={...r,keys,phase:offset(r,start)%1};
  }
  return out;
}
module.exports={validate,offset,speed,corners,slice,quad};
