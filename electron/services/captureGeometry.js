const {check}=require('../shared/performance.cjs');
function clap(pcm){
 const peaks=[];
 for(let i=0;i+160<=pcm.length;i+=160){
  let v=0;
  for(let j=i+1;j<i+160;j++)v+=(pcm[j]-pcm[j-1])**2;
  peaks.push(Math.sqrt(v/159));
 }
 const max=Math.max(...peaks),at=peaks.indexOf(max);
 const next=Math.max(.0001,...peaks.filter((_,i)=>Math.abs(i-at)>12));
 check(max>.015&&max>next*2.5,'Use one distinct clap in the first eight seconds or synchronize manually.');
 return {time:at/100,contrast:max/next};
}
function handClap(rows,fps){
 const values=rows.map(row=>{
  const p=row?.image;
  if(![11,12,15,16,23,24].every(i=>p?.[i]?.[2]>=.65))return Infinity;
  const dist=(a,b)=>Math.hypot(p[a][0]-p[b][0],p[a][1]-p[b][1]);
  return dist(15,16)/Math.max(.01,(dist(11,23)+dist(12,24))/2);
 });
 const margin=Math.ceil(fps*.25);
 const events=[];
 for(let i=margin;i<values.length-margin;i++){
   const v=values[i],a=values[i-margin],b=values[i+margin];
   if(v<.33&&Number.isFinite(a+b)&&Math.min(a,b)>v+.45)events.push(i);
 }
 check(events.length&&events.at(-1)-events[0]<fps*.35,'Use one clear visible clap with both wrists and torso in view, or enter manual in-points.');
 const index=events.reduce((a,b)=>values[b]<values[a]?b:a);
 return {time:index/fps,wristSeparation:values[index],resolutionSeconds:1/fps};
}
async function sync(refs,visual=false){
 const peaks=[];
 for(const ref of refs){
  if(visual){
    const fps=24,count=Math.floor(Math.min(8,ref.duration-ref.inSeconds)*fps);
    check(count>=16,'Use a longer clip for visible clap sync.');
    const observations=await require('./motionCapture').detect(ref,ref.start,count,fps,false,undefined,false,true);
    peaks.push(handClap(observations,fps));continue;
  }
  const b=await require('./voiceVisemes').decode(ref,0,7,1);
  peaks.push(clap(new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length))));
 }
 const first=Math.min(...peaks.map(p=>p.time));
 refs.forEach((r,i)=>r.inSeconds+=peaks[i].time-first);
 return peaks;
}
async function calibrate(views,cameras,options){
 const baseline=options.baselineMeters;
 check(Number.isFinite(baseline)&&baseline>=.1&&baseline<=30&&cameras.every(c=>['vertical','horizontal'].includes(c.fovAxis)&&Number.isFinite(c.fov)&&c.fov>=5&&c.fov<=160),'Enter measured lens separation (0.1–30 m) and both fields of view with axes.');
 const matches=[];
 for(let i=0;i<views[0].length;i++)for(const id of [11,12,13,14,15,16,23,24,25,26,27,28]){
  const pair=views.map(v=>v[i]?.image?.[id]);
  if(pair.every(pt=>pt?.[2]>=Math.max(.65,options.confidence??0)&&pt.slice(0,2).every(x=>x>=0&&x<=1)))matches.push([i,id,...pair.flatMap(pt=>pt.slice(0,2))]);
 }
 const exe=require('./captureRuntime').resolve().python;
 const script=require('fs').readFileSync(require('path').join(__dirname,'../helpers/stereo.py'),'utf8');
 return new Promise((resolve,reject)=>{
  const child=require('child_process').execFile(exe,['-I','-c',script],{windowsHide:true,timeout:30000,env:{...process.env,OPENBLAS_NUM_THREADS:'1'}},(e,data)=>{
   try{if(!e)return resolve(JSON.parse(data));}catch{}
   reject(Error('Calibration inconclusive. Check OpenCV in the capture runtime, sync, lens angles and full-body visibility. Start upright and move through depth, or use manual cameras.'));
  });
  child.stdin.on('error',()=>{}).end(JSON.stringify({matches,cameras,baseline}));
 });
}
module.exports={handClap,clap,sync,calibrate};
