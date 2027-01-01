// Selection coordinates are local to the source image or the placed image layer.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const point = p => Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
function contours(value) {
  if (!Array.isArray(value) || !value.length || value.length > 32) throw Error('Use one to 32 closed path contours.');
  let count = 0;
  return value.map(nodes => {
    if (!Array.isArray(nodes) || nodes.length < 3 || (count += nodes.length) > 256) throw Error('Use at least three anchors per contour and up to 256 anchors in a path.');
    return nodes.map(({anchor, incoming = anchor, outgoing = anchor}) => {
      if (![anchor, incoming, outgoing].every(point)) throw Error('Keep anchors and handles within the image.');
      return {anchor: [...anchor], incoming: [...incoming], outgoing: [...outgoing]};
    });
  });
}
const mid = (a,b) => a.map((n,i) => (n+b[i])/2);
function split(a,b,c,d) {
  const ab=mid(a,b), bc=mid(b,c), cd=mid(c,d), abc=mid(ab,bc), bcd=mid(bc,cd);
  return [ab,abc,mid(abc,bcd),bcd,cd];
}
function flatten(nodes,w,h,closed=true) {
  const px = p => [p[0]*w,p[1]*h];
  const polygon=[px(nodes[0].anchor)];
  function segment(a,b,c,d,depth) {
    // Distance from the control polygon to a straight cubic at 1/3 and 2/3.
    const error=Math.max(...[0,1].flatMap(i => [Math.abs(3*b[i]-2*a[i]-d[i]),Math.abs(3*c[i]-a[i]-2*d[i])]));
    if (error < .75 || depth >= 10) { polygon.push(d); return; }
    const [ab,abc,m,bcd,cd]=split(a,b,c,d);
    segment(a,ab,abc,m,depth+1); segment(m,bcd,cd,d,depth+1);
  }
  nodes.forEach((n,i) => {
    if(!closed&&i===nodes.length-1)return;
    const next=nodes[(i+1)%nodes.length];
    segment(px(n.anchor),px(n.outgoing||n.anchor),px(next.incoming||next.anchor),px(next.anchor),0);
  });
  return polygon;
}
function matteSample(plane,x,y,w,h) {
  const u=clamp((x+.5)*plane.width/w-.5,0,plane.width-1), v=clamp((y+.5)*plane.height/h-.5,0,plane.height-1);
  const x0=Math.floor(u), y0=Math.floor(v), x1=Math.min(x0+1,plane.width-1), y1=Math.min(y0+1,plane.height-1);
  const pixels=plane.pixels, row=y0*plane.width, next=y1*plane.width;
  return ((pixels[row+x0]*(1-(u-x0))+pixels[row+x1]*(u-x0))*(1-(v-y0))+
    (pixels[next+x0]*(1-(u-x0))+pixels[next+x1]*(u-x0))*(v-y0))/(pixels instanceof Uint16Array?65535:255);
}
function radiusPixels(settings,width) {
  return settings && (settings.strength || settings.decontaminate) ? clamp(Math.ceil(settings.radius*width),1,64) : 0;
}
// Propagate the closest known interior and exterior colors in two sweeps.
// Coordinates are band-local. The renderer supplies unchanged neighboring rows.
function nearest(mask,w,inside) {
  const scale=mask instanceof Uint16Array?257:1;
  const ids=new Int32Array(mask.length).fill(-1);
  const distance=new Float32Array(mask.length).fill(Infinity);
  for(let i=0;i<mask.length;i++) if(inside ? mask[i]>=245*scale : mask[i]<=10*scale) { ids[i]=i; distance[i]=0; }
  function visit(i,j,cost) {
    if(distance[j]+cost<distance[i]) { distance[i]=distance[j]+cost; ids[i]=ids[j]; }
  }
  for(let i=0;i<mask.length;i++) {
    const x=i%w;
    if(x)visit(i,i-1,1);
    if(i>=w){visit(i,i-w,1);if(x)visit(i,i-w-1,Math.SQRT2);if(x<w-1)visit(i,i-w+1,Math.SQRT2);}
  }
  for(let i=mask.length-1;i>=0;i--){
    const x=i%w;
    if(x<w-1)visit(i,i+1,1);
    if(i+w<mask.length){visit(i,i+w,1);if(x)visit(i,i+w-1,Math.SQRT2);if(x<w-1)visit(i,i+w+1,Math.SQRT2);}
  }
  return {ids,distance};
}
function refine(mask,rgba,w,settings,top=0,fullHeight=mask.length/w) {
  const radius=radiusPixels(settings,w);
  if(!radius)return;
  const fg=nearest(mask,w,true), bg=nearest(mask,w,false), src=rgba instanceof Uint16Array?rgba.slice():new Uint8Array(rgba),max=src instanceof Uint16Array?65535:255;
  const height=mask.length/w;
  const regions=settings.regions?.length?require('./photoFinish.cjs').maskBand(settings.regions,w,fullHeight,top,height):null;
  for(let i=0;i<mask.length;i++){
    const weight=regions?regions[i]/255:1;
    if(!weight||fg.distance[i]>radius || bg.distance[i]>radius)continue;
    const fi=fg.ids[i], bi=bg.ids[i], dx=fi%w-bi%w, dy=Math.floor(fi/w)-Math.floor(bi/w);
    const length=Math.hypot(dx,dy)||1;
    // Step beyond the boundary so antialiased fringe pixels do not become color references.
    function interior(index,sign,field) {
      const step=Math.max(1,radius*.65)*sign/length;
      const x=clamp(Math.round(index%w+dx*step),0,w-1), y=clamp(Math.round(Math.floor(index/w)+dy*step),0,height-1);
      return field.distance[y*w+x]===0 ? y*w+x : index;
    }
    const f=4*interior(fi,1,fg), b=4*interior(bi,-1,bg), p=4*i;
    let dot=0,norm=0;
    for(let k=0;k<3;k++){const d=src[f+k]-src[b+k];dot+=(src[p+k]-src[b+k])*d;norm+=d*d;}
    const maskMax=mask instanceof Uint16Array?65535:255,prior=mask[i]/maskMax;
    const confidence=clamp((norm*(255/max)**2-100)/1200,0,1);
    const reach=clamp(1-Math.max(fg.distance[i],bg.distance[i])/(radius+1),0,1);
    const estimate=clamp(dot/(norm||1),0,1);
    let trust=confidence*reach;
    if(settings.fine){
      // Fine strands can extend well outside the coarse contour. Favor a
      // consistent two-color mixture over proximity to the original edge.
      let residual=0;
      for(let k=0;k<3;k++)residual+=(src[p+k]-src[b+k]-estimate*(src[f+k]-src[b+k]))**2;
      trust=confidence*Math.sqrt(reach)/(1+32*residual/(norm||1));
    }
    const alpha=prior+(estimate-prior)*settings.strength*trust*weight;
    mask[i]=Math.round(alpha*maskMax);
    if(alpha<=0||alpha>=1||!settings.decontaminate)continue;
    for(let k=0;k<3;k++){
      const unspilled=clamp((src[p+k]-(1-alpha)*src[b+k])/Math.max(alpha,.04),0,max);
      rgba[p+k]=Math.round(src[p+k]+(unspilled-src[p+k])*settings.decontaminate*weight);
    }
  }
}
module.exports={point,contours,split,flatten,matteSample,radiusPixels,refine};
