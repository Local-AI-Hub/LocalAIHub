// Flood only touching pixels. Repeated colors on another object stay independent.
function connected(rgba,w,h,seed,tolerance){
  const x=Math.min(w-1,Math.floor(seed[0]*w)), y=Math.min(h-1,Math.floor(seed[1]*h)), first=y*w+x;
  const limit=tolerance*tolerance*4*255*255;
  const result=new Uint8Array(w*h),seen=new Uint8Array(w*h),queue=new Int32Array(w*h);
  let head=0,tail=0;
  function consider(i){
    if(seen[i])return;
    seen[i]=1;
    let sum=0;
    for(let c=0;c<4;c++)sum+=(rgba[4*i+c]-rgba[4*first+c])**2;
    if(sum>limit)return;
    result[i]=255;queue[tail++]=i;
  }
  consider(first);
  while(head<tail){
    const i=queue[head++],col=i%w;
    if(col)consider(i-1);if(col+1<w)consider(i+1);
    if(i>=w)consider(i-w);if(i+w<w*h)consider(i+w);
  }
  return result;
}
// Estimate the background from the box perimeter, then grow through similar
// connected colors. This is the offline method for a contrasting backdrop.
function contrastSubject(rgba,w,h){
  const histogram=new Map();
  const code=i=>(rgba[4*i]>>4)*256+(rgba[4*i+1]>>4)*16+(rgba[4*i+2]>>4);
  function count(i){const k=code(i);histogram.set(k,(histogram.get(k)||0)+1);}
  for(let x=0;x<w;x++){count(x);count((h-1)*w+x);}
  for(let y=1;y<h-1;y++){count(y*w);count(y*w+w-1);}
  const palette=[...histogram].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([k])=>[(k>>8)*16+8,((k>>4)&15)*16+8,(k&15)*16+8]);
  const visited=new Uint8Array(w*h),out=new Uint8Array(w*h).fill(255),queue=new Int32Array(w*h);
  let head=0,tail=0;
  function visit(i){
    if(visited[i])return;
    visited[i]=1;
    if(rgba[i*4+3]>8 && !palette.some(rgb=>rgb.reduce((sum,v,c)=>sum+(v-rgba[4*i+c])**2,0)<42*42))return;
    out[i]=0;queue[tail++]=i;
  }
  for(let x=0;x<w;x++){visit(x);visit((h-1)*w+x);}
  for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1);}
  while(head<tail){
    const i=queue[head++],x=i%w;
    if(x)visit(i-1);if(x+1<w)visit(i+1);if(i>=w)visit(i-w);if(i+w<w*h)visit(i+w);
  }
  return out;
}
module.exports={connected,contrastSubject};
