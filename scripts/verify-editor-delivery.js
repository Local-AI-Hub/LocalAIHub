const assert=require('node:assert/strict');
const fs=require('fs-extra'),path=require('node:path'),os=require('node:os');
const {randomUUID:id}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {validateRecipe}=require('../electron/shared/mediaEdits.cjs');
const ff=args=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true,maxBuffer:32e6});
async function verify(dir){
  const file=n=>path.join(dir,n);
  const src={kind:'image',filePath:file('source.png')};
  ff(['-f','lavfi','-i','color=0x345070:s=96x64,format=rgba','-frames:v','1',src.filePath]);
  const photo=async recipe=>(await renderMediaEdit('photoEditor',src,recipe,dir)).destinationPath;
  const rgba=p=>ff(['-i',p,'-frames:v','1','-pix_fmt','rgba','-f','rawvideo','pipe:1']);
  const original=rgba(src.filePath);
  const mask=[{radius:.2,points:[[.5,.5],[.55,.5]]}];
  const adjusted=rgba(await photo({adjustments:{brightness:.3,mask}}));
  const delta=x=>adjusted[4*(32*96+x)]-original[4*(32*96+x)];
  assert(delta(48)>70 && delta(38)>20 && delta(38)<60 && delta(20)===0,'Mask center, feather and exterior');
  for(const [field,amount] of [['contrast',.5],['temperature',.5],['saturation',-1]]){
    const [r,g,b]=rgba(await photo({adjustments:{[field]:amount}}));
    if(field==='temperature')assert(r>original[0]+25&&b<original[2]-25);
    if(field==='contrast')assert(r<original[0]-20&&b<original[2]);
    if(field==='saturation')assert(r===g&&g===b);
  }
  for(const format of ['png','jpeg','webp']){
    const options={canvasSize:{width:120,height:80},delivery:{format,width:241,height:161,quality:83}};
    const out=await photo(options),meta=await probeVideoFile(out),buf=rgba(out);
    assert.deepEqual([meta.width,meta.height],[241,161]);
    if(format==='jpeg')assert(Math.min(...buf.subarray(0,3))>245);
    else assert.equal(buf[3],0);
    const center=4*(80*241+120);assert(buf[center+3]>250);
    if(format!=='png'){
      const lower=await photo({...options,delivery:{...options.delivery,quality:8}});
      assert(!(await fs.readFile(out)).equals(await fs.readFile(lower)),'Quality must reach the encoder');
    }
  }
  ff(['-f','lavfi','-i','color=blue:s=96x64','-frames:v','1',file('blue.png')]);
  ff(['-f','lavfi','-i','sine=frequency=800:duration=0.25:sample_rate=48000',file('tone.wav')]);
  const track=(kind,clips)=>({id:id(),kind,clips});
  const clip=(filePath,frames,patch={})=>({id:id(),filePath,inFrame:0,frames,...patch});
  const timeline={id:id(),settings:{width:960,height:540,fps:24},tracks:[
    track('visual',[clip(null,12),clip(file('blue.png'),12,{transition:{type:'fade',frames:4}})]),
    track('narration',[clip(file('tone.wav'),6,{at:14})]),track('music',[])],
    captions:{id:id(),style:{size:14},cues:[{id:id(),start:.5,end:.75,text:'Cue'}]}};
  const delivery={startFrame:6,endFrame:22,width:1920,height:1080,fps:50};
  const recipe=validateRecipe('sceneEditor',{timeline,delivery}),probe=await probeVideoFile(src.filePath);
  const proxy=file('proxy.mp4');
  await renderSequence(recipe.timeline,src,probe,proxy,{proxy:true});
  const pm=await probeVideoFile(proxy);assert.deepEqual([pm.width,pm.height,pm.fps,pm.frameCount],[640,360,24,24]);
  const movie=(await renderMediaEdit('sceneEditor',src,recipe,dir)).destinationPath;
  const vm=await probeVideoFile(movie);
  assert.deepEqual([vm.width,vm.height,vm.fps,vm.frameCount],[1920,1080,50,33]);
  const sample=(p,n)=>ff(['-i',p,'-vf',"select='eq(n,"+n+")',scale=160:90",'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  for(const [exportFrame,sourceFrame] of [[0,6],[17,14],[29,20]]){
    const a=sample(movie,exportFrame),b=sample(proxy,sourceFrame);
    let error=0;for(let i=0;i<a.length;i++)error+=Math.abs(a[i]-b[i]);
    assert(error/a.length<3,'Frame mismatch at '+sourceFrame+' (mean '+error/a.length+')');
    const white=a.some((v,i)=>i%3===0&&v>150&&a[i+1]>150&&a[i+2]>150);
    assert.equal(white,sourceFrame===14,'Caption timing');
  }
  const pcm=ff(['-i',movie,'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1']);
  function rms(time){let sum=0;for(let i=0;i<1200;i++)sum+=pcm.readFloatLE(4*(Math.floor(time*48000)+i))**2;return Math.sqrt(sum/1200);}
  assert(rms(.2)<.001&&rms(.4)>.04&&rms(.62)<.001,'Trimmed narration timing');
  console.log('Verified adjustments and soft mask, exact dimensions, JPEG matte, PNG/WebP alpha and encoder quality. Verified proxy and 1080p range export with caption, transition, audio and frame-rate conversion.');
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-delivery-'));try{await verify(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e);process.exitCode=1;});
