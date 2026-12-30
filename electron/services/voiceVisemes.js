const {execFile}=require('child_process');
const path=require('path');
const {check,validateCues}=require('../shared/performance.cjs');
const {resolveFfmpegPath}=require('./mediaCompositionService');
const shapes={
  rest:{},AA:{jawOpen:.92,mouthLowerDownLeft:.24,mouthLowerDownRight:.24},EE:{jawOpen:.34,mouthStretchLeft:.72,mouthStretchRight:.72},
  OH:{jawOpen:.62,mouthFunnel:.8},OO:{jawOpen:.26,mouthPucker:.9},
  FV:{jawOpen:.12,mouthRollLower:.8,mouthUpperUpLeft:.18,mouthUpperUpRight:.18},SS:{jawOpen:.18,mouthStretchLeft:.32,mouthStretchRight:.32},
  MBP:{mouthClose:1,mouthPressLeft:.35,mouthPressRight:.35},TH:{jawOpen:.22,tongueOut:.85},L:{jawOpen:.32,tongueUp:1},TD:{jawOpen:.19,tongueUp:.72},KG:{jawOpen:.42,tongueUp:.3},CH:{jawOpen:.27,mouthFunnel:.52},R:{jawOpen:.26,mouthPucker:.52}
};
const channels=[...new Set(Object.values(shapes).flatMap(v=>Object.keys(v)))];
function weights(cue){
  return Object.fromEntries(channels.map(n=>[n,(shapes[cue.shape][n]||0)*cue.level]));
}
// Estimate aperture from the voice envelope and vowel rounding from spectral bands.
// A cue is held until the next cue. Editors can correct the estimates at scene frames.
function analyze(pcm,start,end,fps,gate){
  const rows=[],rate=16000;
  for(let f=start;f<=end;f++){
    const center=Math.round((f-start+.5)*rate/fps);
    const from=Math.max(0,center-400),to=Math.min(pcm.length,center+400);
    let energy=0,cross=0;
    for(let i=from;i<to;i++){
      energy+=pcm[i]*pcm[i];
      if(i>from&&pcm[i]*pcm[i-1]<0)cross++;
    }
    const rms=Math.sqrt(energy/Math.max(1,to-from));
    const bands=[0,0,0];
    if(rms>gate){
      for(let hz=250;hz<=3500;hz+=100){
        const coeff=2*Math.cos(2*Math.PI*hz/rate);
        let p=0,q=0;
        for(let i=from;i<to;i++){
          const v=pcm[i]*(.5-.5*Math.cos(2*Math.PI*(i-from)/(to-from)))+coeff*p-q;
          q=p;p=v;
        }
        bands[hz<550?0:hz<1400?1:2]+=p*p+q*q-coeff*p*q;
      }
    }
    const [low,mid,high]=bands;
    const shape=rms<=gate?'rest':cross/(to-from)>.29?'SS':high>mid*1.3?'EE':low>mid*4?'OO':low>mid?'OH':'AA';
    rows.push({frame:f,rms,shape});
  }
  const peak=Math.max(gate,...rows.map(v=>v.rms).sort((a,b)=>a-b).slice(0,Math.ceil(rows.length*.95)));
  const cues=[];
  for(const r of rows){
    const level=r.shape==='rest'?0:Math.min(1,Math.round(10*Math.sqrt(r.rms/peak))/10);
    const prev=cues.at(-1);
    if(!prev||prev.shape!==r.shape||prev.level!==level)cues.push({frame:r.frame,shape:r.shape,level});
  }
  return cues;
}
async function decode({filePath,inSeconds=0,gate=.008},start,end,fps,output){
    check(typeof filePath==='string'&&path.isAbsolute(filePath)&&!filePath.startsWith('\\\\')&&!filePath.startsWith('//')&&!filePath.slice(2).includes(':')&&
      /\.(wav|mp3|flac|m4a|ogg|aac|avi|m4v|mov|mp4|mkv|webm)$/i.test(filePath),'Choose a local voice recording.');
    check(Number.isFinite(inSeconds)&&inSeconds>=0&&inSeconds<=86400&&Number.isFinite(gate)&&gate>=0&&gate<1,'Check audio offset and silence threshold.');
    const args=['-v','error','-nostdin','-threads','1','-filter_threads','1','-protocol_whitelist','file','-format_whitelist','wav,mp3,flac,mov,avi,ogg,aac,matroska,webm',
      '-ss',String(inSeconds),'-i',filePath,'-t',String((end-start+1)/fps),'-map','0:a:0','-vn','-ac','1','-ar','16000','-f','f32le','pipe:1'];
    if(output)args.splice(-3,3,'-f','wav',output);
    return new Promise((resolve,reject)=>execFile(resolveFfmpegPath(),args,{windowsHide:true,encoding:'buffer',timeout:60000,maxBuffer:40*1024*1024},
      (err,bytes)=>err||(!output&&!bytes.length)?reject(Error('Could not read the selected audio range. Check the track and in-point.')):resolve(bytes)));
}
// Monotone forced alignment over an English viseme sequence. Broad acoustic
// classes constrain frication, vowels and closures. Duration priors break ties
// where acoustics alone cannot distinguish lip shapes.
function fitPhones(phones,active,features,durations){
 const n=active.length,m=phones.length;
 if(!m||m>n)return null;
 const total=durations.reduce((a,b)=>a+b,0);
 const peak=Math.max(...active.map(i=>features[i].rms));
 const quiet=Math.min(...active.map(i=>features[i].rms));
 let prev=new Float64Array(n+1).fill(Infinity);
 prev[0]=0;
 const links=[];
 for(let j=0;j<m;j++){
   const link=new Uint16Array(n+1),cost=new Float64Array(n+1).fill(Infinity);
   const expected=durations[j]*n/total,s=phones[j];
   for(let end=j+1;end<=n-m+j+1;end++){
     let acoustic=0;
     for(let begin=end-1;begin>=j&&end-begin<=Math.ceil(expected*3+2);begin--){
       const {rms,noise}=features[active[begin]];
       acoustic+=['SS','CH','FV','TH'].includes(s)?1-noise:
        ['AA','EE','OO','OH'].includes(s)?noise:s==='MBP'&&quiet<peak*.5?rms/peak*.6:0;
       const value=prev[begin]+acoustic+.55*((end-begin-expected)/Math.max(1,expected))**2;
       if(value<cost[end]){cost[end]=value;link[end]=begin;}
     }
   }
   links.push(link);prev=cost;
 }
 if(!Number.isFinite(prev[n]))return null;
 const out=[];
 for(let i=n,j=m-1;j>=0;j--){
   const begin=links[j][i];
   while(i>begin)out[--i]=phones[j];
 }
 return out;
}
// Restrict approximate word windows to speech activity. Never shift explicit
// frame cues. Preserve gaps inside a word by distributing over active frames.
function align(args,start,end,fps,pcm){
  const timing=require('./phonemeTiming');
  timing.timed(args,start,end,fps);
  const levels=Array.from({length:end-start+1},(_,i)=>{
    const a=Math.round(i*16000/fps),b=Math.min(pcm.length,Math.round((i+1)*16000/fps));
    let energy=0,cross=0;
    for(let j=a;j<b;j++){
      energy+=pcm[j]**2;
      if(j>a&&pcm[j]*pcm[j-1]<0)cross++;
    }
    const size=Math.max(1,b-a);
    return {rms:Math.sqrt(energy/size),noise:Math.max(0,Math.min(1,(cross/size-.12)/.22))};
  });
  const gate=args.gate??.008,frames=new Map();
  const words=args.words;
  words.forEach((word,index)=>{
    const a=Math.round(word.start*fps),b=Math.round(word.end*fps);
    const margin=Math.ceil(.12*fps);
    const lo=Math.max(0,a-margin,index?Math.round((words[index-1].end+word.start)*fps/2):0);
    const hi=Math.min(levels.length,b+margin,index+1<words.length?Math.round((word.end+words[index+1].start)*fps/2):levels.length);
    const active=[];
    for(let i=lo;i<hi;i++)if(levels[i].rms>gate)active.push(i);
    if(!active.length||!active.some(i=>i>=a&&i<=b))return;
    const phones=timing.pronounce(word.word);
    // Give vowels more of the voiced interval than transients.
    const durations=phones.map(s=>['AA','EE','OO','OH'].includes(s)?2:1);
    const fitted=fitPhones(phones,active,levels,durations);
    if(fitted){active.forEach((frame,i)=>frames.set(frame,fitted[i]));return;}
    const total=durations.reduce((a,b)=>a+b,0);
    let elapsed=0;
    phones.forEach((s,j)=>{
      const from=Math.floor(elapsed*active.length/total);
      elapsed+=durations[j];
      for(let k=from;k<Math.max(from+1,Math.floor(elapsed*active.length/total));k++)
        if(frames.get(active[k])!=='MBP')frames.set(active[k],s);
    });
  });
  const cues=[];
  for(let i=0;i<levels.length;i++){
    const shape=frames.get(i)||'rest';
    if(shape!==cues.at(-1)?.shape)cues.push({frame:start+i,shape,level:shape==='rest'?0:1});
  }
  const lead=args.lead??0;
  return [...new Map(cues.map(c=>{
    const frame=Math.max(start,Math.min(end,c.frame-lead));
    return [frame,{...c,frame}];
  })).values()];
}
async function speech(args,start,end,fps){
  let {cues,gate=.008}=args;
  if(cues===undefined&&args.words&&args.filePath&&!args.phonemes&&args.alignAudio!==false){
    const data=await decode(args,start,end,fps);
    return align(args,start,end,fps,new Float32Array(data.buffer.slice(data.byteOffset,data.byteOffset+data.length)));
  }
  if(cues===undefined&&(args.phonemes||args.words))return require('./phonemeTiming').timed(args,start,end,fps);
  if(cues===undefined){
    const data=await decode(args,start,end,fps);
    cues=analyze(new Float32Array(data.buffer.slice(data.byteOffset,data.byteOffset+data.length)),start,end,fps,gate);
  }
  validateCues(cues,start,end);
  return cues.map(({frame,shape,level})=>({frame,shape,level}));
}
module.exports={align,speech,weights,decode};
