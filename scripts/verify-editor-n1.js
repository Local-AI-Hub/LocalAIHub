const fs=require('fs-extra'),os=require('os'),path=require('path'),assert=require('assert/strict');
const {randomUUID:id}=require('crypto');
const {execFileSync}=require('child_process');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const fixture=path.resolve('private-benchmarks/EditorParity076/dot-n-live');
const run=(bin,...args)=>execFileSync(bin,['-v','error',...args],{windowsHide:true,maxBuffer:8*1024**2});
const ff=(...args)=>run(ffmpegPath,'-threads','1','-filter_threads','1',...args);
function tags(f,rgb=false){
 const s=JSON.parse(run(ffprobePath,'-select_streams','v:0','-show_streams','-of','json',f)).streams[0];
 // MOV ProRes nclc has no explicit range flag. Check legal levels via zscale.
 const range=s.codec_name==='prores'&&!s.color_range?'tv':s.color_range;
 assert.deepEqual([s.color_space,range,s.color_transfer,s.color_primaries],[rgb?'gbr':'bt709',rgb?'pc':'tv','bt709','bt709'],path.basename(f)+' '+JSON.stringify(s));
}
function pixels(f,still=false){
 // Let zscale read input transfer, range, matrix and primaries from the file.
 const raw=ff('-i',f,'-vf',still?'format=rgb24':'zscale=primaries=709:transfer=709:matrix=gbr:range=full,format=gbrp,format=rgb24','-an','-f','rawvideo','pipe:1');
 assert.equal(raw.length,(still?1:6)*320*180*3);
 return Array.from({length:still?1:6},(_,i)=>[80,240].flatMap(x=>{
   const j=((180*i+90)*320+x)*3;return [...raw.subarray(j,j+3)];
 }));
}
async function main(root){
 const first=path.join(fixture,'Image sequence','Plate 1001.exr'),control=path.join(fixture,'Display 709 control.mp4');
 const plate=await require('../electron/services/editorIngest').sequence(first,6,24,root);
 tags(plate,true);
 const old=path.join(path.dirname(plate),id()+'.mkv');
 ff('-start_number','1001','-i',first.replace('1001','%04d'),'-frames:v','6','-c:v','ffv1','-pix_fmt','gbrap16le','-threads','2',old);
 const decode=f=>ff('-i',f,'-f','rawvideo','-pix_fmt','gbrap16le','pipe:1');
 assert(decode(plate).equals(decode(old)),'Conform changed sample values');
 const external=path.join(root,'external-linear.mkv');
 await fs.copyFile(old,external);
 assert(!(await probeVideoFile(external)).displayPlate,'External linear RGB misidentified as a Hub conform');
 async function output(filePath,name,options={},color,overlay=false){
   const clip={id:id(),filePath,frames:6,inFrame:0};
   const tr=(kind,...clips)=>({id:id(),kind,clips});
   const mixed=name==='mixed.mxf';
   const primary=mixed?[{...clip,frames:3},{...clip,id:id(),filePath:plate,inFrame:3,frames:3}]:[clip];
   const t=require('../electron/shared/editorTimeline.cjs').validate({id:id(),settings:{fps:24,width:320,height:180},color,
     tracks:[tr('visual',...(overlay?[{id:id(),gap:true,frames:6,inFrame:0}]:primary)),tr('narration'),tr('music'),...(overlay?[tr('picture',{...clip,at:0})]:[])]});
   if(name==='progressive'){
     const doc={sequence:t,timelineRecipe:{},asset:{kind:'video',filePath}};
     const result=await require('../electron/services/editorRange').audition(doc,id(),root,{startFrame:0,endFrame:6,progressive:true});
     tags(result.filePath);return pixels(result.filePath);
   }
   const f=path.join(root,name);
   if(options.master==='exr')await fs.mkdir(f);
   await renderSequence(t,{kind:'video',filePath},await probeVideoFile(filePath),f,options);
   if(options.master==='exr'){
     const raw=ff('-i',path.join(f,'frame-%06d.exr'),'-pix_fmt','gbrapf32le','-f','rawvideo','pipe:1');
     const plane=320*180;
     assert.equal(raw.length,6*plane*16);
     for(let i=0;i<6;i++)for(const x of [80,240]){
       const sample=[2,0,1,3].map(k=>raw.readFloatLE(4*((4*i+k)*plane+90*320+x)));
       close(sample,[.2+.07*i,.3,.1,x===80?1:.5],.003);
     }
     return;
   }
   const still=options.time!=null;
   if(!still)tags(f);
   const p=pixels(f,still);console.log(name,p[0]);return p;
 }
 const baseline=await output(control,'control.mxf',{master:'mxf'});
 const expected=await output(plate,'plate.mxf',{master:'mxf'});
 function close(a,b,tolerance){
   a.flat().forEach((v,i)=>assert(Math.abs(v-b.flat()[i])<=tolerance,'Channel '+i+' diff '+v+' vs '+b.flat()[i]));
 }
 close(expected[0],baseline[0],4);
 for(let i=0;i<6;i++){
   const rgb=[(.2+.07*i)*255,.3*255,.1*255];
   close(expected[i],[...rgb,...rgb.map(v=>v/2)],3);
 }
 await output(plate,'frames',{master:'exr'});
 close(await output(control,'mixed.mxf',{master:'mxf'}),baseline.slice(0,3).concat(expected.slice(3)),3);
 close(await output(plate,'progressive'),expected,5);
 for(const [name,opts] of [['preview.mp4',{proxy:true}],['master.mp4',{}],['still.png',{time:0}],['master.mov',{master:'422'}],['child.mkv',{master:'nested'}]]){
   close(await output(plate,name,opts),expected,5);
 }
 close(await output(old,'old.mxf',{master:'mxf'}),expected,1);
 close(await output(plate,'managed.mxf',{master:'mxf'},{working:'709',output:'709'}),expected,1);
 close(await output(plate,'picture.mxf',{master:'mxf'},undefined,true),expected,4);
 console.log('N1 verified');
}
fs.mkdtemp(path.join(os.tmpdir(),'hub-n1-')).then(root=>main(root).finally(()=>fs.remove(root))).catch(e=>{console.error(e.stack,e.stderr?.toString().slice(-400));process.exitCode=1;});
