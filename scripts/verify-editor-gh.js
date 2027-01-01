const fs=require('fs-extra'),os=require('os'),path=require('path'),assert=require('assert/strict');
const {randomUUID:id}=require('crypto');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const exec=(bin,args)=>require('child_process').execFileSync(bin,['-v','error',...args],{windowsHide:true,maxBuffer:2e7});
const ff=(...a)=>exec(ffmpegPath,a);
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const tl=require('../electron/shared/editorTimeline.cjs');
async function test(root){
 const file=n=>path.join(root,n),api=require('../electron/services/editorProjectService').createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
 const pic=file('native.png'),data=Buffer.alloc(64*48*8);
 for(let j=0;j<64*48;j++)[12345,45678,33333,65535].forEach((v,k)=>data.writeUInt16BE(v,j*8+k*2));
 await fs.writeFile(file('raw'),data);
 ff('-f','rawvideo','-pixel_format','rgba64be','-video_size','64x48','-i',file('raw'),pic);
 const depth16={working:'srgb',output:'srgb'},asset={kind:'image',filePath:pic};
 const left={shape:'rectangle',points:[[0,0],[.5,1]]};
 const layer={id:id(),points:[[0,0],[1,1]],width:.01,color:'#ffffff',shape:'image',filePath:pic,effects:{mask:left,outline:{radius:2,color:'#ff0000'}}};
 const pixels=f=>ff('-i',f,'-frames:v','1','-pix_fmt','rgba64be','-f','rawvideo','pipe:1');
 const photo=async recipe=>pixels((await renderMediaEdit('photoEditor',asset,recipe,root)).destinationPath);
 const at=(b,x,y=20,c=0)=>b.readUInt16BE((y*64+x)*8+c*2);
 for(const [x,width,edge] of [[7,64,39],[20,32,36]]){
   const r={sourceOpacity:0,strokes:[{...layer,layout:{x,y:0,width,height:48,anchorX:0,anchorY:0},filters:width===32?[{type:'invert',mask:{...left,points:[[.5,0],[1,1]]}}]:[]}]};
   const deep=await photo({...r,depth16}),legacy=await photo(r);
   for(const b of [deep,legacy]){
     assert(at(b,edge)>65000&&at(b,edge+1)>65000&&at(b,edge+2,20,3)===0);
     assert(at(b,edge-1,20,3)>65000);
   }
   assert.equal(at(deep,edge-1),width===32?65535-12345:12345);
 }
 const rotated=await photo({depth16,sourceOpacity:0,strokes:[{...layer,rotation:90}]});
 assert.equal(at(rotated,32,12),12345);assert.equal(at(rotated,32,36,3),0);
 const warped=await photo({depth16,strokes:[{...layer,warp:{mode:'perspective',points:[[0,0],[1,0],[0,1],[1,1]]}}]});
 assert.equal(at(warped,10),12345);
 const text={shape:'text',color:'#ffffff',points:[[.1,.1]],width:.01,text:'Hi',font:'Arial',fontSize:.3};
 const type=await photo({depth16:{...depth16,drawingPlates:true},strokes:[text]});
 assert(!type.equals(data));assert.equal(at(type,61),12345);
 let p=await api.create({type:'photoEditor',filePath:pic,recipe:{depth16}});
 p=await api.change({action:'repair',projectId:p.id,revision:p.revision,repair:{mode:'clone',radius:.1,strokes:[[[.6,.5],[.7,.5]]],sample:[.2,.5]}});
 const patch=pixels(p.recipe.strokes[0].filePath);assert(patch.includes(Buffer.from([48,57,178,110])));
 console.log('Native masks, shifted/scaled/rotated edges, canvas filters, perspective, text and 16-bit clone passed');
 for(const action of ['exportPsd','exportPsb']){
   const original=await api.create({type:'photoEditor',filePath:pic,recipe:{depth16:{...depth16,photoshop16:true},strokes:[layer]}});
   const out=await api.change({projectId:original.id,revision:original.revision,action});
   const copy=await api.create({type:'photoEditor',filePath:out.filePath});
   assert.equal(copy.recipe.strokes.length,2);assert.equal(copy.recipe.depth16.working,'srgb');
   const reopened=pixels((await renderMediaEdit('photoEditor',copy.asset,copy.recipe,root)).destinationPath);
   assert.equal(at(reopened,10),12345);assert.equal(at(reopened,33),65535);
   if(action==='exportPsd'){
     const merged=pixels(out.filePath);
     assert.equal(at(merged,10),12345);assert.equal(at(merged,33),65535);
   }
   console.log(action,'16-bit layers passed');
 }
 const v=file('held.mp4');
 ff('-f','lavfi','-i','color=red:s=320x180:r=24:d=1','-f','lavfi','-i','color=blue:s=320x180:r=24:d=1','-filter_complex',"[0:v][1:v]concat=n=2:v=1:a=0,drawbox=x=140:y=74:w=40:h=32:color=white:t=4,select='not(between(n,6,23))'",'-fps_mode','vfr','-c:v','libx264',v);
 const video={kind:'video',filePath:v},meta=await probeVideoFile(v);
 assert(meta.variableRate);
 const mkv=file('held.mkv');ff('-i',v,'-c','copy',mkv);
 assert((await probeVideoFile(mkv)).variableRate);
 const lane=(kind,...clips)=>({id:id(),kind,clips});
 const c={id:id(),at:0,inFrame:12,filePath:v,frames:24,grade:{stack:[{type:'region',x:.5,y:.5,rx:.1,ry:.1,exposure:-1,points:[{x:.3,y:.3},{x:.7,y:.3},{x:.7,y:.7},{x:.3,y:.7}]}]}};
 const t=tl.validate({id:id(),settings:{fps:24,width:320,height:180},tracks:[lane('visual',{id:id(),inFrame:12,filePath:null,frames:24}),lane('narration'),lane('music'),lane('picture',c)]});
 p=await api.create({type:'sceneEditor',filePath:v,recipe:{timeline:t}});
 const grade=async args=>api.grading({projectId:p.id,revision:p.revision,clipId:c.id,frame:0,action:'source',...args});
 for(const args of [{},{mode:'mask'},{clipId:t.tracks[0].clips[0].id},{frame:12}]){
   const jpeg=file(id()+'.jpg');await fs.writeFile(jpeg,Buffer.from((await grade(args)).data,'base64'));
   assert(at(pixels(jpeg),0,0,args.frame?2:0)>55000);
 }
 const tracked=await grade({action:'track',stage:0,count:10});
 assert.equal(tracked.keys.length,10);assert(tracked.keys.every(k=>k.frame<10&&Math.abs(k.x-.5)<.01));
 const laneClip=t.tracks[3].clips[0];
 const plane=laneClip.grade.stack[0];
 plane.points=[{x:.44,y:.42},{x:.56,y:.42},{x:.56,y:.58},{x:.44,y:.58}];
 laneClip.timestampConform=true;
 p=await api.create({type:'sceneEditor',filePath:v,recipe:{timeline:t}});
 const planar=await grade({action:'track',stage:0,count:10,planar:true});
 assert.equal(planar.keys.length,10);
 plane.planeKeys=planar.keys;
 const frame=file('plane.png');
 await renderSequence(tl.validate(t),video,meta,frame,{time:4/24});
 assert(pixels(frame).readUInt16BE((90*320+160)*8)<42000);
 delete plane.planeKeys;
 plane.points=[{x:.3,y:.3},{x:.7,y:.3},{x:.7,y:.7},{x:.3,y:.7}];

 laneClip.grade.stack.unshift({type:'curve',channel:'rgb',points:[[0,0],[1,.9]]},{type:'hsl',hue:0,width:40,saturation:1,exposure:-.5});
 laneClip.speed=2;laneClip.frames=12;
 const testFrame=file('grade.png');
 await renderSequence(tl.validate(t),video,meta,testFrame,{time:0});
 const image=pixels(testFrame),red=(x,y)=>image.readUInt16BE((y*320+x)*8);
 assert(red(15,15)>25000&&red(15,15)<50000&&red(160,90)<red(15,15)*.75);
 console.log('Held VFR source, mask, tracked keys and ordered grade pixels passed');
 const wav=file('audio.wav');
 ff('-f','lavfi','-i','aevalsrc=0.25:s=48000:d=1',wav);
 t.tracks[1].clips=[{id:id(),filePath:wav,frames:24,inFrame:0,at:0,sampleEdit:{skip:7,delay:13,length:1000,keys:[{sample:0,gain:0},{sample:500,gain:1}]},sound:{pan:-1}}];
 t.tracks[1].sends={effects:.5};
 t.buses={effects:{solo:true,sound:{pan:-.1}}};
 const meter={pre:file('pre'),post:file('post')};
 await renderSequence(tl.validate(t),video,meta,file('meter.mp4'),{range:{startFrame:0,endFrame:24},meter});
 const pcm=await fs.readFile(meter.pre),a=n=>pcm.readFloatLE(n*8);
 assert.equal(pcm.length,48000*8);assert.equal(a(13),0);assert(a(14)>0&&a(513)>.06&&a(513)<.1&&Math.abs(a(263)/a(513)-.5)<.001);
 assert.equal(pcm.readFloatLE(513*8+4),0);assert.equal(a(1013),0);
 for(const codec of ['hevc','dnxhr']){
   const out=await renderMediaEdit('sceneEditor',video,{timeline:t,delivery:{codec}},root);
   const probe=JSON.parse(exec(ffprobePath,['-show_streams','-of','json',out.destinationPath])).streams[0];
   assert.equal(probe.codec_name,codec==='hevc'?codec:'dnxhd');assert.equal(+probe.nb_frames,24);
   assert(pixels(out.destinationPath).length===320*180*8);console.log(codec,probe.pix_fmt);
 }
 const interchange=require('../electron/services/editorOtio').interchange;
 const simple=structuredClone(t);simple.tracks.pop();simple.tracks[1].clips=[];
 const exchange=await interchange(simple,video,'cuts',new AbortController().signal);
 const otio=file('cuts.otio');await fs.writeJson(otio,exchange.timeline);
 p=await api.create({type:'sceneEditor',filePath:otio});p=await api.open(p.id);
 assert.equal(p.recipe.timeline.tracks[3].clips[0].inFrame,12);
 assert(at(pixels((await renderMediaEdit('sceneEditor',p.asset,p.recipe,root)).destinationPath),0,0)>50000);
 exchange.timeline.tracks.children[0].children[0].media_reference.target_url='https://invalid.test/x.mp4';
 await fs.writeJson(otio,exchange.timeline);await assert.rejects(api.create({type:'sceneEditor',filePath:otio}),/local/);
 console.log('Sample automation, stereo balance, codecs and editable OTIO reopen passed');
}
fs.mkdtemp(path.join(os.tmpdir(),'hub-gh-')).then(root=>test(root).finally(()=>fs.remove(root))).catch(e=>{console.error(e.stack,e.stderr);process.exitCode=1;});
