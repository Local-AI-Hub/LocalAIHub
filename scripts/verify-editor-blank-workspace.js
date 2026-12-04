const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const fs=require('fs-extra');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {duration}=require('../electron/shared/editorTimeline.cjs');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const {renderSequence}=require('../electron/services/editorSequenceRender');

async function verify(root){
  const paths=()=>({projectsRoot:root,tempRoot:root});
  const service=createEditorProjectService(paths);
  async function change(p,action,fields={}){
    return service.change({projectId:p.id,revision:p.revision,action,...fields});
  }
  const blank=type=>service.create({type,transient:true});
  const photo=await blank('photoEditor'),video=await blank('sceneEditor');
  assert.deepEqual(await service.list(),[]);
  assert.equal(duration(video.recipe.timeline),0);
  const initial=await probeVideoFile(photo.asset.filePath);
  assert.deepEqual([initial.width,initial.height],[1280,720]);
  const picture=path.join(root,'small.png');
  const ff=args=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true});
  ff(['-f','lavfi','-i','color=red:s=40x60','-frames:v','1',picture]);
  let edited=await change(photo,'relink',{filePath:picture});
  assert(edited.dirty&&edited.draft&&!edited.blankCanvas);
  assert.equal((await createEditorProjectService(paths).open(edited.id)).asset.filePath,picture);
  edited=await change(edited,'save',{name:'Photo with source'});
  assert(!edited.dirty&&!edited.draft);
  const saved=await change(edited,'edit',{recipe:{...edited.recipe,sourceOpacity:.5}});
  assert.deepEqual((await change(saved,'restore')).recipe,edited.recipe);
  const scratch=await blank('photoEditor');
  const draft=await change(scratch,'edit',{recipe:{...scratch.recipe,sourceOpacity:.25}});
  await change(draft,'discardDraft');
  await assert.rejects(service.open(draft.id));
  const audio=path.join(root,'narration.wav');
  ff(['-f','lavfi','-i','sine=frequency=700:duration=0.7',audio]);
  const t=video.recipe.timeline;
  t.tracks[1].clips.push({id:randomUUID(),filePath:audio,at:0,inFrame:0,frames:21});
  const sequence=await change(video,'edit',{recipe:video.recipe});
  assert.equal(duration(sequence.recipe.timeline),21);
  const out=path.join(root,'audio-first.mp4');
  await renderSequence(sequence.recipe.timeline,video.asset,initial,out);
  const media=await probeVideoFile(out);
  assert.equal(media.frameCount,21);assert(media.audioPresent);
  const pcm=ff(['-i',out,'-vn','-ac','1','-ar','8000','-f','s16le','pipe:1']);
  assert(pcm.some(x=>x>50));
  const reopened=await createEditorProjectService(paths).open(sequence.id);
  assert(reopened.draft);assert.equal(duration(reopened.recipe.timeline),21);
  const untouched=await blank('sceneEditor');
  await service.change({action:'releaseBlank',projectId:untouched.id});
  await assert.rejects(service.open(untouched.id));
  assert.equal((await service.list()).length,2);
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'editor-blank-'));try{await verify(root);console.log('Verified blank projects, source import, save, recovery, restore, discard and a 21-frame audio-first render.');}finally{await fs.remove(root);}})().catch(error=>{console.error(error);process.exitCode=1;});
