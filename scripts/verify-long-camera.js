const fs=require('fs-extra'),os=require('os'),path=require('path'),assert=require('node:assert/strict');
const {randomUUID:id}=require('crypto'),{execFileSync}=require('child_process');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const clock=require('../electron/shared/editorClock.cjs');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const run=(exe,...args)=>execFileSync(exe,['-v','error',...args],{windowsHide:true,maxBuffer:8e6});
const ff=(...args)=>run(ffmpegPath,...args);
const probe=file=>JSON.parse(run(ffprobePath,'-show_streams','-of','json',file)).streams;
const clip=(frames,fields={})=>({id:id(),frames,inFrame:0,filePath:null,...fields});
const track=(kind,clips=[])=>({kind,id:id(),clips});
async function verify(root){
  const svc=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
  const file=n=>path.join(root,n),source=file('test.png'),tone=file('end.wav');
  ff('-f','lavfi','-i','color=red:s=64x36','-frames:v','1',source);
  ff('-f','lavfi','-i','sine=frequency=880:duration=1:sample_rate=48000',tone);
  const tl=require('../electron/shared/editorTimeline.cjs');
  const ceiling={id:id(),settings:{width:1280,height:720,fps:60},tracks:[
    track('visual',[clip(432000)]),track('narration'),track('music'),...Array.from({length:61},()=>track('effects'))]};
  assert.equal(tl.duration(tl.validate(ceiling)),432000);
  assert.throws(()=>tl.validate({...ceiling,tracks:[...ceiling.tracks,track('music')]}),/64 tracks/);
  assert.throws(()=>tl.validate({...ceiling,settings:{...ceiling.settings,dropFrame:true}}),/Drop-frame/);
  ceiling.tracks[0].clips[0].frames++;assert.throws(()=>tl.validate(ceiling),/two hours/);
  ceiling.tracks[0].clips=Array.from({length:1024},()=>clip(1));
  assert.equal(tl.duration(tl.validate(ceiling)),1024);
  ceiling.tracks[0].clips.push(clip(1));assert.throws(()=>tl.validate(ceiling),/1,024/);
  for(const fps of clock.rates){
    const dropFrame=clock.canDrop(fps);
    for(const df of new Set([false,dropFrame])){
      for(let f=0;f<clock.limit(fps);f+=37)assert.equal(clock.decode(clock.format(f,fps,df),fps,df),f);
    }
    if(Number.isInteger(fps))continue;
    if(dropFrame){
      const factor=fps>50?2:1;
      assert.equal(clock.format(1800*factor,fps,true),'00:01:00;0'+factor*2);
      assert.equal(clock.format(17982*factor,fps,true),'00:10:00;00');
      assert.throws(()=>clock.decode('00:01:00;01',fps,true));
      assert.equal(clock.format(107892*factor,fps,true),'01:00:00;00');
    }
    const camera=file('camera-'+Math.round(fps)+'.mkv');
    ff('-f','lavfi','-i','nullsrc=s=64x36:r='+clock.text(fps)+',format=yuv444p,geq=lum=32+N*4:cb=128:cr=128','-frames:v','40','-c:v','ffv1',camera);
    const native=await svc.create({type:'sceneEditor',filePath:camera,timelineWorkspace:true});
    assert.equal(native.recipe.timeline.settings.fps,fps);
    assert.equal(tl.duration(native.recipe.timeline),40);
    const cuts=tl.validate({id:id(),settings:{width:64,height:36,fps},tracks:[track('visual',[clip(8,{inFrame:5}),clip(8,{inFrame:20})]),track('narration'),track('music')]});
    const trimmed=file('native-'+Math.round(fps)+'.mov');
    await renderSequence(cuts,{filePath:camera},await probeVideoFile(camera),trimmed,{master:'422'});
    const raw=ff('-i',trimmed,'-pix_fmt','yuv422p','-f','rawvideo','pipe:1');
    for(let i=0;i<16;i++)assert(Math.abs(raw[i*64*36*2]-(32+4*(i<8?5+i:12+i)))<=1,'camera source in '+i);
    const total=Math.round(fps*723),tail=12;
    const timeline={id:id(),settings:{width:64,height:36,fps:clock.text(fps),dropFrame},tracks:[
      track('visual',[clip(total-tail,{gap:true}),clip(tail)]),
      track('narration',[clip(tail,{at:total-tail,filePath:tone})]),track('music')],
      captions:{id:id(),cues:[{id:id(),text:'End',start:(total-6)/fps,end:total/fps}]}};
    let p=await svc.create({type:'sceneEditor',filePath:source,recipe:{timeline}});
    const args=()=>({projectId:p.id,revision:p.revision});
    const change=(action,options)=>svc.change({...args(),action,...options});
    p=await change('batch',{operations:[{kind:'patchClip',id:timeline.tracks[0].clips[1].id,patch:{gain:.8}}]});
    p=await change('save',{name:'Long camera test'});
    p=await svc.open(p.id);
    assert.equal(p.recipe.timeline.settings.fps,fps);
    const input={...args(),timecode:clock.format(total-2,fps,dropFrame)};
    validateArguments('hub_editor_preview',input);
    const preview=await svc.preview(input);
    assert.equal(preview.frame,total-2);
    const out=file('long-'+Math.round(fps)+'.mp4');
    await renderSequence(p.recipe.timeline,p.asset,await probeVideoFile(source),out);
    const [v,a]=probe(out);
    console.log(v.avg_frame_rate,v.nb_frames,v.duration,a.duration);
    assert.equal(v.avg_frame_rate,clock.text(fps));assert.equal(Number(v.nb_frames),total);
    assert(Math.abs(a.duration-total/fps)<.002);
    const end=ff('-sseof','-1','-i',out,'-map','0:a','-ac','1','-ar','48000','-f','s16le','pipe:1');
    const first=Array.from({length:end.length/2},(_,i)=>Math.abs(end.readInt16LE(i*2))).findIndex(x=>x>200);
    assert(first>=0&&Math.abs(first/48000-(1-tail/fps))<.01,'late audio '+first);
    const delivery={startFrame:total-17,endFrame:total-1,captionSidecar:'srt'};
    p=await change('edit',{recipe:{timeline,delivery}});
    const result=await change('exportProRes');
    const [rv,ra]=probe(result.filePath);
    assert.equal(rv.avg_frame_rate,clock.text(fps));assert.equal(+rv.nb_frames,16);
    assert.equal(+ra.duration_ts,clock.sample(total-1,fps)-clock.sample(total-17,fps));
    assert((await fs.readFile(result.sidecarPath,'utf8')).includes('00:00:00,'+Math.round(11000/fps)));
  }
  const fps=30000/1001;
  const timeline={id:id(),settings:{width:64,height:36,fps},tracks:[
    track('visual',Array.from({length:300},(_,i)=>clip(2,{gap:i%2===0}))),
    track('narration'),track('music'),...Array.from({length:36},()=>track('effects',[clip(3,{filePath:tone,at:10})]))]};
  const p=await svc.create({type:'sceneEditor',filePath:source,recipe:{timeline}});
  const modified=await svc.change({projectId:p.id,revision:p.revision,action:'batch',operations:[
    {kind:'patchClip',id:p.recipe.timeline.tracks[0].clips[299].id,patch:{gain:.8}}]});
  const out=await svc.change({projectId:p.id,revision:modified.revision,action:'exportProRes'});
  const [v,a]=probe(out.filePath);
  assert.equal(+v.nb_frames,600);assert.equal(+a.duration_ts,clock.sample(600,fps));
  const rgb=ff('-i',out.filePath,'-vf','scale=2:2','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
  for(let i=0;i<600;i++)assert.equal(rgb[i*12]>150,Math.floor(i/2)%2===1,'cut at '+i);
  console.log('300 picture clips and 39 tracks passed');
}
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'long-camera-'));
 try{await verify(root);}finally{await fs.remove(root);}
})().catch(e=>{console.error(e,e.stderr?.toString().slice(-700));process.exitCode=1;});
