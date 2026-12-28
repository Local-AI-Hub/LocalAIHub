const assert=require('node:assert/strict');
const fs=require('fs-extra'),path=require('path'),os=require('os');
const {execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const ff=(...args)=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true,maxBuffer:48*1024**2});
const neutral={zoom:1,x:.5,y:.5};
const clip=(frames,inFrame=0)=>({frames,inFrame,start:neutral,end:neutral});
const settings={width:320,height:180,fps:30};
const captions={style:{font:'Arial',color:'#ffffff',size:8,position:'bottom'},cues:[
  {start:.2,end:.75,text:'First'},{start:1.5,end:2.8,text:'Second'}]};
const audio=file=>{
  const b=ff('-i',file,'-map','0:a:0','-ac','1','-ar','48000','-f','f32le','pipe:1');
  return new Float32Array(b.buffer,b.byteOffset,b.length/4);
};
function tone(data,start,end){
  const a=data.slice(start,end);
  let sum=0,first=-1,last=-1,cross=0;
  for(let i=0;i<a.length;i++){
    sum+=a[i]**2;
    if(a[i-1]<=0&&a[i]>0){
      if(first<0)first=i;
      last=i;
      cross++;
    }
  }
  return {rms:Math.sqrt(sum/a.length),hz:cross>1?Math.round((cross-1)*48000/(last-first)):0};
}
async function verify(dir){
  const file=name=>path.join(dir,name);
  const sources=process.argv.slice(2).map(x=>path.resolve(x));
  if(!sources.length){
    for(const vfr of [true,false]){
      const target=file(vfr?'variable.mp4':'constant.mp4');
      ff('-f','lavfi','-i','color=red:s=320x180:r=30:d=1','-f','lavfi','-i','color=blue:s=320x180:r=30:d=2',
        '-f','lavfi','-i','sine=frequency=997:sample_rate=48000:duration=2,adelay=1000',
        '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0'+(vfr?",select='lt(n,30)+not(mod(n,2))'":'')+'[v]',
        '-map','[v]','-map','2:a','-fps_mode','vfr','-c:v','libx264','-c:a','aac',target);
      sources.push(target);
    }
  }
  const size={width:320,height:180};
  const window={startFrame:1790,endFrame:1870,...size};
  const sounding={startFrame:1760,endFrame:1840,...size};
  const cases=[
    ['variable',0,88,'422',size],
    ['cuts',1,80,'4444',window],
    ['variable-mp4',0,88,null],
    ['variable-alpha',0,88,'4444'],
    ['cuts-mp4',1,80,null,window],
    ['cuts-tone',1,80,'422',sounding],
    ['cuts-tone-mp4',1,80,null,sounding],
    ['constant',1,90,'422',size],
    ['range',0,60,'422',{startFrame:15,endFrame:75,...size},true],
    ['square',1,90,'422',{width:240,height:240},true],
    ['native',1,90,'422'],
    ['long',1,2100,null]
  ];
  let failures=0;
  for(const [name,index,frames,master,delivery,burn] of cases){
    const src={filePath:sources[index],kind:'video'},probe=await probeVideoFile(src.filePath);
    const cuts=name.startsWith('cuts'),long=name==='long'||cuts;
    const clips=long?Array.from({length:70},(_,i)=>clip(30,i%2?30:0)):[clip(index?90:88)];
    const t={settings,tracks:[{kind:'visual',clips}],...(burn?{captions}:{})};
    const out=file(name+(master?'.mov':'.mp4'));
    await renderSequence(t,src,probe,out,{master,delivery});
    const data=audio(out),expected=frames*1600;
    const tail=tone(data,expected-1440,expected-96);
    const pixels=ff('-i',out,'-vf','crop=2:2:(iw-2)/2:(ih-2)/2,scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
    console.log(name,pixels.length/3,[...pixels.slice(0,3)],data.length,tail);
    try{
      assert.equal(pixels.length/3,frames);
      for(let i=0;i<frames;i++){
        const n=i+(delivery?.startFrame||0);
        const blue=long?Math.floor(n/30)%2:n>=30;
        assert(pixels[i*3+(blue?2:0)]>200,'wrong picture at '+i);
      }
      assert(Math.abs(data.length-expected)<=(master?0:1024),'wrong sample count');
      // The original window ends ten frames into a quiet clip. Shift
      // one cut earlier to check actual samples in the missing interval.
      if(delivery===window)assert(tail.rms<.002);
      else assert(tail.rms>.06&&Math.abs(tail.hz-997)<4,'lost marker tail');
      if(name==='variable'||name==='cuts-tone'){
        const folder=file(name+'-stems');
        await fs.ensureDir(folder);
        await renderSequence(t,src,probe,folder,{stems:true,delivery});
        const reference=audio(path.join(folder,'reference.wav'));
        assert.equal(reference.length,expected);
        // The master has limiter makeup gain. Compare normalized waveforms
        // with the independent pre-limiter stem over the final 100 ms.
        let dot=0,a=0,b=0;
        for(let i=expected-4800;i<expected;i++){
          dot+=data[i]*reference[i];a+=data[i]**2;b+=reference[i]**2;
        }
        const correlation=dot/Math.sqrt(a*b);
        console.log(name,'tail correlation',correlation);
        assert(correlation>.999);
      }
      if(long){
        for(let i=0;i<frames;i++){
          const blue=Math.floor((i+(delivery?.startFrame||0))/30)%2;
          const interval=tone(data,i*1600+240,i*1600+1360);
          assert(blue?interval.rms>.06:interval.rms<.002,'sound mismatch at '+i);
        }
      }
      if(!cuts){
        const onset=(30-(delivery?.startFrame||0))*1600;
        assert(tone(data,0,onset-480).rms<.002);
        assert(Math.abs(tone(data,onset+480,onset+19680).hz-997)<4);
      }
      if(burn){
        const rgb=ff('-i',out,'-vf',"select='eq(n,"+(name==='range'?0:12)+")'",'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
        assert(rgb.some((v,i)=>i%3===1&&v>180),'missing caption');
        if(name==='square')assert(rgb[0]<8&&rgb[3*120*240]>200,'incorrect letterbox');
      }
    }catch(e){console.error(name,e.message);failures++;}
  }
  assert.equal(failures,0);
  // Preserve a deliberately short mono soundtrack, a quiet gap and an
  // audible last clip at a different sample rate. Check a real overlay
  // through the resized opaque path as well as the uncovered edge.
  const short=file('short.mp4'),overlay=file('overlay.png'),out=file('mix.mov');
  ff('-f','lavfi','-i','color=red:s=320x180:r=30:d=1','-f','lavfi','-i',
    'sine=frequency=440:sample_rate=44100:duration=0.4','-c:v','libx264','-c:a','aac',short);
  ff('-f','lavfi','-i','color=blue:s=80x44','-frames:v','1',overlay);
  const t={settings,tracks:[
    {kind:'visual',clips:[clip(30),{...clip(15),gap:true},{...clip(30,30),filePath:sources[1]}]},
    {kind:'overlay',clips:[{...clip(6),filePath:overlay,at:0,keys:[{frame:0,scale:.5,x:.5,y:.5,opacity:1}]}]}
  ]};
  await renderSequence(t,{filePath:short},await probeVideoFile(short),out,{master:'422',delivery:size});
  const mixed=audio(out);
  assert.equal(mixed.length,120000);
  assert(Math.abs(tone(mixed,2400,16800).hz-440)<3);
  assert(tone(mixed,24000,71000).rms<.001);
  assert(Math.abs(tone(mixed,98000,120000).hz-997)<3);
  const rgb=ff('-i',out,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
  assert(rgb[0]>220&&rgb[(90*320+160)*3+2]>220);
  console.log('Short mixed-rate audio, gap and 422 overlay passed');
}
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sequence-delivery-'));
  try{await verify(dir);}finally{await fs.remove(dir);}
})().catch(e=>{console.error(e);process.exitCode=1;});
