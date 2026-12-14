const fields = ['brightness','contrast','saturation','temperature'];

function validateAdjustments(value) {
  const result = {};
  for (const field of fields) {
    const amount = value[field] ?? 0;
    if (!Number.isFinite(amount) || Math.abs(amount)>1) throw Error('Choose adjustments between -1 and 1.');
    result[field] = amount;
  }
  if (value.mask != null) {
    let count = 0;
    if (!Array.isArray(value.mask) || value.mask.length>100) throw Error('Use up to 100 mask strokes.');
    result.mask = value.mask.map(({radius,points})=>{
      if (!Number.isFinite(radius)||radius<.001||radius>.5) throw Error('Choose a brush radius between 0.1% and 50% of the image width.');
      if (!Array.isArray(points)||!points.length||(count+=points.length)>8000) throw Error('Use up to 8,000 mask points.');
      return {radius,points:points.map(p=>{
        if (!Array.isArray(p)||p.length!==2||!p.every(v=>Number.isFinite(v)&&v>=0&&v<=1)) throw Error('Paint inside the source image.');
        return [...p];
      })};
    });
  }
  return result;
}

// A full-strength center tapers to zero at the brush radius. Overlapping
// strokes take the strongest coverage so paint speed does not affect exposure.
function maskBand(strokes,w,h,top,rows) {
  const mask = new Uint8Array(rows*w);
  for (const {points,radius} of strokes) {
    const r=Math.max(1,radius*w);
    let ax=points[0][0]*(w-1), ay=points[0][1]*(h-1);
    for(const [nx,ny] of points) {
      const bx=nx*(w-1),by=ny*(h-1),dx=bx-ax,dy=by-ay,length=dx*dx+dy*dy;
      const minY=Math.max(top,Math.ceil(Math.min(ay,by)-r)), maxY=Math.min(top+rows-1,Math.floor(Math.max(ay,by)+r));
      for(let y=minY;y<=maxY;y++) {
        // Restrict each scanline to the portion of the segment within a radius vertically.
        const a=dy?(y-r-ay)/dy:0,b=dy?(y+r-ay)/dy:1;
        const lo=Math.max(0,Math.min(a,b)),hi=Math.min(1,Math.max(a,b));
        const left=ax+dx*lo,right=ax+dx*hi;
        const minX=Math.max(0,Math.ceil(Math.min(left,right)-r)),maxX=Math.min(w-1,Math.floor(Math.max(left,right)+r));
        for(let x=minX;x<=maxX;x++) {
          const t=length?Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/length)):0;
          const strength=1-Math.min(1,Math.hypot(x-ax-dx*t,y-ay-dy*t)/r);
          const i=(y-top)*w+x;
          mask[i]=Math.max(mask[i],Math.round(255*strength*strength*(3-2*strength)));
        }
      }
      ax=bx;ay=by;
    }
  }
  return mask;
}

function adjustBand(data,w,h,top,adjustments,max=255) {
  const {brightness,contrast,saturation,temperature,mask}=adjustments;
  const coverage=mask && maskBand(mask,w,h,top,data.length/(4*w));
  const gain=2**(contrast*2),offset=max*(.5*(1-gain)+brightness);
  for(let i=0;i<data.length;i+=4) {
    const mix=coverage?coverage[i/4]/255:1;
    if(!mix)continue;
    const luma=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
    for(let c=0;c<3;c++) {
      const old=data[i+c],color=luma+(old-luma)*(1+saturation);
      const changed=Math.max(0,Math.min(max,color*gain+offset+(1-c)*temperature*64*max/255));
      data[i+c]=Math.round(old+mix*(changed-old));
    }
  }
}
module.exports={fields,validateAdjustments,adjustBand,maskBand};
