function geometry(s,w,h) {
  const pts=s.points.map(([x,y])=>[x*w,y*h]);
  const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
  const center=[(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2];
  if(s.shape==='arrow'){
    const [a,b]=pts, angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
    const head=Math.min(Math.hypot(b[1]-a[1],b[0]-a[0])*0.35,w*Math.max(0.025,4*s.width));
    const wing=offset=>[b[0]-head*Math.cos(angle+offset),b[1]-head*Math.sin(angle+offset)];
    pts.push(wing(0.55),b,wing(-0.55));
  }
  return {pts,center};
}
function translateLayers(strokes,ids,dx,dy,w,h){
  const selected=strokes.filter(s=>ids.includes(s.id));
  if(!selected.length||selected.some(s=>s.locked))throw Error('Select unlocked layers before moving them.');
  if(![dx,dy].every(Number.isFinite))throw Error('Enter a horizontal and vertical movement.');
  const points=selected.flatMap(s=>s.layout?[[s.layout.x/w,s.layout.y/h]]:s.points);
  const delta=[dx,dy].map((v,i)=>Math.max(-Math.min(...points.map(p=>p[i])),Math.min(1-Math.max(...points.map(p=>p[i])),v)));
  return strokes.map(s=>ids.includes(s.id)?s.layout?{...s,layout:{...s.layout,x:s.layout.x+delta[0]*w,y:s.layout.y+delta[1]*h}}:{...s,points:s.points.map(p=>p.map((v,i)=>v+delta[i]))}:s);
}
module.exports={geometry,translateLayers};