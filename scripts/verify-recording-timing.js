const assert=require('node:assert/strict');
const fs=require('fs-extra'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const align=require('../electron/services/audioAlignment');
const timing=require('../electron/services/recordingTiming');
const geometry=require('../electron/services/captureGeometry');
const {link}=require('../electron/services/performanceService');
const {resolveFfmpegPath}=require('../electron/services/mediaCompositionService');

function sounds(seed,n=1600){
  const out=new Array(n).fill(.2);
  function next(){seed=seed*16807%2147483647;return seed/2147483647;}
  for(let i=20;i<n-10;i+=18+Math.floor(next()*47)){
    const amp=1+next()*2;
    for(let j=0;j<9;j++)out[i+j]+=amp*(1-j/9);
  }
  return out;
}
function controls(){
  const a=sounds(11),quiet=a.map(()=>0),periodic=a.map((_,i)=>i%45<4?2:.2);
  const shifted=(n)=>new Array(n).fill(.2).concat(a);
  const good=align.match(a,shifted(74),1.1);
  assert.equal(good.lagSeconds,.74);
  assert.equal(good.confidence,'high');
  assert.equal(align.match(shifted(74),a,-1.1).lagSeconds,-.74);
  const contradictory=shifted(74);
  contradictory.splice(1250,400,...shifted(120).slice(1250,1650));
  for(const [u,v] of [[quiet,quiet],[periodic,periodic],[a,sounds(22)],[a,a.slice(0,490)],
      [a,shifted(240)],[a,contradictory],[a,a.map(x=>x*.0001)]]){
    assert.throws(()=>align.match(u,v,0),/uncertain/);
  }
}
function wave(values){
  const bytes=Buffer.alloc(44+values.length*320);
  bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(16000,24);bytes.writeUInt32LE(32000,28);bytes.writeUInt16LE(2,32);
  bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(bytes.length-44,40);
  values.forEach((x,i)=>{
    for(let j=0;j<160;j++)bytes.writeInt16LE(Math.round(Math.expm1(x)*16)*(j%2?1:-1),44+320*i+2*j);
  });
  return bytes;
}
async function verify(root){
  controls();
  const file=n=>path.join(root,n);
  const ff=(out,...args)=>execFileSync(resolveFfmpegPath(),['-v','error','-nostdin','-threads','1','-f','lavfi','-i',...args,'-threads','1',file(out)],{windowsHide:true});
  const a=sounds(1234);
  await fs.writeFile(file('one.wav'),wave(a));
  await fs.writeFile(file('two.wav'),wave(new Array(65).fill(.2).concat(a)));
  const refs=[{filePath:file('one.wav'),duration:16,inSeconds:0},{filePath:file('two.wav'),duration:16.65,inSeconds:1}];
  await assert.rejects(geometry.sync(refs,false,true),/distinct clap/);
  const result=(await geometry.sync(refs))[0].alignment;
  assert.equal(result.lagSeconds,.65);
  assert(Math.abs(result.overlapSeconds-16)<1e-6);
  await fs.writeFile(file('two.wav'),wave(sounds(678)));
  const before=structuredClone(refs);
  await assert.rejects(geometry.sync(refs),/uncertain/);
  assert.deepEqual(refs,before);

  ff('cam.mkv','testsrc2=size=96x64:rate=15:duration=2','-f','lavfi','-i','sine=duration=3','-c:v','libx264','-c:a','aac');
  ff('system.webm','sine=duration=1.2','-c:a','libopus');
  const metadata={startedAt:new Date(0).toISOString()};
  const finish=(name,status='completed',dependencies={})=>timing.finalized({metadata,outputPath:file(name),stderr:'dup=3 drop=2'},new Date(7500),status,dependencies);
  const cam=await finish('cam.mkv');
  assert.equal(cam.wallDurationSeconds,7.5);
  assert(Math.abs(cam.durationSeconds-3)<.05);
  assert(Math.abs(cam.videoEndSeconds-2)<.01);
  assert(Math.abs((await link(file('cam.mkv'))).duration-2)<.02);
  assert.equal(cam.timing.video.encoderDuplicates,3);
  assert.equal(cam.timing.video.encoderDrops,2);
  assert(Math.abs(cam.measuredFps-15)<.05);
  assert(Math.abs((await finish('system.webm')).durationSeconds-1.2)<.05);
  assert.equal((await finish('one.wav')).durationSeconds,16);
  await fs.writeFile(file('bad.mkv'),'not media');
  const bad=await finish('bad.mkv');
  assert.equal(bad.status,'interrupted');assert.equal(bad.durationSeconds,null);
  for(const status of ['canceled','interrupted','failed']){
    let invoked=false;
    const r=await finish('bad.mkv',status,{probeRecording(){invoked=true;}});
    assert.equal(invoked,false);assert.equal(r.durationSeconds,null);
  }
  const id='recording-20000101000000-00000000';
  await fs.rename(file('cam.mkv'),file(id+'.mkv'));
  const side=file(id+'.recording.json');
  await fs.writeJson(side,{...metadata,id,outputRelativePath:id+'.mkv',status:'completed',durationSeconds:7.5});
  const original=await fs.readFile(side);
  const recorder=require('../electron/services/recordingService').createRecordingService({ensureStorage:async()=>({recordingsRoot:root})});
  const [row]=await recorder.listRecentRecordings();
  assert.equal(row.durationSeconds,cam.durationSeconds);assert.equal(row.wallDurationSeconds,7.5);
  assert.deepEqual(await fs.readFile(side),original);
  console.log('Audio alignment, negative controls, video interval, system audio, WAV, failure and legacy reconciliation passed.');
}
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-timing-'));
  try{await verify(root);}finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
