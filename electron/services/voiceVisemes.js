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
    const args=['-v','error','-nostdin','-protocol_whitelist','file','-format_whitelist','wav,mp3,flac,mov,avi,ogg,aac,matroska,webm',
      '-ss',String(inSeconds),'-i',filePath,'-t',String((end-start+1)/fps),'-map','0:a:0','-vn','-ac','1','-ar','16000','-f','f32le','pipe:1'];
    if(output)args.splice(-3,3,'-f','wav',output);
    return new Promise((resolve,reject)=>execFile(resolveFfmpegPath(),args,{windowsHide:true,encoding:'buffer',timeout:60000,maxBuffer:40*1024*1024},
      (err,bytes)=>err||(!output&&!bytes.length)?reject(Error('Could not read the selected audio range. Check the track and in-point.')):resolve(bytes)));
}
async function speech(args,start,end,fps){
  let {cues,gate=.008}=args;
  if(args.phonemes||args.words)return require('./phonemeTiming').timed(args,start,end,fps);
  if(cues===undefined){
    const data=await decode(args,start,end,fps);
    cues=analyze(new Float32Array(data.buffer.slice(data.byteOffset,data.byteOffset+data.length)),start,end,fps,gate);
  }
  validateCues(cues,start,end);
  return cues.map(({frame,shape,level})=>({frame,shape,level}));
}
module.exports={speech,weights,decode};
