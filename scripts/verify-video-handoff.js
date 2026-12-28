const assert=require('node:assert/strict');
const fs=require('fs-extra'),path=require('node:path'),os=require('node:os');
const {randomUUID:id}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {fileURLToPath}=require('node:url');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const run=(exe,...args)=>execFileSync(exe,['-v','error',...args],{windowsHide:true,maxBuffer:32e6});
const ff=(...a)=>run(ffmpegPath,...a);
const streams=file=>JSON.parse(run(ffprobePath,'-show_streams','-of','json',file)).streams;
async function test(root){
  const svc=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
  const file=name=>path.join(root,name),src=file('media #1.mov'),img=file('alpha.png'),tone=file('tone.wav');
  ff('-f','lavfi','-i','testsrc2=size=160x90:rate=24:duration=2','-f','lavfi','-i','sine=duration=2','-c:v','prores_ks','-pix_fmt','yuv422p10le','-c:a','pcm_s16le',src);
  ff('-f','lavfi','-i','color=red@0.5:s=160x90,format=rgba','-frames:v','1',img);
  ff('-f','lavfi','-i','sine=frequency=880:duration=2:sample_rate=48000',tone);
  const track=(kind,clips)=>({id:id(),kind,clips});
  const clip=(filePath,frames,options={})=>({id:id(),filePath,frames,inFrame:0,...options});
  const timeline={id:id(),settings:{width:160,height:90,fps:24},tracks:[
    track('visual',[clip(null,6,{gap:true}),clip(img,6),clip(null,12,{inFrame:4,transition:{type:'fade',frames:3}})]),
    track('narration',[clip(tone,9,{at:4,inFrame:1}),clip(tone,4,{at:8})]),track('music',[]),
    track('overlay',[clip(img,4,{at:18})]),track('title',[clip(null,4,{at:18,text:'Title'})])],
    captions:{id:id(),style:{size:10},cues:[{id:id(),start:0,end:.25,text:'First'},{id:id(),start:.75,end:1,text:'Last'}]}};
  const delivery={startFrame:3,endFrame:21,width:192,height:108,fps:24,captionSidecar:'srt'};
  const p=await svc.create({type:'sceneEditor',filePath:src,recipe:{timeline,delivery}});
  const change=(action,options={})=>{
    const args={action,projectId:p.id,revision:p.revision,...options};
    require('../electron/agent/contracts.cjs').validateArguments('hub_editor_update',args);
    return svc.change(args);
  };
  await assert.rejects(change('exportOtio',{revision:2}),/current/);
  for(const action of ['exportProRes','exportProResAlpha','exportPngSequence']){
    const out=await change(action),png=!!out.audioPath;
    const [v,a]=streams(out.filePath),audio=png?streams(out.audioPath)[0]:a;
    console.log(action,v.profile,v.pix_fmt,v.nb_frames,audio.duration);
    assert.equal(out.frameCount,18);
    assert.deepEqual([v.width,v.height],[192,108]);
    assert.equal(audio.codec_name,'pcm_s24le');
    assert.equal(+audio.duration,.75);
    assert.equal(+audio.sample_rate,48000);
    assert(ff('-i',out.audioPath||out.filePath,'-map','0:a','-f','s16le','pipe:1').some(x=>x));
    if(png){
      assert.equal(v.pix_fmt,'rgba64be');
      assert.deepEqual((await fs.readdir(out.folder)).filter(x=>x.endsWith('.png')).sort(),Array.from({length:18},(_,i)=>'frame-'+String(i+1).padStart(6,'0')+'.png'));
    }else{
      assert.equal(+v.nb_frames,18);
      assert.equal(v.avg_frame_rate,'24/1');
      assert.equal(v.profile,action==='exportProRes'?'HQ':'4444');
      assert.match(v.pix_fmt,action==='exportProRes'?/^yuv422p10/:/^yuva444p1[02]/);
    }
    const srt=await fs.readFile(out.sidecarPath,'utf8');
    assert.match(srt,/00:00:00,000 --> 00:00:00,125/);
    assert.match(srt,/00:00:00,625 --> 00:00:00,750/);
    if(action==='exportProRes'){
      const data=ff('-i',out.filePath,'-pix_fmt','rgb24','-f','rawvideo','pipe:1');
      const pixel=(n,x,y)=>[...data.subarray(((n*108+y)*192+x)*3,((n*108+y)*192+x)*3+3)];
      assert(pixel(0,4,4).every(v=>v<6),'gap should be black');
      assert(data.subarray(0,192*108*3).some(v=>v>160),'missing caption on black');
      const red=pixel(5,96,54);
      assert(Math.abs(red[0]-127)<6&&red[1]<6&&red[2]<6,'incorrect alpha matte '+red);
    }else{
      const data=ff('-i',png?path.join(out.folder,'frame-%06d.png'):out.filePath,'-pix_fmt','rgba','-f','rawvideo','pipe:1');
      const alpha=i=>data[i*192*108*4+3];
      assert.equal(alpha(0),0);
      assert(data.subarray(0,192*108*4).some((b,i)=>i%4===3&&b>100),'Caption missing from transparent gap');
      assert(Math.abs(alpha(5)-127)<4,alpha(5));assert.equal(alpha(13),255);
    }
  }
  const exchange=await change('exportOtio');
  const otio=await fs.readJson(exchange.filePath);
  assert.equal(otio.OTIO_SCHEMA,'Timeline.1');
  for(const track of otio.tracks.children){
    let cursor=0;
    for(const item of track.children){
      if(item.OTIO_SCHEMA==='Transition.1'){
        assert.equal(cursor,12);assert.equal(item.in_offset.value,0);assert.equal(item.out_offset.value,3);continue;
      }
      const {start_time,duration}=item.source_range;
      assert.equal(duration.rate,24);
      if(item.media_reference?.target_url){
        const target=fileURLToPath(item.media_reference.target_url);
        if(target===src)assert.deepEqual([cursor,start_time.value,duration.value],[12,4,12]);
        if(target===tone)assert.deepEqual([cursor,start_time.value,duration.value],track.name==='narration'?[4,1,9]:[8,0,4]);
      }
      cursor+=duration.value;
    }
    assert.equal(cursor,24);
  }
  assert.deepEqual(otio.tracks.children.map(tr=>tr.name),['visual','Source audio','narration','narration 2','music','overlay','title']);
  assert.match(exchange.note,/Titles/);
  assert.match(await fs.readFile(exchange.sidecarPath,'utf8'),/00:00:00,750 --> 00:00:01,000/);
  assert.deepEqual((await svc.open(p.id)).recipe,p.recipe);
  // A real 10-bit source must retain more than 256 distinct levels.
  const ramp=file('ramp.mov');
  ff('-f','lavfi','-i','nullsrc=s=1024x64:r=24:d=1,format=yuv444p10le,geq=lum=64+X*0.85:cb=512:cr=512',
    '-c:v','prores_ks','-profile:v','4',ramp);
  const gray=await svc.create({type:'sceneEditor',filePath:ramp,recipe:{
    timeline:{id:id(),settings:{width:1024,height:64,fps:24},tracks:[
      track('visual',[clip(null,6,{correction:{contrast:1},end:{zoom:1.1,x:.5,y:.5}})]),
      track('narration',[]),track('music',[]),track('overlay',[clip(img,1,{at:4})])],
      captions:{id:id(),style:{size:10},cues:[{id:id(),start:0,end:.2,text:'Precision'}]} },
    delivery:{fps:30,width:1024,height:64}}});
  const target={projectId:gray.id,revision:gray.revision};
  for(const action of ['exportProRes','exportProResAlpha','exportPngSequence']){
    const result=await svc.change({...target,action});
    assert.equal(result.frameCount,8);
    const row=ff('-i',result.filePath,'-vf','crop=1024:2:0:12','-frames:v','1','-pix_fmt','gray16le','-f','rawvideo','pipe:1');
    const levels=new Set(Array.from({length:1024},(_,i)=>row.readUInt16LE(2*i)));
    console.log(action,levels.size,'levels');
    assert(levels.size>400,'Lost source precision in '+action);
  }
  const pending=svc.change({...target,action:'exportPngSequence'});
  svc.handoffStatus({...target,cancel:true});
  await assert.rejects(pending,/canceled/);
  assert(!(await fs.readdir(path.dirname(exchange.folder))).some(n=>n.startsWith('.hub-export-')));
}
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub video handoff '));
  try{await test(root);console.log('Video handoff passed');}finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
