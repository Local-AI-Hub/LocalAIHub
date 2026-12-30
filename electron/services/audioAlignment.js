// One energy measurement per 10 ms of 16 kHz mono PCM. Log compression
// limits the influence of a single loud transient or unequal microphone gains.
const hz=100, radius=150;
const reject=()=>{throw Error('Audio timing is uncertain. Match both in-points manually or record a distinct clap.');};
function envelope(samples){
  const out=[];
  for(let i=0;i+160<=samples.length;i+=160){
    let energy=0;
    for(let j=i+1;j<i+160;j++)energy+=(samples[j]-samples[j-1])**2;
    out.push(Math.log1p(1000*Math.sqrt(energy/159)));
  }
  return out;
}
function correlation(a,b,start,end,lag){
  const lo=Math.max(start,-lag),hi=Math.min(end,b.length-lag),n=hi-lo;
  if(n<220)return -1;
  let x=0,y=0,xx=0,yy=0,xy=0;
  for(let i=lo;i<hi;i++){
    const u=a[i],v=b[i+lag];
    x+=u;y+=v;xx+=u*u;yy+=v*v;xy+=u*v;
  }
  const vx=xx-x*x/n,vy=yy-y*y/n;
  if(Math.min(vx,vy)<n*.012||Math.min(x,y)<n*.08)return -1;
  return (xy-x*y/n)/Math.sqrt(vx*vy);
}
const round=n=>Math.round(n*1000)/1000;
function peak(a,b,prior,start,end){
  const scores=[];
  for(let lag=prior-radius;lag<=prior+radius;lag++)
    scores.push({lag,score:correlation(a,b,start,end,lag)});
  const best=scores.reduce((m,v)=>v.score>m.score?v:m);
  const rival=Math.max(...scores.filter(v=>Math.abs(v.lag-best.lag)>12).map(v=>v.score));
  return {lag:best.lag,score:round(best.score),rival:round(rival),margin:round(best.score-rival)};
}
function match(a,b,priorSeconds){
  const prior=Math.round(priorSeconds*hz);
  const fit=peak(a,b,prior,0,a.length);
  if(Math.abs(fit.lag-prior)>=radius-3||fit.score<.42||fit.margin<.12)reject();
  const start=Math.max(0,-fit.lag),end=Math.min(a.length,b.length-fit.lag);
  if(end-start<750)reject();
  // Re-search each non-overlapping interval independently, including the tail.
  const windows=[];
  for(let i=start;i+220<=end;i+=400){
    const w=peak(a,b,prior,i,Math.min(i+400,end));
    windows.push({...w,at:i/hz});
  }
  // One window must never be able to explain the whole result. Hold back
  // alternate windows and compare the two independently selected lags.
  const support=windows.filter(w=>w.score>=.38&&w.margin>=.09);
  if(support.length<Math.max(2,Math.ceil(windows.length*.6))||
     support.some(w=>Math.abs(w.lag-fit.lag)>5))reject();
  const held=windows.filter((w,i)=>i%2===1&&support.includes(w));
  const training=windows.filter((w,i)=>i%2===0&&support.includes(w));
  if(!held.length||!training.length)reject();
  const spread=Math.max(...support.map(w=>w.lag))-Math.min(...support.map(w=>w.lag));
  if(spread>5)reject();
  const drift=support.at(-1).lag-support[0].lag;
  return {method:'multi-event',lagSeconds:fit.lag/hz,score:fit.score,competingScore:fit.rival,
    heldOutMatches:held.length,confidence:fit.score>=.72&&fit.margin>=.25&&support.length>=3&&spread<=2&&support.length===windows.length?'high':'moderate',
    uncertaintyMs:10+10*Math.max(...support.map(w=>Math.abs(w.lag-fit.lag))),driftMs:drift*10,
    windows:windows.map(w=>({at:w.at,lagSeconds:w.score===-1?null:w.lag/hz,score:w.score===-1?null:w.score,margin:w.margin,accepted:support.includes(w)}))};
}
async function align(refs){
  // Decode short lead-ins from zero. Seeking a Matroska file with negative
  // AAC preroll otherwise shifts the PCM origin by an encoder packet.
  const tracks=[],origins=refs.map(r=>r.inSeconds<=12?0:Math.floor(r.inSeconds-2));
  for(const [i,ref] of refs.entries()){
    const pcm=await require('./voiceVisemes').decode({...ref,inSeconds:origins[i]},0,31,1);
    tracks.push(envelope(new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.length))));
  }
  const base=origins[1]-origins[0];
  const result=match(...tracks,refs[1].inSeconds-refs[0].inSeconds-base);
  result.lagSeconds=round(result.lagSeconds + base);
  for(const w of result.windows)if(w.lagSeconds!==null)w.lagSeconds=round(w.lagSeconds+base);
  return result;
}
module.exports={envelope,match,align};
