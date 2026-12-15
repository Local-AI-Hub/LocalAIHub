const assert=require('node:assert/strict'),fs=require('fs-extra'),path=require('path'),os=require('os');
const {randomUUID:id}=require('crypto'),{ffmpegPath}=require('ffmpeg-ffprobe-static');
const {inserts}=require('../electron/services/editorSequenceMix');
const tl=require('../electron/shared/editorTimeline.cjs'),clock=require('../electron/shared/editorClock.cjs');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const ff=(...args)=>require('child_process').execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true,maxBuffer:16e6});
const floats=b=>new Float32Array(b.buffer,b.byteOffset,b.length/4);
const read=file=>floats(ff('-i',file,'-map','0:a:0','-f','f32le','-'));
const rms=a=>Math.sqrt(a.reduce((n,x)=>n+x*x,0)/a.length);
async function test(root){
  const file=n=>path.join(root,n);
  const tone=(frequency,settings)=>floats(ff('-f','lavfi','-i','sine=f='+frequency+':r=48000:d=1','-af',inserts(settings).join(',')||'anull','-f','f32le','-'));
  for(const [hz,settings,max] of [[60,{hum:60},.15],[1000,{frequency:1000,mid:-18},.15],[7000,{deess:75},.7],[1000,{threshold:-36,ratio:8},.3]]){
    const dry=tone(hz),wet=tone(hz,settings);
    const ratio=rms(wet.slice(12000))/rms(dry.slice(12000));
    console.log(hz,settings,(20*Math.log10(ratio)).toFixed(2),'dB');
    assert(ratio<max);
    assert.deepEqual(tone(hz,{...settings,bypass:true}),dry);
  }
  assert(rms(tone(200,{deess:75}))>.98*rms(tone(200)));
  const floor=settings=>floats(ff('-f','lavfi','-i','anoisesrc=r=48000:d=1:a=0.001:seed=42','-af',inserts(settings).join(',')||'anull','-f','f32le','-'));
  assert(rms(floor({noise:24,floor:-35}))<.3*rms(floor()));
  const src=file('sample.mov'),pulse=file('pulse.wav'),bed=file('bed.wav');
  ff('-f','lavfi','-i','color=s=64x36:r=30000/1001:d=2','-f','lavfi','-i','sine=f=250:r=48000:d=2','-c:a','pcm_s16le',src);
  ff('-f','lavfi','-i','aevalsrc=eq(n\\,24000):s=48000:d=2','-c:a','pcm_f32le',pulse);
  ff('-f','lavfi','-i','sine=f=440:r=48000:d=2',bed);
  const fps=30000/1001,track=(kind,clips,fields)=>({kind,id:id(),clips,...fields});
  const clip=(filePath,fields)=>({id:id(),filePath,frames:45,inFrame:0,at:0,...fields});
  const c=clip(pulse,{at:5,inFrame:5,frames:35,sound:{noise:10}});
  const timeline={id:id(),settings:{width:64,height:36,fps},tracks:[
    track('visual',[clip(null)],{sound:{bass:3}}),
    track('narration',[c],{bus:'effects',sound:{noise:10}}),
    track('music',[clip(bed,{gainKeys:[{frame:0,gain:1},{frame:44,gain:.3}]})],{duck:true})],buses:{music:{volume:.7}}};
  assert.throws(()=>tl.validate({...timeline,buses:{music:{bus:'music'}}}),/master/);
  assert.throws(()=>tl.validate({...timeline,tracks:timeline.tracks.map(t=>({...t,bus:'loop'}))}),/Route/);
  const svc=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
  const delivery={startFrame:3,endFrame:42};
  const p=await svc.create({type:'sceneEditor',filePath:src,recipe:{timeline,delivery}});
  let revision=p.revision;
  const change=async(action,fields={})=>{
    const args={projectId:p.id,revision,action,...fields};
    require('../electron/agent/contracts.cjs').validateArguments('hub_editor_update',args);
    const result=await svc.change(args);
    revision=result.revision;
    return result;
  };
  const copy=await change('exportRepairCopy',{clipId:c.id});
  assert.deepEqual(read(copy.filePath),read(pulse));
  const out=await change('exportStems');
  const [a,b,e,m]=['dialogue','music','effects','reference'].map(k=>read(out.files[k]));
  const start=clock.sample(3,fps);
  for(const x of [a,b,e,m]){
    assert.equal(x.length,2*(clock.sample(42,fps)-start));assert(rms(x)>0);
  }
  let error=0;
  for(let i=0;i<m.length;i++)error=Math.max(error,Math.abs(m[i]-a[i]-b[i]-e[i]));
  assert(error<1e-6);
  const peak=x=>x.indexOf(x.reduce((a,b)=>Math.max(a,b),0))/2;
  assert.equal(peak(e),24000-start);
  const movie=await change('exportProRes');
  const pcm=read(movie.filePath);
  assert.equal(pcm.length,m.length);
  // This quiet mix stays below the limiter. Undo its default 1/0.98 make-up gain.
  assert.equal(peak(pcm),peak(m));
  assert(rms(pcm.map((x,i)=>x*.98-m[i]))<.00001);
  const alternate=structuredClone(timeline);
  const take=alternate.tracks[1].clips[0];
  take.filePath=copy.filePath;take.takes=[{filePath:pulse}];
  alternate.buses={effects:{solo:true}};
  await change('edit',{recipe:{timeline:alternate,delivery}});
  const saved=await svc.open(p.id);
  assert.equal(saved.recipe.timeline.tracks[1].clips[0].takes[0].filePath,pulse);
  const solo=await change('exportStems');
  assert.deepEqual(read(solo.filePath),e);
  await change('undo');
  assert.equal((await svc.open(p.id)).recipe.timeline.tracks[1].clips[0].filePath,pulse);
  const empty=structuredClone(timeline);
  empty.tracks[1].clips=[];
  empty.tracks[2].duck=false;
  empty.buses={music:{mute:true}};
  await change('edit',{recipe:{timeline:empty}});
  const dry=await change('exportStems');
  assert.equal(rms(read(dry.files.music)),0);
  assert.equal(rms(read(dry.files.effects)),0);
  assert.deepEqual(read(dry.files.dialogue),read(dry.filePath));
  console.log('Stem sum max error',error,'samples per channel',out.samples,'sync pulse',peak(e),'repair and undo passed');
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-sound-'));
try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e.message,e.stack?.slice(0,500),e.stderr?.toString().slice(-500));process.exitCode=1;});
