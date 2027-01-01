const assert=require('node:assert/strict'),fs=require('fs-extra'),os=require('os'),path=require('path');
const {randomUUID:id}=require('crypto'),{execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {validateRecipe}=require('../electron/shared/mediaEdits.cjs');
const {deliver}=require('../electron/services/videoHandoff');
const ff=(...a)=>execFileSync(ffmpegPath,['-v','error',...a],{windowsHide:true,maxBuffer:32e6});
async function test(root){
  const image=path.join(root,'base.png'),audio=path.join(root,'tone.wav');
  ff('-f','lavfi','-i','color=0x202020:s=640x360','-frames:v','1',image);
  ff('-f','lavfi','-i','sine=f=440:d=5:r=48000',audio);
  const tracks=['visual','narration','music'].map(kind=>({id:id(),kind,clips:kind==='music'?[]:
    [{id:id(),inFrame:0,frames:120,...kind==='visual'?{filePath:null}:{filePath:audio,at:0}}]}));
  const style={align:'left',weight:700,size:9,marginX:10,marginY:10,outline:.5,outlineColor:'#00ff00',background:'#ff0000',backgroundOpacity:.9,padding:1.5,shadow:1};
  const captions={id:id(),style,cues:[{id:id(),start:1,end:2,text:'One\nTwo'}]};
  const timeline={id:id(),settings:{width:640,height:360,fps:24},tracks,captions};
  const delivery={captionSidecar:'both',startFrame:12,endFrame:108,burnIn:true,crf:16,audioKbps:192,loudness:{mode:'normalize',target:-16,peak:-1}};
  const svc=createEditorProjectService(()=>({configRoot:root,projectsRoot:root,tempRoot:root}));
  const p=await svc.create({type:'sceneEditor',filePath:image,recipe:{timeline,delivery}});
  const {recipe,asset}=await svc.open(p.id);
  assert.deepEqual(recipe.delivery,delivery);assert.equal(recipe.timeline.captions.style.weight,700);
  const render=(burnIn,time)=>renderMediaEdit('sceneEditor',asset,{...recipe,delivery:{...delivery,burnIn}},root,undefined,time);
  const result=await render(true);
  const m=result.outputs.video.loudness;
  console.log(m);
  assert(Math.abs(m.after.lufs+16)<.3&&m.after.dBTP<=-1&&m.before.lufs<-18);
  const limited=await renderMediaEdit('sceneEditor',asset,{...recipe,delivery:{...delivery,loudness:{mode:'normalize',target:-8,peak:-9}}},root);
  const peak=limited.outputs.video.loudness;
  assert(peak.dynamic&&peak.after.dBTP<=-9,JSON.stringify(peak));
  const measured=await renderMediaEdit('sceneEditor',asset,{...recipe,delivery:{...delivery,loudness:{mode:'measure'}}},root);
  assert(Math.abs(measured.outputs.video.loudness.after.lufs-m.before.lufs)<.3);
  const rgb=(file,n)=>ff('-i',file,'-vf','select=eq(n\\,'+n+')','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
  function counts(data){
    const counts=[0,0,0];
    for(let i=0;i<data.length;i+=3){
      const [r,g,b]=[data[i],data[i+1],data[i+2]];
      if(r>150||g>150){
        assert(i/3%640>=60&&i/3%640<300&&i/3/640<330);
        counts[b>150?2:r>150?0:1]++;
      }
    }
    return counts;
  }
  for(const n of [11,12,35,36]){
    const values=counts(rgb(result.destinationPath,n));
    assert(values.every(v=>n>=12&&n<36?v>100:v===0),JSON.stringify(values));
  }
  assert(counts(rgb((await render(true,1)).destinationPath,0)).every(v=>v>100));
  assert(counts(rgb((await render(false,1)).destinationPath,0)).every(v=>!v));
  const out=await deliver({asset,root,recipe:{...recipe,delivery:{...delivery,burnIn:false}},format:'422',signal:new AbortController().signal,check:async()=>{},progress:()=>{}});
  assert(counts(rgb(out.filePath,12)).every(v=>!v));
  assert.equal(out.frameCount,96);
  for(const file of out.sidecarPaths)assert.match(await fs.readFile(file,'utf8'),/00:00:00[,.]500 --> 00:00:01[,.]500\nOne\nTwo/);
  assert.equal(out.sidecarPaths.length,2);
  assert.equal(ff('-i',out.filePath,'-vn','-f','f32le','pipe:1').length,48000*4*2*4);
  for(const d of [{burnIn:1},{loudness:{mode:'normalize',peak:1}},{crf:-1}])assert.throws(()=>validateRecipe('sceneEditor',{timeline,delivery:d}));
  await assert.rejects(renderMediaEdit('sceneEditor',asset,{...recipe,timeline:{...timeline,tracks:[tracks[0],{...tracks[1],clips:[]},tracks[2]]}},root),/silence/);
  console.log('Verified caption pixels, preview, frame boundaries, clean ProRes, both sidecars, measured mix, PCM duration and silence rejection.');
}
fs.mkdtemp(path.join(os.tmpdir(),'finish-')).then(root=>test(root).finally(()=>fs.remove(root))).catch(e=>{console.error(e);process.exitCode=1;});
