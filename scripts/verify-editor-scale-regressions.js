const assert = require('node:assert/strict');
const fs = require('fs-extra');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {ffmpegPath} = require('ffmpeg-ffprobe-static');
const {createEditorProjectService} = require('../electron/services/editorProjectService');
const {windowFor} = require('../electron/services/editorRange');
const {renderMediaEdit} = require('../electron/services/mediaEditorService');

const ff = (...args) => execFileSync(ffmpegPath, ['-v','error',...args], {windowsHide:true});
async function verify(root) {
  const svc = createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
  const source = path.join(root,'blue.png'), tone = path.join(root,'loop.wav');
  ff('-f','lavfi','-i','color=blue:s=160x90','-frames:v','1',source);
  ff('-f','lavfi','-i','sine=frequency=880:duration=0.37:sample_rate=48000',tone);
  const track = (kind,clips) => ({id:randomUUID(),kind,clips});
  const clip = (filePath,frames) => ({id:randomUUID(),filePath,inFrame:0,frames});
  let p = await svc.create({type:'sceneEditor',filePath:source,recipe:{timeline:{
    id:randomUUID(),settings:{width:160,height:90,fps:30},
    tracks:[track('visual',[clip(source,1800)]),track('narration',[]),
      track('music',[{...clip(tone,1800),at:0,loop:true}])],
    captions:{id:randomUUID(),style:{size:12,color:'#00ff00'},cues:[
      {id:randomUUID(),start:26.1,end:26.2,text:'CHECK'},
      {id:randomUUID(),start:57.5,end:58.2,text:'CHECK'}
    ]}
  }}});
  const assertIds = doc => {
    assert.equal(doc.sequence.tracks[0].clips[0].assetId,doc.asset.id);
    assert.equal(doc.media.find(a=>a.filePath===source).id,doc.asset.id);
  };
  assertIds(p);
  // Simulate an older saved document containing the incorrect explicit source ID.
  const projectFile=path.join(root,'editors',p.id+'.json'), disk=await fs.readJson(projectFile);
  for(const doc of [disk.working,disk.saved])doc.sequence.tracks[0].clips[0].assetId='11111111-1111-4111-8111-111111111111';
  await fs.writeJson(projectFile,disk);
  p=await svc.open(p.id);assertIds(p);assert.equal(p.dirty,false);
  for(const action of ['batch','undo','redo','save']){
    p=await svc.change({action,projectId:p.id,revision:p.revision,operations:[
      {kind:'patchTrack',id:p.sequence.tracks[1].id,patch:{mute:true}}
    ]});
    assertIds(p);
  }
  assertIds(await svc.open(p.id));
  const full=(await renderMediaEdit('sceneEditor',p.asset,p.recipe,root)).destinationPath;
  const green = (file,seek,count) => {
    const raw=ff('-ss',String(seek),'-i',file,'-vf','scale=80:45','-frames:v',String(count),'-pix_fmt','rgb24','-f','rawvideo','pipe:1');
    const stride=80*45*3, result=[];
    assert.equal(raw.length,count*stride);
    for(let i=0;i<count;i++){
      const pixels=raw.subarray(i*stride,(i+1)*stride);
      result.push(pixels.some((g,j)=>j%3===1&&g>90&&g>pixels[j-1]+35&&g>pixels[j+1]+35));
    }
    return result;
  };
  for(const [start,on,off] of [[780,3,6],[1710,15,36]]){
    const end=start+45;
    const slice=windowFor(p.sequence,start,end);
    assert.equal(slice.range.startFrame,60);
    assert(slice.sequence.tracks[2].clips[0].at<0);
    const short=await svc.audition({projectId:p.id,revision:p.revision,startFrame:start,endFrame:end,size:360});
    const expected=Array.from({length:45},(_,i)=>on<=i&&i<off);
    assert.deepEqual(green(full,start/30,45),expected);
    assert.deepEqual(green(short.filePath,0,45),expected);
    const pcm=(file,seek)=>ff('-ss',String(seek),'-i',file,'-t','1','-vn','-ac','1','-ar','48000','-f','s16le','pipe:1');
    const a=pcm(full,start/30),b=pcm(short.filePath,0);
    let dot=0,aa=0,bb=0;
    for(let i=4096;i<a.length;i+=2){
      const x=a.readInt16LE(i),y=b.readInt16LE(i); dot+=x*y;aa+=x*x;bb+=y*y;
    }
    assert(dot/Math.sqrt(aa*bb)>.97,'Loop phase changed in the audition');
  }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-scale-regression-'));
  try{await verify(root);console.log('Verified explicit and legacy source IDs, caption boundary frames and looped audition audio.');}
  finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
