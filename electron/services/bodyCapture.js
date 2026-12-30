const T=require('three');
const {check,last,seconds}=require('../shared/performance.cjs');
const tracker=require('./motionCapture');
const {link,stamp}=require('./performanceService');
const V=(...p)=>new T.Vector3(...p);
const triple=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const midpoint=(a,b)=>a.clone().lerp(b,.5);
function camera({position,lookAt,fov,fovAxis="legacy",aspect=1,width,height,up=[0,0,1]}){
  check(triple(position)&&triple(lookAt)&&triple(up)&&Number.isFinite(fov)&&fov>=5&&fov<=160,'Give each camera a position, lookAt point, up vector and field of view from 5 to 160 degrees.');
  const origin=V(...position),forward=V(...lookAt).sub(origin).normalize();
  const right=forward.clone().cross(V(...up)).normalize(),vertical=right.clone().cross(forward);
  check(right.lengthSq()>.99,'Choose a nonzero viewing direction separate from camera up.');
  const size=2*Math.tan(fov*Math.PI/360);
  const ratio=width!=null||height!=null?width/height:aspect;
  check(['vertical','horizontal','legacy'].includes(fovAxis)&&Number.isFinite(ratio)&&ratio>0,'Choose vertical or horizontal fovAxis and positive image dimensions.');
  const sx=fovAxis==='vertical'?size*ratio:size,sy=fovAxis==='horizontal'?size/ratio:size;
  return ([x,y])=>({origin,dir:forward.clone().addScaledVector(right,(x-.5)*sx).addScaledVector(vertical,(.5-y)*sy).normalize()});
}
// Least distance between calibrated viewing rays, rejecting nearly parallel or rear intersections.
function intersection(a,b,tolerance){
  const w=a.origin.clone().sub(b.origin),dot=a.dir.dot(b.dir),den=1-dot*dot;
  if(den<.0025)return null;
  const s=(dot*w.dot(b.dir)-w.dot(a.dir))/den,t=dot*s+w.dot(b.dir);
  if(s<=0||t<=0)return null;
  const p=a.origin.clone().addScaledVector(a.dir,s),q=b.origin.clone().addScaledVector(b.dir,t);
  return p.distanceTo(q)<=tolerance?midpoint(p,q):null;
}
const ids=[11,12,13,14,15,16,23,24,25,26,27,28];
function reconstruct(views,settings,count,stats){
  const {confidence=.55,smoothing=.3,scale=1,yaw=0,tolerance=.12,maxGap=4}=settings;
  check([confidence,smoothing,scale,yaw,tolerance].every(Number.isFinite)&&confidence>0&&confidence<=1&&smoothing>=0&&smoothing<=.95&&scale>0&&scale<=10&&tolerance>0&&tolerance<=1&&Number.isInteger(maxGap)&&maxGap>=0&&maxGap<=30,'Check capture confidence, smoothing, scale, tolerance and gap length.');
  const stereo=views.length===2;
  const rays=stereo?settings.cameras.map(camera):[];
  const samples=Array.from({length:count},()=>({}));
  const turn=p=>p.applyAxisAngle(V(0,0,1),yaw*Math.PI/180);
  for(const id of ids){
    let prev=null,at=-1;
    for(let i=0;i<count;i++){
      const row=views[0][i],a=row?.image?.[id],b=views[1]?.[i]?.image?.[id];
      if(!(a?.[2]>=confidence)||stereo&&!(b?.[2]>=confidence))continue;
      let p;
      if(stereo)p=intersection(rays[0](a),rays[1](b),tolerance);
      else if(row.world?.[id]?.[3]>=confidence&&triple(row.world[id].slice(0,3)))p=V(...row.world[id].slice(0,3));
      if(!p){stats.rejected++;continue;}
      turn(p).multiplyScalar(scale);
      if(prev&&i-at<=maxGap+1){
        p.lerp(prev,smoothing+(1-smoothing)*(1-Math.min(a[2],b?.[2]??1))*.5);
        for(let j=at+1;j<i;j++){samples[j][id]=prev.clone().lerp(p,(j-at)/(i-at));stats.filled++;}
      }
      samples[i][id]=prev=p;at=i;
    }
  }
  const valid=r=>r[23]&&r[24]&&r[11]&&r[12];
  // Pixel scale is valid only near the reference distance. Avoid calibrating
  // on a tiny false positive or an actor entering the picture.
  const mid=(a,b)=>midpoint(V(a[0],0,-a[1]),V(b[0],0,-b[1]));
  const spans=stereo?[]:views[0].map(row=>{
    const im=row?.image;
    if(![11,12,23,24].every(k=>im?.[k]?.[2]>=confidence&&im[k].slice(0,2).every(v=>v>=0&&v<=1)))return 0;
    return mid(im[23],im[24]).distanceTo(mid(im[11],im[12]));
  });
  const sizes=spans.filter(x=>x>.015).sort((a,b)=>a-b);
  const typical=sizes[Math.floor(sizes.length/2)]||0;
  const stable=(r,i)=>valid(r)&&spans[i]>=typical*.75&&spans[i]<=typical*1.35&&
    [27,28].every(k=>r[k]&&views[0][i].image[k]?.[2]>=confidence&&views[0][i].image[k].slice(0,2).every(v=>v>=0&&v<=1));
  const full=stereo?-1:samples.findIndex(stable);
  const auto=stereo||full>=0?full:samples.findIndex((r,i)=>valid(r)&&spans[i]>=typical*.75&&spans[i]>.015);
  const base=settings.calibrationFrame==null?(auto>=0?auto:samples.findIndex((r,i)=>valid(r)&&(stereo||spans[i]>.015))):settings.calibrationFrame-settings.start;
  check(Number.isInteger(base)&&samples[base]&&valid(samples[base]),'Choose a calibration frame with visible hips and shoulders. Check camera alignment and confidence.');
  const center=r=>midpoint(r[23],r[24]);
  const anchor=center(samples[base]);
  let imageOrigin,pixelScale;
  if(!stereo){
    const im=views[0][base].image;
    check(spans[base]>.015,"Choose a frame with the entire torso in view.");
    imageOrigin=mid(im[23],im[24]);
    const span=imageOrigin.distanceTo(mid(im[11],im[12]));
    check(span>.015,'Use a larger, upright subject for calibration.');
    pixelScale=anchor.distanceTo(midpoint(samples[base][11],samples[base][12]))/span;
  }
  // Filter away from the chosen origin in both directions for an explicit
  // calibration. Automatic leading partial frames have no reliable translation.
  const roots=[];
  if(!stereo){
    for(const direction of [1,-1]){
      let prior=V(),last=base;
      if(direction<0&&settings.calibrationFrame==null)break;
      for(let i=base+direction;i>=0&&i<count;i+=direction){
        const ratio=spans[i]/spans[base];
        if(valid(samples[i])&&ratio>.42&&ratio<2.2){
          const im=views[0][i].image;
          const delta=turn(mid(im[23],im[24]).sub(imageOrigin).multiplyScalar(pixelScale));
          // No inferred depth. Reject teleports, allowing recovery after gaps.
          if(delta.distanceTo(prior)<scale*Math.min(.8,.35*Math.abs(i-last))){
            prior=delta.lerp(prior,smoothing);
            last=i;
          }
        }
        if(i!==last)stats.rootHeld=(stats.rootHeld||0)+1;
        roots[i]=prior.clone();
      }
    }
    if(settings.calibrationFrame==null&&base)stats.rootHeld=(stats.rootHeld||0)+base;
  }
  for(const [i,row] of samples.entries()){
    if(!valid(row)){stats.missing.push(i+settings.start);continue;}
    row[33]=center(row);row[34]=midpoint(row[11],row[12]);
    if(stereo)row.root=row[33].clone().sub(anchor);
    else row.root=roots[i]||V();
    if(ids.some(id=>!row[id]))stats.partial.push(i+settings.start);
  }
  stats.calibrationFrame=base+settings.start;
  return samples;
}
async function capture(scene,start,end,options,stats){
  const count=end-start+1,stereo=options.motion==='stereo';
  const refs=[],views=[];
  if(stereo){
    check(Array.isArray(options.cameras)&&options.cameras.length===2,'Supply two calibrated views with synchronized in-points.');
    for(const c of options.cameras){
      check(c&&typeof c==='object','Supply two camera descriptions.');if(!options.selfCalibrate)camera(c);
      const ref=await link(c.filePath);
      check(Number.isFinite(c.inSeconds??0)&&(c.inSeconds??0)>=0,'Use a nonnegative camera sync time.');
      refs.push({...ref,start,inSeconds:c.inSeconds??0});
    }
  }else if(options.cameras?.[0]?.filePath){
    const c=options.cameras[0];
    check(options.cameras.length===1&&Number.isFinite(c.inSeconds??0)&&(c.inSeconds??0)>=0,'Choose one recording and a valid in-point.');
    refs.push({...await link(c.filePath),start,inSeconds:c.inSeconds??0});
  }else refs.push(scene.reference);
  const geometry=require('./captureGeometry');
  if(stereo&&options.clapSync){
    check([true,'audio','clap','hands'].includes(options.clapSync),'Choose audio or hands for clap synchronization.');
    stats.clap=await geometry.sync(refs,options.clapSync==='hands',options.clapSync==='clap');
    stats.alignment=stats.clap[0].alignment;
  }
  for(const r of refs)
    check(r&&start>=r.start&&end<=last(r,scene.fps)&&await stamp(r.filePath)===r.version,'Select a range inside each current recording.');
  for(const r of refs){
    const rows=await tracker.detect(r,start,count,scene.fps,false,stereo?undefined:options.crop,false,true);
    if(stereo&&options.selfCalibrate)for(const row of rows)for(const p of row?.image||[]){
      const span=Math.max(r.width,r.height);
      p[0]=.5+(p[0]-.5)*span/r.width;p[1]=.5+(p[1]-.5)*span/r.height;
    }
    views.push(rows);
  }
  for(const r of refs)check(await stamp(r.filePath)===r.version,'A recording changed during capture.');
  stats.sourceSeconds=refs.map(r=>seconds(r,start,scene.fps));
  if(stereo)stats.projection=options.cameras.map((c,i)=>({fovAxis:c.fovAxis??'legacy',width:refs[i].width,height:refs[i].height}));
  if(stereo&&options.selfCalibrate){
    const cams=options.cameras.map((c,i)=>({...c,...stats.projection[i]}));
    stats.calibration=await geometry.calibrate(views,cams,options);
    options={...options,cameras:cams.map((c,i)=>({...c,...stats.calibration.cameras[i]}))};
  }
  return reconstruct(views,{...options,start,...(stereo?{cameras:options.cameras.map((c,i)=>({...c,...stats.projection[i]}))}:{})},count,stats);
}
module.exports={capture,reconstruct,camera,intersection};
