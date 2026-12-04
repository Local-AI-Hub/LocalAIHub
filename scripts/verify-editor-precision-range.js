const assert=require('node:assert/strict'),fs=require('fs-extra'),path=require('path'),os=require('os');
const {randomUUID:id}=require('crypto'),{execFileSync}=require('child_process');
const ff=args=>execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error',...args],{windowsHide:true});
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
async function run(root){
  const svc=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root})),folder=path.join(root,'bin');
  await fs.ensureDir(folder);
  for(const color of ['red','blue','lime'])ff(['-f','lavfi','-i','color='+color+':s=96x64','-frames:v','1',path.join(folder,color+'.png')]);
  for(const hz of [330,880])ff(['-f','lavfi','-i','sine=frequency='+hz+':duration=5',path.join(folder,hz+'.wav')]);
  let p=await svc.create({type:'sceneEditor'});
  async function change(action,args={}){p=await svc.change({projectId:p.id,revision:p.revision,action,...args});}
  const batch=(...operations)=>change('batch',{operations});
  await change('importMedia',{folderPath:folder});
  const asset=name=>p.media.find(a=>a.filePath.endsWith(name)).id;
  const clip=(i,track,name,frames,at=0)=>({kind:'placeAsset',newId:i,assetId:asset(name),trackId:track,frames,frame:at,inFrame:10});
  const [v,n,m]=p.sequence.tracks.map(tr=>tr.id),v1=id(),v2=id(),n1=id(),n2=id(),m2=id(),ov1=id(),ov2=id();
  await batch({kind:'addTrack',trackKind:'music',newId:m2},{kind:'addTrack',trackKind:'overlay',newId:ov1},{kind:'addTrack',trackKind:'overlay',newId:ov2},
    clip(v1,v,'red.png',30),clip(v2,v,'blue.png',30),clip(n1,n,'880.wav',30),clip(n2,n,'880.wav',30,30),
    {kind:'linkClip',id:n1,anchorId:v1},{kind:'linkClip',id:n2,anchorId:v2});
  const get=i=>p.sequence.tracks.flatMap(t=>t.clips).find(c=>c.id===i);
  await batch({kind:'rollEdit',id:v2,deltaFrames:3},{kind:'slipClip',id:v2,deltaFrames:2});
  assert.deepEqual([get(v1).frames,get(v2).frames,get(v2).inFrame,get(n1).frames,get(n2).at,get(n2).inFrame],[33,27,15,33,33,15]);
  await assert.rejects(batch({kind:'slipClip',id:v2,deltaFrames:400}),/source frames/);
  await change('undo');assert.equal(get(v1).frames,30);
  await batch({kind:'insertGap',frame:0,frames:3});assert.equal(get(n1).at,3);assert(p.sequence.tracks[0].clips[0].gap);
  const saved=p.recipe;
  await batch({kind:'overwriteClip',frame:6,frames:5,assetId:asset('lime.png')});
  assert.equal(p.sequence.tracks[0].clips.reduce((s,c)=>s+c.frames,0),63);
  assert.equal(p.sequence.tracks[1].clips.reduce((s,c)=>s+c.frames,0),55);
  await change('undo');assert.deepEqual(p.recipe,saved);
  await batch({kind:'insertClip',frame:3,frames:4,assetId:asset('lime.png')});assert.equal(get(n1).at,7);
  await change('undo');
  const locked=structuredClone(p.recipe);locked.timeline.tracks[1].locked=true;
  await change('edit',{recipe:locked});await assert.rejects(batch({kind:'insertGap',frame:0,frames:3}),/Unlock|unlock/);await change('undo');
  await batch(clip(id(),m,'330.wav',24,3),clip(id(),m2,'330.wav',24,3),
    clip(id(),ov1,'red.png',8,12),clip(id(),ov2,'lime.png',8,12),{kind:'patchTrack',id:m,patch:{duck:true}});
  const config=structuredClone(p.recipe);config.timeline.settings={width:96,height:64,fps:30};await change('edit',{recipe:config});
  const request=()=>svc.audition({projectId:p.id,revision:p.revision,startFrame:0,endFrame:30,size:360});
  const r=await request();assert(!r.cached);assert((await request()).cached);
  assert(r.waveform.length===256&&r.waveform.some(v=>v>.02)&&r.integratedLufs<0&&r.truePeakDbtp<0&&r.clippedSamples===0);
  assert(Buffer.from(r.audio.data,'base64').length>1000);
  const meta=await probeVideoFile(r.filePath);assert(meta.audioPresent);assert.equal(meta.frameCount,30);
  const pixels=ff(['-i',r.filePath,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  assert(Math.max(...pixels.subarray(0,3))<8,'black gap');
  assert(pixels[5*3]>220&&pixels[15*3+1]>220,'base picture then top overlay');
  const full=path.join(root,'full.mp4');
  await renderSequence(p.sequence,p.asset,await probeVideoFile(p.asset.filePath),full,{proxy:true,proxySize:360});
  const late=await svc.audition({projectId:p.id,revision:p.revision,startFrame:29,endFrame:48,size:360});
  const sample=file=>ff(['-i',file,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  const short=sample(late.filePath),all=sample(full);
  for(let i=0;i<short.length;i++)assert(Math.abs(short[i]-all[29*3+i])<=5,'Range visual mismatch');
  await batch({kind:'renameTrack',trackId:ov2,name:'Graphic B'},{kind:'reorderTrack',trackId:ov2,index:3});
  const reordered=await request();assert(sample(reordered.filePath)[15*3]>220);
  await assert.rejects(svc.audition({projectId:p.id,revision:p.revision,startFrame:3,endFrame:3}),/range/);
  const tailTone=id();
  await batch({kind:'insertGap',frame:63,frames:120},clip(tailTone,m2,'330.wav',60,105),
    {kind:'patchClip',id:tailTone,patch:{gain:4}},{kind:'patchTrack',id:m2,patch:{volume:4}});
  const tailRequest=()=>svc.audition({projectId:p.id,revision:p.revision,startFrame:120,endFrame:144,size:360});
  const hot=await tailRequest();
  assert(hot.preLimiterOverloadSamples>hot.clippedSamples&&hot.preLimiterPeakDbfs>0&&hot.samplePeakDbfs<=0.01);
  assert.equal((await probeVideoFile(hot.filePath)).frameCount,24);
  const wav=ff(['-i',hot.filePath,'-vn','-ac','1','-ar','8000','-f','f32le','pipe:1']);
  let crossings=0;
  for(let i=1;i<1601;i++)if(wav.readFloatLE(i*4)>=0&&wav.readFloatLE((i-1)*4)<0)crossings++;
  assert(Math.abs(5*crossings-330)<15,'Mixed range should contain the 330 Hz track.');
  await batch({kind:'insertGap',frame:183,frames:3});
  assert((await tailRequest()).cached,'Unrelated downstream edit should reuse the range.');
  console.log('Verified linked roll/slip, track lock, gap/insert/overwrite, undo, repeated overlays and audio tracks, cache, mix measurements, audio delivery and range frames against full export.');
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-range-'));try{await run(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});


