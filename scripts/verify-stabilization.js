const assert=require('node:assert/strict'),fs=require('fs-extra'),path=require('path'),os=require('os');
const {randomUUID}=require('crypto'),{execFileSync}=require('child_process');
const ff=(...args)=>execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error',...args],{windowsHide:true,maxBuffer:16e6});
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const {sample,compile}=require('../electron/shared/performance.cjs');
async function run(root){
 for(const curve of ['hold','linear','smooth']){
  const r=compile({directions:[{enabled:true,start:0,end:47,curve,keys:[0,12].map(frame=>({frame,rotations:{31:[frame?52:0,0,0]},weights:{a:frame?1:0}}))}]});
  for(const f of [12,24,36,47]){
   const v=sample(r,f,{rotations:{}});assert.equal(v.rotations[31][0],52);assert.equal(v.weights.a,1);
  }
 }
 const {sourceFrames}=require('../electron/shared/sourceFrames.cjs');
 const discrepancy={fps:30,frameCount:278,durationSeconds:276/30};
 assert.equal(sourceFrames(discrepancy,30),278);
 assert.equal(sourceFrames({...discrepancy,nominalFps:60},30),276);
 assert.equal(sourceFrames({durationSeconds:1.001},30000/1001),30);
 const variable=path.join(root,'variable.mp4');
 ff('-f','lavfi','-i','testsrc2=size=96x64:rate=30:duration=2','-vf',"select='lt(n,30)+mod(n,2)'",'-fps_mode','vfr',variable);
 const vfr=await probeVideoFile(variable);
 assert.notEqual(vfr.fps,vfr.nominalFps);
 assert.equal(sourceFrames(vfr,30),60);
 assert.equal(sourceFrames(vfr,30),+ff('-i',variable,'-vf','fps=30','-f','framemd5','-').toString().split('\n').filter(line=>line.startsWith('0,')).length);
 const filePath=path.join(root,'source.mp4'),svc=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
 ff('-f','lavfi','-i',"testsrc2=size=320x180:rate=30,drawtext=text='%{n}':fontsize=38:x=50:y=50",'-frames:v','278','-c:v','libx264','-preset','ultrafast',filePath);
 const variableDoc=await svc.create({type:'sceneEditor',timelineWorkspace:true,filePath:variable});
 const timeline=variableDoc.recipe.timeline,parts=timeline.tracks[0].clips;
 assert.equal(parts[0].frames,60);
 const clipInfo=await svc.clipInfo({filePath:variable});
 assert.equal(require('../electron/shared/sourceFrames.cjs').streamFrames(clipInfo.streams[0],clipInfo.durationSeconds,30),60);
 parts[0].frames=30;parts.push({...parts[0],id:randomUUID(),inFrame:30,fx:{ramp:{keys:[{frame:0,speed:1}]}}});
 const split=await svc.change({projectId:variableDoc.id,revision:variableDoc.revision,action:'edit',recipe:variableDoc.recipe});
 await assert.rejects(svc.change({projectId:split.id,revision:split.revision,action:'batch',operations:[{kind:'slipClip',id:parts[1].id,deltaFrames:1}]}),/source frames/);
 const meta=await timed('probe',()=>probeVideoFile(filePath));console.log(meta);
 let p=await timed('import',()=>svc.create({type:'sceneEditor',timelineWorkspace:true,filePath}));
 const change=async(action,extra)=>{p=await svc.change({action,projectId:p.id,revision:p.revision,...extra});};
 const recipe=structuredClone(p.recipe),clips=recipe.timeline.tracks[0].clips;
 assert.equal(clips[0].frames,278);
 const id=randomUUID();clips[0].frames=120;clips.push({...clips[0],id,inFrame:120,frames:158});
 await timed('save',()=>change('edit',{recipe}));
 const original=structuredClone(p.recipe);
 for(const deltaFrames of [1,-1,0]){
  if(deltaFrames)await change('batch',{operations:[{kind:'rollEdit',id,deltaFrames}]});
  else {const r=structuredClone(original);r.timeline.tracks[0].clips[1].fx={ramp:{keys:[{frame:0,speed:1}]}};await change('edit',{recipe:r});}
  const [a,b]=p.recipe.timeline.tracks[0].clips;
  assert.equal(a.frames,b.inFrame);assert.equal(b.frames+b.inFrame,278);
  if(deltaFrames)await change('undo');
 }
 await assert.rejects(change('batch',{operations:[{kind:'slipClip',id,deltaFrames:1}]}),/source frames/);
 assert.equal((await svc.open(p.id)).revision,p.revision);
 const request={projectId:p.id,revision:p.revision,token:randomUUID(),size:720};
 const pending=svc.proxy(request);
 await svc.proxy({...request,cancel:true});
 await assert.rejects(pending,/canceled/);
 const gray=(src,filter)=>ff('-i',src,'-vf',filter+',scale=160:90,format=gray','-fps_mode','passthrough','-f','rawvideo','-');
 const end=gray(filePath,'trim=start_frame=276');
 for(const size of [360,360,720]){
  const out=await timed('proxy '+size,()=>svc.proxy({projectId:p.id,revision:p.revision,size}));
  const file=require('url').fileURLToPath(out.url);
  assert.equal((await probeVideoFile(file)).frameCount,278);
  const last=gray(file,'trim=start_frame=277');
  assert.equal(end.length,2*last.length);
  const diff=offset=>last.reduce((sum,v,i)=>sum+Math.abs(v-end[i+offset]),0);
  assert(diff(last.length)<diff(0),'last source frame must survive the cut and ramp');

 }
 const {renderSequence}=require('../electron/services/editorSequenceRender');
 const {asset}=p;
 const seq=structuredClone(original.timeline);
 seq.tracks[0].clips.splice(1);
 seq.tracks[0].clips[0].frames=3;
 for(const [width,height,fit] of [[1280,720,'contain'],[720,1280,'contain'],[720,1280,'cover'],[1280,720,'contain']]){
  const output=path.join(root,randomUUID()+'.mp4');
  seq.settings={width,height,fps:30,fit};
  await renderSequence(seq,asset,meta,output);
  const info=await probeVideoFile(output);
  assert.deepEqual([info.width,info.height],[width,height]);
  const pixels=gray(output,'trim=end_frame=1');
  const top=pixels.subarray(0,160*10).reduce((sum,x)=>sum+x,0)/1600;
  assert.equal(top<5,width<height&&fit==='contain');
 }
 const png=path.join(root,'canvas.png');
 ff('-f','lavfi','-i','color=navy:s=1920x1080','-frames:v','1',png);
 p=await svc.create({type:'photoEditor',filePath:png});
 const crop=(x,width)=>({x:x/1920,width:width/1920,y:0,height:1});
 const edit=patch=>change('edit',{recipe:{...p.recipe,...patch}});
 await assert.rejects(edit({crop:crop(150,1920)}));
 await edit({crop:crop(0,1500)});await edit({crop:crop(200,1500)});
 await edit({crop:crop(0,1920),sourceFilters:[{type:'exposure'}]});
 await edit({strokes:[{shape:'brush',id:randomUUID(),points:[[.3,.2],[.32,.22]],width:.01,color:'#ffffff'}]});
 await change('undo');await change('redo');
 assert.equal(p.recipe.strokes.length,1);
 const preview=await svc.compositeView({projectId:p.id,revision:p.revision});
 assert(preview.url.startsWith('data:image/'));
 const result=await require('../electron/services/mediaEditorService').renderMediaEdit('photoEditor',p.asset,p.recipe,root);
 const image=await probeVideoFile(result.destinationPath);
 assert.deepEqual([image.width,image.height],[1920,1080]);
}
async function timed(label,fn){console.time(label);const r=await fn();console.timeEnd(label);return r;}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-reg-'));try{await run(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
