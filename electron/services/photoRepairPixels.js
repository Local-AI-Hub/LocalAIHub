const {point}=require('../shared/cutout.cjs');

function brushMask(width,height,{strokes,radius,hardness=.8}) {
  if(!Array.isArray(strokes)||!strokes.length||strokes.length>100||
     !Number.isFinite(radius)||radius<=0||radius>.25||!Number.isFinite(hardness)||hardness<0||hardness>1)
    throw Error('Paint a repair with a valid brush size and hardness.');
  let count=0;
  const mask=new Uint8Array(width*height),r=Math.max(.5,radius*width);
  const fade=Math.max(.5,r*(1-hardness));
  for(const points of strokes){
    if(!Array.isArray(points)||!points.length||(count+=points.length)>8000||!points.every(point))
      throw Error('Use up to 8,000 brush points inside the photo.');
    let prev=points[0];
    for(const next of points){
      const ax=prev[0]*(width-1),ay=prev[1]*(height-1),bx=next[0]*(width-1),by=next[1]*(height-1);
      const dx=bx-ax,dy=by-ay,length=dx*dx+dy*dy;
      // Intersect each scan line with the expanded segment before testing distance.
      for(let y=Math.max(0,Math.ceil(Math.min(ay,by)-r));y<=Math.min(height-1,Math.floor(Math.max(ay,by)+r));y++){
        const clamp=t=>Math.max(0,Math.min(1,t));
        const x1=dy?ax+dx*clamp((y-r-ay)/dy):ax,x2=dy?ax+dx*clamp((y+r-ay)/dy):bx;
        const end=Math.min(width-1,Math.floor(Math.max(x1,x2)+r));
        for(let x=Math.max(0,Math.ceil(Math.min(x1,x2)-r));x<=end;x++){
          const t=length?clamp(((x-ax)*dx+(y-ay)*dy)/length):0;
          const distance=Math.hypot(x-ax-t*dx,y-ay-t*dy);
          const i=y*width+x;
          mask[i]=Math.max(mask[i],Math.round(255*clamp((r-distance+.5)/fade)));
        }
      }
      prev=next;
    }
  }
  return mask;
}

function bounds(mask,width,height) {
  let left=width,right=-1,top=height,bottom=-1;
  for(let i=0;i<mask.length;i++)if(mask[i]){
    const x=i%width,y=Math.floor(i/width);
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  if(right<0)throw Error('The repair area is empty. Paint a stroke or make a visible selection.');
  return {left,top,width:right-left+1,height:bottom-top+1};
}

// Choose a nearby clean texture for each disconnected spot by matching its rim.
// When a spot reaches every usable donor, boundary interpolation still works.
function spotDonors(image,mask,rect){
  const {width:w,height:h,pixels}=image,{width,height,left,top}=rect;
  const ids=new Int32Array(width*height),queue=new Int32Array(ids.length),offsets=[null];
  const index=i=>(top+Math.floor(i/width))*w+left+i%width;
  for(let start=0;start<ids.length;start++){
    if(ids[start]||!mask[index(start)])continue;
    const id=offsets.length;
    let end=1,minX=w,maxX=0,minY=h,maxY=0;
    ids[start]=id;queue[0]=start;
    const rim=[];
    for(let head=0;head<end;head++){
      const i=queue[head],p=index(i),x=p%w,y=Math.floor(p/w);
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
      function visit(n,j){
        if(!mask[n]){if(pixels[4*n+3])rim.push(n);return;}
        if(!ids[j]){ids[j]=id;queue[end++]=j;}
      }
      if(x>0)visit(p-1,i-1);if(x+1<w)visit(p+1,i+1);
      if(y>0)visit(p-w,i-width);if(y+1<h)visit(p+w,i+width);
    }
    const candidates=[];
    if(rim.length){
      for(const scale of [1,1.5,2.5])for(let sy=-1;sy<=1;sy++)for(let sx=-1;sx<=1;sx++){
        if(!sx&&!sy)continue;
        const dx=sx*Math.ceil((maxX-minX+2)*scale),dy=sy*Math.ceil((maxY-minY+2)*scale);
        if(minX+dx<0||maxX+dx>=w||minY+dy<0||maxY+dy>=h)continue;
        let score=0,n=0;
        for(let r=0;r<rim.length;r+=Math.max(1,Math.ceil(rim.length/80))){
          const p=rim[r],x=p%w+dx,y=Math.floor(p/w)+dy,q=y*w+x;
          if(x<0||x>=w||y<0||y>=h||mask[q]||!pixels[4*q+3])continue;
          for(let c=0;c<3;c++)score+=(pixels[4*q+c]-pixels[4*p+c])**2;
          n++;
        }
        if(n)candidates.push({dx,dy,score:score/n+.001*Math.hypot(dx,dy)});
      }
    }
    const best=candidates.sort((a,b)=>a.score-b.score).find(({dx,dy})=>{
      for(let i=0;i<end;i++){
        const q=index(queue[i])+dy*w+dx;
        if(mask[q]||pixels[4*q+3]===0)return false;
      }
      return true;
    });
    offsets.push(best);
  }
  return {ids,offsets};
}

// Carry boundary colors (fallback) or boundary color differences (sampled heal)
// inward. Sampled healing retains the donor's high-frequency texture.
function sampleRepair(image,mask,rect,options) {
  const {pixels,width:w,height:h}=image,{width,height,left,top}=rect;
  const spot=options.mode==='spot',clone=options.mode==='clone';
  const anchor=options.origin||options.strokes?.[0]?.[0]||[(left+(width-1)/2)/Math.max(1,w-1),(top+(height-1)/2)/Math.max(1,h-1)];
  if(!spot&&(!point(anchor)||!point(options.sample)))throw Error('Choose a sample point inside the photo.');
  const dx=spot?0:Math.round((options.sample[0]-anchor[0])*(w-1));
  const dy=spot?0:Math.round((options.sample[1]-anchor[1])*(h-1));
  const donors=spot?spotDonors(image,mask,rect):null;
  const deep=pixels instanceof Uint16Array,data=deep?new Uint16Array(width*height*4):Buffer.alloc(width*height*4);
  const state=clone?null:new Uint8Array(width*height);
  const field=clone?null:new Float32Array(width*height*3);
  const queue=clone?null:new Int32Array(width*height);
  let tail=0,painted=false;
  function neighbors(x,y,visit){
    if(x>0)visit(x-1,y);if(x+1<w)visit(x+1,y);
    if(y>0)visit(x,y-1);if(y+1<h)visit(x,y+1);
  }
  function donor(x,y,ox,oy){
    return x+ox<0||x+ox>=w||y+oy<0||y+oy>=h?-1:4*((y+oy)*w+x+ox);
  }
  for(let i=0;i<width*height;i++){
    const offset=spot?donors.offsets[donors.ids[i]]:null,ox=offset?.dx??dx,oy=offset?.dy??dy;
    const fill=spot&&!offset;
    const x=left+i%width,y=top+Math.floor(i/width),j=y*w+x,s=donor(x,y,ox,oy);
    if(!mask[j]||s<0)continue;
    if(!fill)for(let c=0;c<3;c++)data[i*4+c]=pixels[s+c];
    data[i*4+3]=Math.round(mask[j]*(spot?pixels[4*j+3]:pixels[s+3])/255);
    if(!data[i*4+3])continue;
    painted=true;
    if(clone)continue;
    state[i]=1;
    let weight=0;
    neighbors(x,y,(nx,ny)=>{
      const n=ny*w+nx,ns=donor(nx,ny,ox,oy);
      if(mask[n]||ns<0||!pixels[n*4+3]||!pixels[ns+3])return;
      for(let c=0;c<3;c++)field[i*3+c]+=pixels[n*4+c]-(fill?0:pixels[ns+c]);
      weight++;
    });
    if(weight){
      for(let c=0;c<3;c++)field[i*3+c]/=weight;
      state[i]=2;queue[tail++]=i;
    }
  }
  if(!painted)throw Error('The sample falls outside visible pixels. Choose another sample or repair area.');
  if(clone)return data;
  if(!tail&&spot)throw Error('Spot healing needs visible pixels beside the damaged area.');
  for(let head=0;head<tail;){
    const end=tail;
    // Compute one complete wave before making it available to the next one.
    while(head<end){
      const i=queue[head++],x=i%width,y=Math.floor(i/width);
      neighbors(left+x,top+y,(nx,ny)=>{
        const col=nx-left,row=ny-top;
        if(col<0||col>=width||row<0||row>=height)return;
        const j=row*width+col;
        if(state[j]!==1)return;
        let n=0;
        neighbors(nx,ny,(sx,sy)=>{
          if(sx<left||sx>=left+width||sy<top||sy>=top+height)return;
          const k=(sy-top)*width+sx-left;
          if(state[k]!==2)return;
          for(let c=0;c<3;c++)field[j*3+c]+=field[k*3+c];
          n++;
        });
        for(let c=0;c<3;c++)field[j*3+c]/=n;
        state[j]=3;queue[tail++]=j;
      });
    }
    for(let i=end;i<tail;i++)state[queue[i]]=2;
  }
  for(let i=0;i<state.length;i++)if(state[i]){
    if(spot&&state[i]!==2)throw Error('Part of the spot has no surrounding samples. Paint a smaller area.');
    for(let c=0;c<3;c++)data[i*4+c]=Math.max(0,Math.min(deep?65535:255,Math.round(data[i*4+c]+field[i*3+c])));
  }
  return data;
}
const {Worker,workerData,parentPort}=require('worker_threads');
// Use a short-lived worker so a large repair does not stall the editor or the
// shared hardware-monitor worker. Electron's bootstrap also works inside ASAR.
function renderBrushRepair(image,selection,options){
  const transfer=image.pixels.byteLength===image.pixels.buffer.byteLength?[image.pixels.buffer]:[];
  return new Promise((resolve,reject)=>{
    const worker=new Worker('require('+JSON.stringify(__filename)+')',{eval:true,
      name:'photo-repair',workerData:{task:'repair',image,selection,options},transferList:transfer});
    worker.once('message',result=>result.error?reject(Error(result.error)):resolve(result));
    worker.once('error',()=>reject(Error('The repair worker could not finish. Try a smaller repair area.')));
    worker.once('exit',code=>{if(code)reject(Error('The repair worker stopped before finishing.'));});
  });
}
if(parentPort&&workerData?.task==='repair'){
  try{
    const {image,selection,options}=workerData;
    const mask=selection||brushMask(image.width,image.height,options);
    const rect=bounds(mask,image.width,image.height),data=sampleRepair(image,mask,rect,options);
    parentPort.postMessage({rect,data},[data.buffer]);
  }catch(e){parentPort.postMessage({error:e.message});}
}
module.exports={renderBrushRepair,bounds};
