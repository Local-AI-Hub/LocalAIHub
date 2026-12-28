const assert=require('node:assert/strict'),fs=require('fs-extra'),path=require('path');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'batch-b-'));
require('../electron/services/configService').getAppPaths=()=>({configRoot:root});
async function test(){
 const sample=require('../electron/shared/previewCheck.cjs').monitor();
 const image=new Uint8Array(96*72*4).fill(170);
 sample(image,0,0,true);
 for(let y=0;y<72;y++)image.fill(70,(y*96+40)*4,(y*96+57)*4);
 const s=sample(image,2000,30);
 assert.equal(s.rate,15);assert.match(s.notes.join(' '),/Head.*Feet/);
 assert.match(sample(image,5000,75).notes.join(' '),/unchanged/);
 assert.match(sample(image.fill(15),7000,135).notes.join(' '),/Low light/);
 const geom=require('../electron/services/captureGeometry');
 const clap=new Float32Array(16000);
 assert.throws(()=>geom.clap(clap));
 clap[3208]=1;assert.equal(geom.clap(clap).time,.2);
 clap[9608]=1;assert.throws(()=>geom.clap(clap));
 const wrists=Array.from({length:24},(_,i)=>{
  const image=[];for(const j of [11,12,23,24,15,16])image[j]=[j===16?Math.min(.4,Math.abs(i-12)*.08):0,j>=23?.5:0,1];
  return {image};
 });
 assert.equal(geom.handClap(wrists,24).time,.5);
 assert.throws(()=>geom.handClap([],24));
 const {align,speech}=require('../electron/services/voiceVisemes');
 const args={words:[{word:'ma',start:0,end:.5},{word:'pa',start:.5,end:1}]};
 const pcm=new Float32Array(16000);
 for(let i=0;i<16000;i++)if(i>=3200&&i<6400||i>=10400&&i<15200)pcm[i]=.2*Math.sin(i*.2);
 const hard=await speech(args,0,19,20),aligned=align(args,0,19,20,pcm);
 const error=c=>[4,6,13,15].map((f,i)=>Math.abs(f-c.filter(k=>k.shape!=='rest')[i].frame));
 const silent=c=>[0,1,2,3,8,9,10,11,12,19].filter(f=>c.findLast(k=>k.frame<=f)?.level).length;
 console.log('Synthetic cue errors',error(hard),error(aligned),'silent frames',silent(hard),silent(aligned));
 assert.equal(silent(aligned),0);assert.deepEqual(error(aligned),[0,1,0,0]);
 const hiss={words:[{word:'sa',start:0,end:1}]};
 for(let i=0;i<16000;i++)pcm[i]=.2*Math.sin(i*(i<3200?1.6:.2));
 const oldTransition=(await speech(hiss,0,19,20))[1].frame;
 const transition=align(hiss,0,19,20,pcm)[1].frame;
 console.log('S to vowel at frame 4',oldTransition,transition);
 assert.equal(transition,4);
 const cues=[{frame:2,shape:'MBP',level:1}];
 assert.deepEqual(await speech({...args,cues,filePath:'unused'},0,19,20),cues);
 const {execFileSync}=require('child_process'),{ffmpegPath}=require('ffmpeg-ffprobe-static');
 const refs=[25,30].map((fps,i)=>{
   const filePath=path.join(root,'camera'+i+'.mp4');
   const raw=path.join(root,'wave'+i+'.bin'),samples=new Float32Array(16000);
   samples[3208+i*2400]=1;
   fs.writeFileSync(raw,Buffer.from(samples.buffer));
   execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','color=size=64x64:rate='+fps+':duration=1','-f','f32le','-ar','16000','-i',raw,'-c:v','libx264','-threads','1','-c:a','aac',filePath],{windowsHide:true});
   return {filePath,inSeconds:0};
 });
 await geom.sync(refs);
 assert(Math.abs(refs[1].inSeconds-.15)<.011);
 console.log('25/30 fps clap offset',refs[1].inSeconds);
 const queue=require('../electron/services/externalQueue');
 const source=path.join(root,'scene.blend');fs.writeFileSync(source,'fixture');
 for(const [key,pattern] of [['stopMB',/stop limit/],['softMB',/soft limit/]]){
  const state={id:require('crypto').randomUUID(),total:3,settings:{queue:queue.settings({[key]:3000})}};
  await assert.rejects(queue.run({state,root,tmp:root,selection:{source},sample:async()=>4000,signal:new AbortController().signal,launch:()=>assert.fail()}),pattern);
 }
 assert.throws(()=>queue.settings({resume:'../unsafe'}));
 assert.throws(()=>queue.settings({engine:'unsupported'}));
 const views=[[],[]],cameras=[0,1].map(()=>({width:960,height:540,fov:60,fovAxis:'vertical'}));
 const f=270/Math.tan(Math.PI/6);
 for(let i=0;i<20;i++){
  for(let v=0;v<2;v++){
   const image=[];
   for(const j of [11,12,13,14,15,16,23,24,25,26,27,28]){
    const x=(j%2?1:-1)*(.18+(j===15?.12:0)),y=4-i*.04+.13*Math.sin(i*.2+j),z=j<=12?.45:j<23?.3*Math.sin(i+j):j<=24?0:-.6;
    const depth=v?4-x:y;
    image[j]=[.5+(v?y-3.6:x)*f/depth/960,.5-z*f/depth/540,1];
   }
   views[v].push({image});
  }
 }
 const opts={baselineMeters:Math.hypot(4,3.6)};
 const pose=await geom.calibrate(views,cameras,opts);
 console.log('Stereo',pose.inliers,pose.medianPx,pose.parallaxDegrees);
 assert(pose.medianPx<.01&&pose.parallaxDegrees>70);
 await assert.rejects(geom.calibrate([views[0],views[0]],cameras,opts),/inconclusive/);
 await assert.rejects(geom.calibrate(views,cameras,{}),/lens/);
 // A camera dolly and inverse subject translation produce identical image scale.
 const sizes=[0,.625,1.25].map(d=>1.7*f/(4-d));
 assert.deepEqual(sizes,[4,3.375,2.75].map(z=>1.7*f/z));
 console.log('Indistinguishable fixed subject and moving subject spans',sizes);
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.remove(root));
