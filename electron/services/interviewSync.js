// Compare short-time log energy, so different microphone levels and polarity
// do not require identical PCM. Refine the best coarse peaks at 5 ms.
function envelope(bytes,block){
  const a=new Float64Array(Math.floor(bytes.length/(2*block)));
  for(let i=0;i<a.length;i++){
    let sum=0;
    for(let j=0;j<block;j++)sum+=bytes.readInt16LE((i*block+j)*2)**2;
    a[i]=Math.log1p(Math.sqrt(sum/block));
  }
  return a;
}
function scoreAt(a,b,d,min){
  const start=Math.max(0,-d),end=Math.min(b.length,a.length-d),n=end-start;
  if(n<min)return -1;
  let x=0,y=0,xx=0,yy=0,xy=0;
  for(let i=start;i<end;i++){
    const u=a[i+d],v=b[i];
    x+=u;y+=v;xx+=u*u;yy+=v*v;xy+=u*v;
  }
  const vx=xx-x*x/n,vy=yy-y*y/n;
  if(Math.min(vx,vy)<n*.0025)return -1;
  return (xy-x*y/n)/Math.sqrt(vx*vy);
}
function match(master,camera,fps){
  const unavailable={offset:null,confidence:0,reliable:false};
  if(!master||!camera)return unavailable;
  const a=envelope(master,400),b=envelope(camera,400);
  const min=Math.max(10,Math.min(200,Math.floor(Math.min(a.length,b.length)/2)));
  const scores=[];
  for(let d=min-b.length;d<=a.length-min;d++){
    const score=scoreAt(a,b,d,min);
    if(score>0)scores.push({d,score});
  }
  scores.sort((x,y)=>y.score-x.score);
  const peaks=[],fineA=envelope(master,40),fineB=envelope(camera,40);
  for(const {d} of scores){
    if(peaks.some(p=>Math.abs(p.delay-d*10)<30))continue;
    let peak={delay:d*10,score:-1};
    for(let delay=d*10-10;delay<=d*10+10;delay++){
      const score=scoreAt(fineA,fineB,delay,min*10);
      if(score>peak.score)peak={delay,score};
    }
    peaks.push(peak);
    if(peaks.length===8)break;
  }
  peaks.sort((x,y)=>y.score-x.score);
  if(!peaks.length||peaks[0].score<.25)return unavailable;
  const {delay,score}=peaks[0];
  const confidence=Math.max(0,Math.min(1,score,(score-Math.max(0,peaks[1]?.score||0))*4));
  return {offset:Math.round(delay*fps/200),confidence:Math.round(confidence*100),reliable:confidence>=.55};
}
module.exports={match};
