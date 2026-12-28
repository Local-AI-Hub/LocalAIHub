const fs=require('fs-extra'),os=require('os'),path=require('path'),assert=require('node:assert/strict');
const {randomUUID:id}=require('crypto');
const {execFileSync}=require('child_process');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
async function test(root){
  const paths={configRoot:path.join(root,'config'),projectsRoot:root,tempRoot:root};
  const svc=createEditorProjectService(()=>paths);
  const {dispatch}=require('../electron/agent/operations.cjs').createOperations({editorProjects:svc});
  const file=path.join(root,'silent cuts.mp4'),other=path.join(root,'other.mp4');
  const ff=(...args)=>execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error',...args],{windowsHide:true});
  ff('-f','lavfi','-i','color=black:s=160x90:r=25:d=3,drawbox=color=white:t=fill:enable=between(n\\,17\\,49)',file);
  ff('-f','lavfi','-i','color=red:s=160x90:r=25:d=3',other);
  let p=await svc.create({type:'sceneEditor',recipe:{timeline:{id:id(),settings:{width:160,height:90,fps:25},autoLength:true,
    tracks:['visual','narration','music'].map(kind=>({kind,id:id(),clips:[]}))}}});
  const call=async(fields)=>{
    const args={detail:'full',projectId:p.id,revision:p.revision,...fields};
    validateArguments('hub_editor_update',args);
    const out=await dispatch('hub_editor_update',args);if(out.recipe)p=out;return out;
  };
  await call({action:'importMedia',files:[file]});
  const assetId=p.media.find(a=>a.filePath===file).id;
  const log=(mode,extra={})=>call({action:'footage',assetId,footage:{mode,...extra}});
  const silent=await log('index',{whisper:true});
  assert.equal(silent.audio,false);
  assert.deepEqual(silent.shots.map(s=>[s.inFrame,s.endFrame]),[[0,17],[17,50],[50,75]]);
  for(const s of silent.shots){
    const jpg=path.join(root,s.index+'.jpg');
    assert(!s.thumbnail);
    const {preview}=await call({action:'footage',assetId,footage:{mode:'sheet'},thumbnailIndex:s.index});
    await fs.writeFile(jpg,Buffer.from(preview.data,'base64'));
    const px=ff('-i',jpg,'-vf','scale=1:1','-pix_fmt','gray','-f','rawvideo','-')[0];
    assert.equal(px>128,s.index===1);
  }
  const transcript={segments:[{text:'Find this',start:.8,end:1.6,words:[{word:'Find',start:.8,end:1},{word:'this',start:1,end:1.6}]}]};
  const sheet=await log('index',{transcript});
  const pending=log('index').then(()=>false,e=>/canceled/.test(e.message));
  let canceled=false;
  for(let i=0;i<10&&!canceled;i++)canceled=(await log('cancel')).canceled;
  assert.ok(canceled&&await pending);
  assert.equal((await log('cancel')).canceled,false);
  assert.equal((await log('sheet')).token,sheet.token);
  const hit=(await log('search',{query:'this'})).hits[0];
  assert.deepEqual([hit.index,hit.inFrame,hit.endFrame],[1,25,40]);
  const insert={token:sheet.token,inFrame:hit.inFrame,endFrame:hit.endFrame};
  const preview=await log('preview',{token:sheet.token,inFrame:hit.shot.inFrame,endFrame:hit.shot.endFrame});
  const frames=ff('-i',preview.filePath,'-vf','scale=1:1','-pix_fmt','gray','-f','rawvideo','-');
  assert.equal(frames.length,33);assert.ok(frames.every(x=>x>128));
  await log('insert',insert);
  p=await createEditorProjectService(()=>paths).open(p.id);
  const c=p.recipe.timeline.tracks[0].clips[0];
  assert.deepEqual([c.assetId,c.inFrame,c.frames],[assetId,25,15]);
  assert.equal((await log('sheet')).token,sheet.token);
  await call({action:'relinkAsset',assetId,filePath:other});
  await assert.rejects(log('insert',insert),/changed/);
  assert.equal((await log('search',{query:'this'})).total,0);
  assert.equal((await log('index')).total,1);
  await assert.rejects(log('insert',insert),/changed/);
  await fs.utimes(other,new Date(),new Date(Date.now()+10000));
  await assert.rejects(log('sheet'),/changed/);
  console.log('Verified cancellation, rendered preview, changed source, silent footage, contact sheet pixels, source cuts, timed search, range insert, reopen and relink invalidation.');
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'footage-'));
try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e.stack?.slice(0,750));process.exitCode=1;});
