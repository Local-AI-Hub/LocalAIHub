const T=require('three');
const {check}=require('../shared/performance.cjs');
const {camera,intersection}=require('./bodyCapture');
const V=(...v)=>new T.Vector3(...v);
const median=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
const mid=(a,b)=>a.clone().lerp(b,.5);
const indices={11:5,12:6,13:7,14:8,15:62,16:41,23:9,24:10,25:11,26:12,27:13,28:14};
const segments=[[5,6],[5,7],[6,8],[7,62],[8,41],[5,9],[6,10],[9,10],[9,11],[10,12],[11,13],[12,14],[13,15],[14,18]];
function visible(row,k){return row?.xy?.[k]?.every(n=>n>=0&&n<=1);}
function calibration(views){
  return views.map(rows=>rows.map(r=>{
    const image=[];
    for(const [id,k] of Object.entries(indices))if(visible(r,k))image[id]=[...r.xy[k],r.score];
    const body=Object.values(indices).map(k=>visible(r,k)?[...r.xy[k],...r.xyz[k]]:null);
    return {image,body,score:r.score};
  }));
}
// Fit a plane only when quiet sole samples span two independent directions.
function ground(rows,fps,up){
  const points=[];
  for(let i=1;i<rows.length;i++){
    const feet=[];
    for(const k of [15,17,18,20]){
      const v=rows[i][k],prev=rows[i-1][k];
      if(v&&prev&&v.distanceTo(prev)*fps<.32)feet.push(v);
    }
    const low=Math.min(...feet.map(v=>v.dot(up)));
    points.push(...feet.filter(v=>v.dot(up)-low<.09));
  }
  let inliers=points,normal;
  for(let pass=0;pass<3;pass++){
    const n=inliers.length;
    if(n<12||n<points.length*.65)return;
    const center=inliers.reduce((sum,p)=>sum.add(p),V()).divideScalar(n);
    let xx=0,xy=0,yy=0,xz=0,yz=0;
    for(const p of inliers){
      const {x,y,z}=p.clone().sub(center);
      xx+=x*x;xy+=x*y;yy+=y*y;xz+=x*z;yz+=y*z;
    }
    const det=xx*yy-xy*xy;
    if(!det||det<.0016*n*(xx+yy))return;
    normal=V((xy*yz-yy*xz)/det,(xy*xz-xx*yz)/det,1).normalize();
    if(normal.z<.9||normal.dot(up)<.9)return;
    const offset=median(inliers.map(p=>p.dot(normal)));
    inliers=points.filter(p=>Math.abs(p.dot(normal)-offset)<.035);
  }
  if(inliers.length>=Math.max(12,.65*points.length))return normal;
}
// Robustly fit the skeleton to synchronized rays and the model's depth prior.
// Work in meters, Z up. Never treat padded or out-of-image landmarks as measured.
function solve(views,cams,b,fps,shift=0){
  const stereo=views.length===2,ray=stereo?cams.map(camera):[];
  const stats={missing:[],partial:[],offscreen:0,rejected:0,filled:0,contacts:0,clearance:0};
  const threshold=b.confidence??.45;
  const rows=views[0].map((a,i)=>{
    const p=[],other=views[1]?.[i];
    for(let k=0;k<70;k++){
      if(!visible(a,k)||a.score<threshold){stats.offscreen++;continue;}
      if(stereo){
        if(!visible(other,k)||other.score<threshold){stats.offscreen++;continue;}
        let xy=other.xy[k];
        const neighbor=views[1][i+Math.sign(shift)];
        if(shift&&visible(neighbor,k)&&neighbor.score>=threshold)
          xy=xy.map((v,d)=>v+Math.abs(shift)*(neighbor.xy[k][d]-v));
        p[k]=intersection(ray[0](a.xy[k]),ray[1](xy),b.tolerance??.18);
        if(!p[k])stats.rejected++;
      }else{
        const [x,y,z]=a.xyz[k];p[k]=V(x,z,-y);
      }
    }
    return p;
  });
  const gap=b.maxGap??3;
  for(let k=0;k<70;k++){
    let at;
    for(const [i,p] of rows.entries())if(p[k]){
      if(at!=null&&i-at<=gap+1)for(let t=at+1;t<i;t++){
        rows[t][k]=rows[at][k].clone().lerp(p[k],(t-at)/(i-at));stats.filled++;
      }
      at=i;
    }
  }
  const usable=p=>[5,6,9,10].every(k=>p[k]);
  const valid=rows.filter(usable);
  check(valid.length,'No confident torso samples. Check camera sync, person count and framing.');
  const upright=valid.map(p=>mid(p[5],p[6]).sub(mid(p[9],p[10])).normalize());
  const up=V(...['x','y','z'].map(k=>median(upright.map(v=>v[k])))).normalize();
  const level=new T.Quaternion();
  const groundUp=b.level!==false&&(!stereo||b.selfCalibrate)?ground(rows,fps,up):null;
  stats.levelSource=groundUp?'sole plane':!stereo&&up.z>.88&&b.level!==false?'torso':'camera axes';
  if(stats.levelSource!=='camera axes')level.setFromUnitVectors(groundUp||up,V(0,0,1));
  const heights=valid.filter(p=>p[0]&&p[13]&&p[14]).map(p=>p[0].clone().sub(mid(p[13],p[14])).dot(up)/.88);
  const estimate=median(heights.filter(h=>h>.25));
  check(!b.heightMeters||estimate,'A measured height needs a visible head and both ankles.');
  const scale=(b.scale??1)*(b.heightMeters&&estimate?b.heightMeters/estimate:1);
  check(Number.isFinite(scale)&&scale>0&&scale<=10,'Check body scale and measured height.');
  for(const p of rows)for(const v of p)if(v)v.applyQuaternion(level).multiplyScalar(scale).applyAxisAngle(V(0,0,1),(b.yaw||0)*Math.PI/180);
  const lengths=segments.map(([a,c])=>median(valid.filter(p=>p[a]&&p[c]).map(p=>p[a].distanceTo(p[c]))));
  // Alternating robust temporal, observation and constant segment-length projections.
  const raw=rows.map(p=>p.map(v=>v?.clone()));
  for(let pass=0;pass<5;pass++){
    for(const [i,p] of rows.entries()){
      for(const [k,v] of p.entries()){
        if(!v)continue;
        const l=rows[i-1]?.[k],r=rows[i+1]?.[k];
        const prior=raw[i][k],weight=1/(1+v.distanceToSquared(prior)/.0064);
        v.lerp(prior,.45*weight);
        if(l&&r){
          const smooth=mid(l,r),jump=smooth.distanceTo(v);
          v.lerp(smooth,Math.min(.95,(b.smoothing??.35)*(.25+Math.min(2,jump/.1))));
        }
      }
      segments.forEach(([a,c],j)=>{
        if(!p[a]||!p[c]||!lengths[j])return;
        const v=p[a].clone().sub(p[c]),d=v.length();
        if(d>.0001){v.multiplyScalar(.35*(d-lengths[j])/d);p[a].sub(v);p[c].add(v);}
      });
    }
  }
  const soles=valid.flatMap(p=>[15,17,18,20].map(k=>p[k]?.z).filter(Number.isFinite)).sort((a,b)=>a-b);
  const floor=b.floorMeters??soles[Math.floor(.08*soles.length)];
  const base=b.calibrationFrame==null?valid[0]:rows[b.calibrationFrame-b.start];
  check(base&&usable(base),'Choose a calibration frame with visible shoulders and hips.');
  const anchor=mid(base[9],base[10]),locks=[];
  const samples=rows.map((p,i)=>{
    if(!usable(p)){stats.missing.push(i+b.start);locks.length=0;return {};}
    const row={points:p,stance:[]};
    for(const [id,k] of Object.entries(indices))if(p[k])row[id]=p[k];
    row[33]=mid(p[9],p[10]);row[34]=mid(p[5],p[6]);row.root=row[33].clone().sub(anchor);
    for(let s=0;s<2;s++){
      const foot=p[13+s],toe=p[15+3*s],prev=rows[i-1]?.[13+s];
      const planted=!!foot&&!!toe&&Math.abs(toe.z-floor)<.065&&(!prev||prev.distanceTo(foot)*fps<.45);
      row.stance[s]=planted;
      if(!planted)locks[s]=null;
      else{
        if(!locks[s]){locks[s]=foot.clone();stats.contacts++;}
        if(b.plant!==false)foot.lerp(locks[s],.85);
      }
      const hand=p[s?41:62];
      if(hand&&b.clearance!==false){
        const trunk=new T.Line3(row[33],row[34]).closestPointToPoint(hand,true,V());
        const delta=hand.clone().sub(trunk),radius=p[5].distanceTo(p[6])*.32;
        if(delta.length()<radius&&delta.length()>.0001){hand.copy(trunk).add(delta.setLength(radius));stats.clearance++;}
      }
    }
    if(Object.keys(indices).some(k=>!row[k]))stats.partial.push(i+b.start);
    return row;
  });
  return {samples,stats:{...stats,floorMeters:floor??null,scale,estimatedHeight:estimate??null,
    levelDegrees:level.angleTo(new T.Quaternion())*180/Math.PI,metric:!!(estimate&&b.heightMeters||stereo&&b.baselineMeters)}};
}
function handMap(bones,overrides={}){
  const result={},names=new Map(bones.map(b=>[b.name.toLowerCase().replace(/^mixamorig\d*:?/,'').replace(/[^a-z0-9]/g,''),b.id]));
  for(const side of ['left','right'])for(const [i,d] of ['thumb','index','middle','ring','pinky'].entries())for(let n=1;n<=4;n++){
    const key=side+d+n;
    const id=overrides[key]??[side+'hand'+d+n,side+d+n,d+'0'+n+side[0],'finger'+(i+1)+'0'+n+side[0],(d==='pinky'?'little':d)+'0'+n+side[0]].map(k=>names.get(k)).find(v=>v!=null);
    if(id!=null){check(bones.some(b=>b.id===id),'Check finger joint IDs.');result[key]=id;}
  }
  return result;
}
function handAims(p,map){
  const aims=[];
  for(const [side,base] of [['left',42],['right',21]]){
    const wrist=side+'Hand',idx=side+'index1',pink=side+'pinky1';
    if([wrist,idx,pink].every(k=>map[k]!=null)&&p[base+20]&&p[base+7]&&p[base+19])
      aims.push([wrist,idx,p[base+7].clone().sub(p[base+20]).toArray(),[idx,pink,p[base+7].clone().sub(p[base+19])]]);
    for(const [i,d] of ['thumb','index','middle','ring','pinky'].entries())for(let n=1;n<=3;n++){
      const a=side+d+n,b=side+d+(n+1),k=base+4*i+4-n;
      if(map[a]!=null&&map[b]!=null&&p[k]&&p[k-1])aims.push([a,b,p[k-1].clone().sub(p[k]).toArray()]);
    }
  }
  return aims;
}
module.exports={solve,calibration,handAims,handMap};
