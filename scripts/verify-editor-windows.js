const fs=require('fs-extra'),assert=require('assert/strict'),path=require('path'),{randomUUID:id}=require('crypto');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const ff=(...args)=>require('child_process').execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true,maxBuffer:8e6});
const {sample}=require('../electron/shared/editorClock.cjs');
async function test(dir){
 const file=n=>path.join(dir,n),fps=24,start=7,cut=151,end=295;
 const v=file('cuts.mp4'),a=file('impulses.wav');
 ff('-f','lavfi','-i','color=red:s=320x180:r=24:d=7','-f','lavfi','-i','color=blue:s=320x180:r=24:d=7','-filter_complex','[0:v]trim=end_frame=151[r];[r][1:v]concat=n=2:v=1:a=0','-c:v','libx264',v);
 const samples=Buffer.alloc(48000*13*4);
 const events=[sample(cut,fps)-361,sample(cut,fps)+419];
 for(const n of events)samples.writeFloatLE(.6,n*4);
 await fs.writeFile(file('pcm'),samples);
 ff('-f','f32le','-ar','48000','-ac','1','-i',file('pcm'),a);
 const track=(kind,clips=[])=>({id:id(),kind,clips});
 const clip={id:id(),inFrame:0,frames:312,filePath:null};
 const sequence={id:id(),settings:{width:320,height:180,fps},tracks:[track('visual',[clip]),track('narration',[{...clip,id:id(),filePath:a,at:0}]),track('music')]};
 const api=require('../electron/services/editorProjectService').createEditorProjectService(()=>({projectsRoot:dir,tempRoot:dir}));
 const p=await api.create({type:'sceneEditor',filePath:v,recipe:{timeline:sequence}});
 const args={projectId:p.id,revision:p.revision,progressive:true,startFrame:start,endFrame:cut,size:640};
 require('../electron/agent/contracts.cjs').validateArguments('hub_editor_audition',args);
 const left=await api.audition(args),right=await api.audition({...args,startFrame:left.nextFrame,endFrame:end});
 assert.equal(left.sampleEnd,right.sampleStart);
 const all=await api.audition({...args,progressive:false,endFrame:end});
 assert.equal(all.segments.hits,2);
 for(const [index,r] of [left,right].entries()){
   const frames=ff('-i',r.filePath,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
   assert.equal(frames.length,144*3);
   for(let i=0;i<144;i++)assert(frames[i*3+index*2]>210);
   const pcm=ff('-i',r.filePath,'-map','0:a','-ac','1','-f','f32le','pipe:1');
   let peak=0;
   for(let i=0;i<pcm.length;i+=4)if(Math.abs(pcm.readFloatLE(i))>Math.abs(pcm.readFloatLE(peak)))peak=i;
   console.log('Decoded AAC impulse',peak/4+r.sampleStart,'target',events[index]);
   assert(Math.abs(peak/4+r.sampleStart-events[index])<8);
 }
 const raw=path.join(dir,'editor-segments',p.id);
 const found=[];
 for(const name of await fs.readdir(raw)){
   const pcm=await fs.readFile(path.join(raw,name,'pre'));assert.equal(pcm.length,288000*8);
   for(let i=0;i<pcm.length;i+=8)if(pcm.readFloatLE(i)>.1)found.push(i/8);
 }
 assert.deepEqual(found.sort((a,b)=>a-b),[419,288000-361]);
 console.log('Both progressive windows, all 288 frames, PCM sample indices and segment reuse passed');
}
fs.mkdtemp(path.join(require('os').tmpdir(),'hub-windows-')).then(root=>test(root).finally(()=>fs.remove(root))).catch(e=>{console.error(e.stack);process.exitCode=1});
