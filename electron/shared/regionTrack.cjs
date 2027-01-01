// Normalized source coordinates, clip-local frames. Also used for manual fixes.
function position(region,frame){
  const keys=region.keys;
  if(!keys?.length)return {x:region.x,y:region.y};
  const i=keys.findIndex(k=>k.frame>=frame);
  if(i<=0){const {x,y}=keys[i<0?keys.length-1:i];return {x,y};}
  const a=keys[i-1],b=keys[i],p=(frame-a.frame)/(b.frame-a.frame);
  return {x:a.x+(b.x-a.x)*p,y:a.y+(b.y-a.y)*p};
}
function slice(grade,start,end){
  if(grade?.stack){
    const {stack,...base}=grade;
    return {...slice(base,start,end),stack:stack.map(s=>s.type==='region'?slice({secondary:s},start,end).secondary:s)};
  }
  const s=grade?.secondary;
  if(s?.planeKeys?.length){
    const pin={points:s.points,keys:s.planeKeys};
    return {...grade,secondary:{...s,planeKeys:require('./videoFx.cjs').slice({pin},start,end).pin.keys}};
  }
  if(!s?.keys?.length)return grade;
  const key=f=>({frame:f-start,...position(s,f)});
  const keys=[key(start),...s.keys.filter(k=>k.frame>start&&k.frame<end-1).map(k=>({...k,frame:k.frame-start}))];
  if(end-start>1)keys.push(key(end-1));
  return {...grade,secondary:{...s,keys}};
}
module.exports={position,slice};
