const assert=require('node:assert/strict');
const fs=require('fs-extra'),os=require('os'),path=require('path'),{randomUUID:id}=require('crypto');
const {execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {validate}=require('../electron/shared/editorTimeline.cjs');
async function test(dir){
 const file=name=>path.join(dir,name);
 const ff=(args,input)=>execFileSync(ffmpegPath,['-v','error',...args],{input,windowsHide:true});
 const pixels=Buffer.alloc(160*96*4);
 for(let y=0;y<96;y++)for(let x=0;x<160;x++)
   pixels.set([0,255,0,x<50?0:x<110?128:255],4*(y*160+x));
 const src=file('cutout.png');
 ff(['-f','rawvideo','-pix_fmt','rgba','-s','160x96','-i','-','-frames:v','1',src],pixels);
 const t=validate({id:id(),settings:{width:160,height:96,fps:24},tracks:['visual','narration','music'].map(kind=>({kind,id:id(),clips:kind==='visual'?[{id:id(),inFrame:0,frames:4,filePath:src}]:[]}))});
 for(const [name,options] of [['plain.mp4',{}],['preview.png',{time:0}],['proxy.mp4',{proxy:true}],['master.mov',{master:'422'}],['transparent.mov',{master:'4444'}]]){
   await renderSequence(t,{filePath:src,kind:'image'},{width:160,height:96},file(name),options);
   const raw=ff(['-i',file(name),'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','-']);
   const channel=options.master==='4444'?3:1;
   const values=[20,80,135].map(x=>raw[4*(160*40+x)+channel]);
   console.log(name,values);
   assert(values[0]<8&&Math.abs(values[1]-128)<8&&values[2]>245);
 }
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-alpha-'));try{await test(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e);process.exitCode=1;});
