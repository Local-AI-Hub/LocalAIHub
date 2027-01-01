const fs=require('fs-extra'),assert=require('assert/strict'),path=require('path'),{randomUUID:id}=require('crypto');
const root=process.env.MNROOT,file=n=>path.join(root,n);
const api=require('../electron/services/editorProjectService').createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
async function photo(){
 for(const ext of ['psd','psb']){
  const original=await api.create({type:'photoEditor',filePath:path.resolve('private-benchmarks/EditorParity076/dot-h-photo-live/strict-mask.'+ext)});
  const recipe=original.recipe,inner=id(),outer=id(),layer=recipe.strokes[1];
  assert(layer.effects.mask);layer.groupId=inner;layer.opacity=153/255;layer.effects.blend='multiply';
  recipe.groupEffects={[inner]:{name:'Inner',parentId:outer,opacity:.8},[outer]:{name:'Outer',blend:'screen',opacity:1}};
  const p=await api.change({projectId:original.id,revision:original.revision,action:'edit',recipe});
  const out=await api.change({projectId:p.id,revision:p.revision,action:ext==='psd'?'exportPsd':'exportPsb'});
  await fs.copy(out.filePath,file('layers.'+ext));
  const again=await api.create({type:'photoEditor',filePath:out.filePath});
  assert.equal(Object.keys(again.recipe.groupEffects).length,2);
  assert.equal(again.recipe.strokes.at(-1).effects.blend,'multiply');
  console.log(ext,'nested masks reopen passed');
 }
}
async function video(){
 const {ffmpegPath}=require('ffmpeg-ffprobe-static');
 const ff=(...args)=>require('child_process').execFileSync(ffmpegPath,['-v','error','-y',...args],{windowsHide:true});
 const v=file('source.mp4'),a=file('a.wav'),b=file('b.wav');
 ff('-f','lavfi','-i','color=red:s=320x180:r=24:d=1',v);
 for(const [f,n] of [[a,.125],[b,.25]])ff('-f','lavfi','-i','aevalsrc='+n+'|'+(-n)+':s=48000:d=1','-c:a','pcm_f32le',f);
 const clip=(filePath,frames=6)=>({id:id(),filePath,frames,inFrame:0});
 const track=(kind,...clips)=>({id:id(),kind,clips});
 const make=async(timeline)=>api.create({type:'sceneEditor',filePath:v,recipe:{timeline}});
 const tl=()=>({id:id(),settings:{fps:24,width:320,height:180},tracks:[track('visual',clip(v),{...clip(v),transition:{type:'fade',frames:2}}),track('narration',{...clip(a,12),at:0}),track('music',{...clip(b,12),at:0})],busPairs:['music','dialogue'],markers:[{id:id(),name:'Cut',frame:6}],startTimecode:86400});
 const child=await make(tl()),t=tl();
 t.tracks.push(track('picture',{...clip(null),nestedId:child.id,at:1}));
 const parent=await make(t);
 const output=(p,action)=>api.change({projectId:p.id,revision:p.revision,action});
 const otio=await output(parent,'exportPortableOtio');
 await fs.writeFile(file('otio.txt'),otio.filePath);
 const copy=await api.create({type:'sceneEditor',filePath:otio.filePath});
 const seq=copy.recipe.timeline;
 assert.equal(seq.startTimecode,86400);assert.equal(seq.markers[0].frame,6);
 assert.equal(seq.tracks[0].clips[1].transition.frames,2);
 assert(seq.tracks.some(x=>x.clips.some(c=>c.nestedId)));
 console.log('Nested portable OTIO reopened',otio.filePath);
 const poly=await output(child,'exportPolyWave');
 const samples=ff('-i',poly.filePath,'-f','f32le','pipe:1');
 assert.equal(samples.length,24000*16);
 for(let i=0;i<4;i++)assert.equal(samples.readFloatLE(i*4),[.25,-.25,.125,-.125][i]);
 console.log('Discrete PCM verified');
 for(const action of ['exportExrSequence','exportMxf']){
   const out=await output(child,action);
   const rgb=ff('-i',out.filePath,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
   console.log(action,out.filePath,rgb);assert(rgb[0]>195);
   await fs.writeFile(file(action+'.txt'),out.filePath);
 }
}
async function contextTest(){
 const folder=path.resolve('private-benchmarks/EditorParity076/dot-h-video-live');
 const filePath=path.join(folder,(await fs.readdir(folder)).find(n=>n.startsWith('A source')));
 const c={id:id(),filePath,inFrame:0,frames:96};
 const t={id:id(),settings:{fps:24,width:160,height:90},tracks:['visual','narration','music'].map((kind,i)=>({id:id(),kind,clips:i?[]:[c]}))};
 const source={filePath,kind:'video'},meta=await require('../electron/services/mediaCompositionService').probeVideoFile(filePath);
 const rgb=f=>require('child_process').execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error','-i',f,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{windowsHide:true});
 async function render(t,still=false){
   const out=file(id()+(still?'.png':'.mp4'));
   await require('../electron/services/editorSequenceRender').renderSequence(require('../electron/shared/editorTimeline.cjs').validate(t),source,meta,out,still?{time:12/24}:{});
   return rgb(out);
 }
 const before=await render(t),beforeStill=await render(t,true);
 t.adjustmentClips=[{id:id(),at:90,frames:6,grade:{gain:[-1,-1,-1]}}];
 const after=await render(t),still=await render(t,true);
 const p=await api.create({type:'sceneEditor',filePath,recipe:{timeline:t}});
 const range=rgb((await api.audition({projectId:p.id,revision:p.revision,startFrame:0,endFrame:36,size:640})).filePath);
 console.log('K1 original fixture',...[0,12,24,89,90].map(n=>[...after.subarray(n*3,n*3+3)]),'preview',still,'range max',Math.max(...range.map((v,i)=>Math.abs(v-after[i]))));
 assert.deepEqual(before.subarray(0,270),after.subarray(0,270));assert.deepEqual(still,beforeStill);assert(range.every((v,i)=>Math.abs(v-after[i])<=2));
}
async function ingest(){
 const read=async n=>(await fs.readFile(file(n+'.txt'),'utf8')).trim();
 const dissolve=await api.create({type:'sceneEditor',filePath:path.resolve('private-benchmarks/EditorParity076/dot-h-video-live/dissolve.otio')});
 const [first,second]=dissolve.recipe.timeline.tracks[0].clips;
 assert.equal(first.frames,44);assert.equal(second.inFrame,20);assert.equal(second.transition.frames,10);
 const returned=await api.change({projectId:dissolve.id,revision:dissolve.revision,action:'exportOtio'});
 const clips=(await fs.readJson(returned.filePath)).tracks.children[0].children;
 assert.equal(clips[1].in_offset.value,4);assert.equal(clips[1].out_offset.value,6);
 assert.equal(clips[2].source_range.start_time.value,24);
 console.log('Independent asymmetric dissolve re-export passed');
 const otioRoot=path.dirname(await read('otio'));
 const x=await api.create({type:'sceneEditor',filePath:path.join(otioRoot,'official.otio')});
 const moved=file('moved.otio');await fs.copyFile(path.join(otioRoot,'official.otio'),moved);
 const relinked=await api.create({type:'sceneEditor',filePath:moved,mediaRoot:path.join(otioRoot,'media')});
 assert(relinked.importWarnings.some(x=>x.includes('remapped')));
 assert(x.recipe.timeline.tracks[0].clips[1].transition);
 let p=await api.create({type:'sceneEditor',filePath:await read('exportMxf'),recipe:x.recipe});
 const change=async(action,extra={})=>p=await api.change({action,projectId:p.id,revision:p.revision,...extra});
 await change('importSequence',{filePath:await read('exportExrSequence'),frameCount:12});
 await change('indexCamera');await change('smartBins',{queries:['dnxhd','ffv1']});
 assert(p.binMatches.dnxhd.length&&p.binMatches.ffv1.length);
 const clip=p.media.find(a=>a.id===p.binMatches.ffv1[0]);
 const rgb=require('child_process').execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error','-i',clip.filePath,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{windowsHide:true});
 assert.equal(rgb.length,36);assert(rgb[0]>220);
 console.log('Official OTIO reimport, MXF index, EXR conform and saved bins passed');
 const pic=await api.create({type:'photoEditor',filePath:file('layers.psd')});
 pic.recipe.variants=[{name:'Visible'},{name:'Crop',crop:{x:0,y:0,width:.5,height:1},layers:[{id:pic.recipe.strokes.at(-1).id,hidden:true}]}];
 const edit=await api.change({projectId:pic.id,revision:pic.revision,action:'edit',recipe:pic.recipe});
 const portable=await api.change({projectId:pic.id,revision:edit.revision,action:'exportPsd'});
 const restored=await api.create({type:'photoEditor',filePath:portable.filePath});
 assert.equal(restored.recipe.variants[1].layers[0].id,restored.recipe.strokes.at(-1).id);
 const result=await api.change({projectId:pic.id,revision:edit.revision,action:'exportVariants'});
 for(const [i,v] of result.files.entries()){
   const meta=await require('../electron/services/mediaCompositionService').probeVideoFile(path.join(result.folder,v.file));
   assert.equal(meta.width,i?512:1024);
 }
 console.log('Batch variants',result.folder);
}
(process.argv.includes('--readback')?contextTest().then(ingest):photo().then(video)).catch(e=>{console.error(e.stack,e.stderr?.slice(-600));process.exitCode=1});
