const assert=require('node:assert/strict'),fs=require('fs-extra'),os=require('os'),path=require('path');
const {randomUUID:id}=require('crypto'),{execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const ff=(...args)=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true,maxBuffer:32e6});
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
async function test(root){
  const service=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
  const file=n=>path.join(root,n);
  const src=file('plate.mov'),logo=file('logo.png'),green=file('screen.png'),clock=file('clock.mov');
  const make=(out,filter)=>ff('-f','lavfi','-i','nullsrc=size=320x180:rate=24:duration=2,format=yuv444p,geq=lum='+filter+':cb=128:cr=128','-f','lavfi','-i','sine=frequency=440:duration=2','-c:v','ffv1','-c:a','pcm_s16le','-f','matroska',out);
  make(src,'32+180*between(X\\,64+3*N\\,192+3*N)*between(Y\\,45\\,135)');
  make(clock,'32+4*N');
  ff('-f','lavfi','-i','color=red:s=320x180','-frames:v','1',logo);
  ff('-f','lavfi','-i','color=0x00ff00:s=320x180,format=rgb24,drawbox=x=100:y=50:w=120:h=80:color=0x80b060:t=fill','-frames:v','1',green);
  const clip=(filePath,fx)=>({id:id(),inFrame:0,frames:12,filePath,fx});
  const tr=(kind,clips=[])=>({id:id(),kind,clips});
  let p;
  async function project(base,overlay){
    p=await service.create({filePath:base.filePath,type:'sceneEditor',recipe:{timeline:{id:id(),settings:{width:320,height:180,fps:24},
      tracks:[tr('visual',[base]),tr('narration'),tr('music'),...(overlay?[tr('overlay',[{...overlay,at:0}])]:[])]}}});
  }
  const args=()=>({projectId:p.id,revision:p.revision});
  const patch=async(c,fx)=>p=await service.change({...args(),action:'batch',operations:[{kind:'patchClip',id:c.id,patch:{fx}}]});
  const pixels=async()=>{
    const png=await service.change({...args(),action:'exportPngSequence'});
    const data=ff('-i',path.join(png.folder,'frame-%06d.png'),'-pix_fmt','rgba','-f','rawvideo','pipe:1');
    return (x,y,n=0)=>{const i=((180*n+y)*320+x)*4;return [...data.subarray(i,i+4)];};
  };
  const analyze=(c,mode,action='track')=>{
    const a={...args(),action,mode,clipId:c.id,frame:0,count:12};
    validateArguments('hub_editor_grading',a);return service.grading(a);
  };
  const keyed=clip(green,{key:{color:'#00ff00',spill:1}});
  await project(keyed);
  let px=await pixels();
  console.log('Key',px(10,10),px(160,90));
  assert.equal(px(10,10)[3],0);assert(px(160,90)[3]>250&&px(160,90)[1]<135);
  await patch(keyed,{key:{color:'#00ff00',matte:true}});
  const scope=await service.grading({...args(),action:'scopes',frame:0});
  assert(scope.min[0]<.03&&scope.max[0]>.96);
  px=await pixels();
  assert.equal(px(10,10)[3],0,'Matte view must not bake into delivery');
  const points=[{x:.2,y:.25},{x:.6,y:.25},{x:.6,y:.75},{x:.2,y:.75}];
  const pin=clip(logo,{pin:{points}});
  await project(clip(src),pin);
  assert((await analyze(pin,'pin','source')).data.length>100);
  await assert.rejects(patch(pin,{pin:{points:[...points].reverse()}}),/convex/);
  const motion=await analyze(pin,'pin');
  console.log('Pin',motion.keys.at(-1));
  assert.equal(motion.keys.length,12);
  await patch(pin,{pin:{points,keys:motion.keys}});
  px=await pixels();
  for(let i=0;i<12;i++){
    const a=px(72+3*i,90,i),b=px(56+3*i,90,i);
    assert(a[0]>220&&a[1]<40&&b[0]<70,JSON.stringify([i,a,b]));
  }
  const skew=[{x:.3,y:.2},{x:.8,y:.34},{x:.62,y:.7},{x:.2,y:.8}];
  await patch(pin,{pin:{points:skew}});
  px=await pixels();
  assert(px(140,90)[1]<40&&px(140,90)[0]>200);
  assert(px(218,120)[0]<80);
  const region={x:.2,y:.25,rx:.05,ry:.08};
  const subject=clip(src,{mask:region});
  await project(subject);
  await patch(subject,{mask:{...region,x:.9,rx:.025}});
  await assert.rejects(analyze(subject,'mask'),/edge or texture/);
  await patch(subject,{mask:region});
  const {keys}=await analyze(subject,'mask');
  await patch(subject,{mask:{...region,keys}});
  px=await pixels();assert(px(97,45,11)[3]>250&&px(64,45,11)[3]===0);
  await patch(subject,{stabilize:{...region,crop:1.1,keys}});
  px=await pixels();
  for(let i=0;i<12;i++)assert(px(60,90,i)[0]>170&&px(48,90,i)[0]<60);
  console.log('Tracking and stabilization passed');
  const ramp={keys:[{frame:0,speed:.5},{frame:12,speed:1.5}]};
  const shot=clip(clock,{ramp});await project(shot);
  const render=async(name)=>{
    const out=file(name+'.mov');
    await renderSequence(p.recipe.timeline,p.asset,await probeVideoFile(clock),out,{master:'422'});
    const bytes=ff('-i',out,'-pix_fmt','yuv422p10le','-f','rawvideo','pipe:1');
    assert.equal(bytes.length,12*320*180*4);
    assert(!ff('-i',out,'-map','0:a','-f','s16le','pipe:1').some(Boolean));
    return Array.from({length:12},(_,i)=>(bytes.readUInt16LE(i*320*180*4)-128)/16);
  };
  await assert.rejects(patch(shot,{ramp:{keys:[{frame:0,speed:5}]}}),/between/);
  const samples=await render('sample');
  console.log('Sampled',samples);
  samples.forEach((v,i)=>assert(Math.abs(v-Math.floor(i*.5+i*i/24))<.3));
  p=await service.change({...args(),action:'batch',operations:[{kind:'splitClip',id:shot.id,frame:5}]});
  assert.deepEqual(await render('split'),samples);
  p=await service.change({...args(),action:'undo'});
  await patch(shot,{ramp:{...ramp,flow:true}});
  const unsupported={...p.recipe.timeline,color:{working:'pq',output:'pq'}};
  await assert.rejects(renderSequence(unsupported,p.asset,await probeVideoFile(clock),file('no.mov'),{master:'422'}),/frame sampling/);
  const interpolated=await render('flow');
  console.log('Interpolated',interpolated);
  assert(interpolated.some((v,i)=>v>samples[i]+.25));
  interpolated.forEach((v,i)=>assert(Math.abs(v-(i*.5+i*i/24))<.6));
  await patch(shot,{ramp});
  assert.deepEqual(await render('fallback'),samples);
  await project(clip(src,{ramp:{keys:[{frame:0,speed:.5}],flow:true}}));
  const result=await pixels();
  assert(result(68,90,0)[0]>160&&result(68,90,11)[0]<70);
}
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'video-fx-'));
 try{await test(root);console.log('Video effects passed');}finally{await fs.remove(root);}
})().catch(e=>{console.error(e,e.stderr?.toString().slice(-500));process.exitCode=1;});
