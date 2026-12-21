const {visibleObjects}=require('../shared/studio.cjs');
const T=require('three');
const {number,check}=require('../shared/stage.cjs');
const {world}=require('./characterService');
const vec=a=>new T.Vector3(...a);
const sub=(a,b)=>a.clone().sub(b);
// Closest points on two finite segments, including parallel and degenerate bones.
function distance(a,b,c,d){
 const u=sub(b,a),v=sub(d,c),w=sub(a,c);
 const A=u.dot(u),B=u.dot(v),C=v.dot(v),D=u.dot(w),E=v.dot(w);
 const clamp=t=>Math.min(1,Math.max(0,t));
 const det=A*C-B*B;
 let s=det>1e-12?clamp((B*E-C*D)/det):0;
 const t=C?clamp((B*s+E)/C):0;
 s=A?clamp((B*t-D)/A):0;
 return w.addScaledVector(u,s).addScaledVector(v,-t).length();
}
function surface(scene,o,f){
 const matrix=world(scene,o,f),inv=matrix.clone().invert();
 const scale=new T.Vector3().setFromMatrixScale(matrix);
 if(o.type==='sphere'){
  const center=new T.Vector3().setFromMatrixPosition(matrix);
  return (a,b)=>distance(a,b,center,center)-Math.max(...scale.toArray())*.5;
 }
 if(o.landscape){
  const {n,heights}=o.landscape;
  return (a,b)=>{
   const start=a.clone().applyMatrix4(inv),end=b.clone().applyMatrix4(inv);
   let gap=Infinity;
   for(let j=0;j<=16;j++){
    const p=start.clone().lerp(end,j/16);
    if(Math.abs(p.x)>2||Math.abs(p.y)>2)continue;
    const u=(p.x+2)*n/4,v=(p.y+2)*n/4,x=Math.min(n-1,Math.floor(u)),y=Math.min(n-1,Math.floor(v));
    const height=i=>heights[i*(n+1)+x]*(1-u+x)+heights[i*(n+1)+x+1]*(u-x);
    gap=Math.min(gap,scale.z*(p.z-height(y)*(1-v+y)-height(y+1)*(v-y)));
   }
   return gap;
  };
 }
 const half=o.type==='plane'?vec([2,2,.001]):vec([.5,.5,.5]);
 return (a,b)=>{
  const x=a.clone().applyMatrix4(inv),y=b.clone().applyMatrix4(inv);
  const metric=t=>{
   const p=x.clone().lerp(y,t);
   if(o.type==='cylinder'){
    // Distance to a capped cylinder. Enclose elliptical sections conservatively.
    const radial=Math.max(0,Math.hypot(p.x,p.y)-.5)*Math.min(scale.x,scale.y);
    return Math.hypot(radial,Math.max(0,Math.abs(p.z)-.5)*scale.z);
   }
   const d=sub(p,p.clone().clamp(half.clone().negate(),half)).multiply(scale);
   return d.length();
  };
  let lo=0,hi=1;
  for(let i=0;i<14;i++){
   const l=(lo*2+hi)/3,r=(lo+2*hi)/3;
   if(metric(l)<metric(r))hi=r;else lo=l;
  }
  return Math.min(metric(0),metric(1),metric((lo+hi)/2));
 };
}
async function inspect(scene,p,ctx){
 const start=number(p.start??0,0,100000,true),end=number(p.end??start,start,start+299,true);
 const radius=number(p.radius??.045,.001,1),tolerance=number(p.tolerance??.015,0,.5);
 check(p.ids===undefined||Array.isArray(p.ids),'Use a list of character IDs.');
 const actors=visibleObjects(scene).filter(o=>o.rig&&o.clip===-1&&o.visible&&(!p.ids||p.ids.includes(o.id)));
 check(actors.length>0&&actors.length<=10,'Select one to ten posed characters.');
 const props=visibleObjects(scene).filter(o=>o.visible&&['box','plane','sphere','cylinder'].includes(o.type)&&(!p.target||o.id===p.target));
 check(!p.target||props.length,'Choose a primitive collision surface.');
 const groups=new Map();
 let tests=0;
 function report(a,b,gap,f,kind){
  if(gap>tolerance)return;
  const key=JSON.stringify([a,b,kind]),r=groups.get(key)||{a,b,kind,start:f,minimum:Infinity,frames:0};
  if(r.last!==f)r.frames++;
  r.last=f;
  if(gap<r.minimum){r.minimum=gap;r.frame=f;}
  groups.set(key,r);
 }
 for(let f=start;f<=end;f++){
  if(f%4===0)await new Promise(r=>setImmediate(r));
  const segments=[];
  for(const o of actors){
   const pose=await ctx.pose(o,f),map=o.rig.map||{};
   for(const [a,b] of [['hips','spine'],['spine','head'],...['left','right'].flatMap(s=>[['hips',s+'Thigh'],[s+'Thigh',s+'Shin'],[s+'Shin',s+'Foot'],['spine',s+'Arm'],[s+'Arm',s+'Forearm'],[s+'Forearm',s+'Hand']])]){
    const x=pose.transforms[map[a]],y=pose.transforms[map[b]];
    if(x&&y)segments.push({id:o.id,a,b,x:vec(x.position),y:vec(y.position),name:o.id+'/'+b});
   }
  }
  check(segments.length,'Map body joints before checking collisions.');
  const surfaces=props.map(o=>[o.id,surface(scene,o,f)]);
  tests+=segments.length*(segments.length+surfaces.length);
  check(tests<=300000,'Narrow the inspection range or select a surface.');
  for(const [i,a] of segments.entries()){
   for(const [id,metric] of surfaces)report(a.name,id,metric(a.x,a.y)-radius,f,'surface');
   for(const b of segments.slice(i+1)){
    const self=a.id===b.id;
    if(self&&(p.self===false||[a.a,a.b].some(k=>k===b.a||k===b.b)))continue;
    report(a.name,b.name,distance(a.x,a.y,b.x,b.y)-radius*2,f,self?'self':'characters');
   }
  }
 }
 const events=[...groups.values()].sort((a,b)=>a.minimum-b.minimum);
 return {total:events.length,penetrations:events.filter(x=>x.minimum<0).length,events:events.slice(0,100)};
}
module.exports={inspect,distance};
