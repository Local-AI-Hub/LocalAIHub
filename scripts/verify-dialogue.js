const fs=require('fs-extra'),os=require('os'),path=require('path'),assert=require('node:assert/strict');
const {randomUUID:id}=require('crypto');
const {execFileSync}=require('child_process');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {task}=require('../electron/services/editorDialogue');
const {probe}=require('../electron/services/audioRepair');
async function test(root){
  const paths={configRoot:path.join(root,'config'),projectsRoot:root,tempRoot:root};
  const svc=createEditorProjectService(()=>paths);
  const source=path.join(root,'voice.wav'),take=path.join(root,'take.wav');
  for(const [file,d,hz] of [[source,7,440],[take,2,880]])
    execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error','-f','lavfi','-i','sine=f='+hz+':r=48000:d='+d,file],{windowsHide:true});
  const clip={id:id(),filePath:source,at:25,inFrame:25,frames:125};
  const cues=[2,3.5,5,7].map((start,i)=>({id:id(),start,end:start+1,text:i?'Hello':'Hello hello',
    words:[{word:'Hello',start,end:start+.5},...i?[]:[{word:'hello',start:start+.5,end:start+1}]]}));
  let p=await svc.create({type:'sceneEditor',recipe:{timeline:{id:id(),settings:{width:64,height:36,fps:25},autoLength:true,
    captions:{id:id(),cues},tracks:['visual','narration','music'].map(kind=>({kind,id:id(),clips:kind==='narration'?[clip,{...clip,id:id(),at:175,frames:30}]:[]}))}}});
  const call=async(dialogue,filePath,action='dialogue')=>{
    const args={action,projectId:p.id,revision:p.revision,clipId:clip.id,...dialogue&&{dialogue},...filePath&&{filePath}};
    validateArguments('hub_editor_update',args);
    const out=await svc.change(args);
    if(out.recipe)p=out;
    return out;
  };
  const t=()=>p.recipe.timeline,voice=()=>t().tracks[1].clips[0];
  assert.deepEqual((await call({mode:'search',query:'hello'})).matches.map(m=>m.start),[2,2.5,3.5,5]);
  const fit={operation:'replace',timing:'fit',cueId:cues[0].id,crossfadeMs:20,text:'Same slot'};
  const plan=await call({...fit,mode:'review'},take);
  assert.equal(plan.moveFrames,0);assert.equal(plan.cueCount,1);assert.equal(plan.narrationChanges.length,0);
  assert.equal(plan.pictureUnchanged,true);
  await call({...fit,mode:'apply'},take);
  assert.equal((await probe(voice().filePath)).samples,336000);
  const samples=file=>execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error','-i',file,'-f','f32le','pipe:1'],{windowsHide:true,maxBuffer:2e6});
  const old=samples(source),fitted=samples(voice().filePath);
  assert.deepEqual(fitted.subarray(4*48000*4),old.subarray(4*48000*4));
  let cycles=0;
  for(let i=48000*2.25;i<48000*2.75;i++)if(fitted.readFloatLE(i*4)<=0&&fitted.readFloatLE(i*4+4)>0)cycles++;
  assert(Math.abs(cycles-440)<4,'Fit changed the voice pitch');
  assert.equal(t().dialogueEdits[0].timing,'fit');
  assert.equal(t().captions.cues[1].start,3.5);
  assert.equal(t().tracks[1].clips[1].at,175);
  await call(null,null,'undo');
  const cut={operation:'remove',cueId:cues[0].id,crossfadeMs:40};
  assert.equal((await call({...cut,mode:'review'})).moveFrames,-26);
  assert.equal((await svc.open(p.id)).recipe.timeline.tracks[1].clips[0].filePath,source);
  await call({...cut,mode:'apply'});
  const cutFile=voice().filePath;
  assert.equal((await probe(cutFile)).samples,286080);
  assert.equal(t().captions.cues[0].words[0].start,2.46);
  const replace={operation:'replace',cueId:cues[1].id,crossfadeMs:40,text:'Longer take'};
  assert.equal((await call({...replace,mode:'review'},take)).moveFrames,23);
  await call({...replace,mode:'apply'},take);
  p=await createEditorProjectService(()=>paths).open(p.id);
  assert.equal((await probe(voice().filePath)).samples,330240);
  assert.equal(t().dialogueEdits.length,2);
  assert.equal(t().tracks[1].clips[1].at,172);
  assert.equal(t().captions.cues[0].text,'Longer take');
  assert.equal(t().captions.cues[1].words[0].start,4.88);
  assert.equal(t().captions.cues[2].start,6.88);
  const mix=await svc.audition({projectId:p.id,revision:p.revision,startFrame:60,endFrame:90});
  assert.ok(mix.audio.data.length>100);
  await call(null,null,'undo');assert.equal(voice().filePath,cutFile);
  await call(null,null,'undo');assert.equal(voice().filePath,source);
  await call({...cut,mode:'apply',from:1,to:2});
  assert.equal(t().captions.cues[0].end,2.48);
  assert.equal(t().captions.cues[0].words[0].end,2.48);
  await call(null,null,'undo');
  await call({...cut,mode:'apply',from:1,to:2,crossfadeMs:0});
  assert.equal(t().captions.cues[0].text,'Hello');
  const recipe=structuredClone(p.recipe);
  const simulate=dialogue=>task(recipe,{dialogue,filePath:source,clipId:clip.id},paths,async tool=>({id:tool}),{
    transcribe:async({id},opts)=>{assert.equal(id,'whisper');assert.ok(await fs.pathExists(opts.audioPath));return {segments:[{text:'New',start:0,end:1}]};},
    generate:async({id},opts)=>{assert.equal(id,'chatterbox-tts');assert.equal(opts.prompt,'New');return {destinationPath:take};}});
  await simulate({mode:'transcribe'});
  assert.equal(recipe.timeline.captions.cues[0].start,1);
  const trimmed=structuredClone(recipe);
  await task(trimmed,{clipId:clip.id,filePath:take,dialogue:{...replace,mode:'apply',cueId:trimmed.timeline.captions.cues[0].id}},paths);
  assert.equal(trimmed.timeline.captions.cues[0].start,1);
  assert.equal(trimmed.timeline.captions.cues[0].end,2.98);
  assert.equal((await probe(trimmed.timeline.tracks[1].clips[0].filePath)).samples,358080);
  const gen={mode:'generate',cueId:recipe.timeline.captions.cues[0].id};
  await assert.rejects(simulate(gen),/permission/);
  assert.equal((await simulate({...gen,consent:true})).filePath,take);
  console.log('Verified dialogue search, review, cuts, replacement, ripple, persistence, undo, manual word selection and simulated speech tools.');
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dialogue-'));
try{await test(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e.stack?.slice(0,650));process.exitCode=1;});
