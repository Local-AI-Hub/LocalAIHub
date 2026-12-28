const assert=require('node:assert/strict'),fs=require('fs-extra'),path=require('path'),os=require('os');
const {randomUUID:id}=require('crypto'),{execFileSync}=require('child_process');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const {parseCube,transform}=require('../electron/services/gradeTransform');
const {measure}=require('../electron/services/editorScopes');
const ff=(...args)=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true,maxBuffer:16e6});
const probe=file=>JSON.parse(execFileSync(ffprobePath,['-v','error','-show_streams','-of','json',file],{windowsHide:true})).streams[0];
const near=(a,b,eps=.015)=>assert(Math.abs(a-b)<=eps,a+' should be near '+b);
const sum=arr=>arr.reduce((a,b)=>a+b,0);
function checkGrids(){
  // Independent full-range linear ramp and primary bars in 16-bit RGB.
  const n=96,buf=Buffer.alloc(n*6);
  for(let i=0;i<n*3;i++)buf.writeUInt16LE(Math.round(65535*Math.floor(i/3)/(n-1)),i*2);
  const ramp=measure(buf,{width:n,height:1});
  for(const grid of [ramp.waveform,...ramp.parade]){
    assert.equal(sum(grid),n);
    for(let i=0;i<n;i++)assert.equal(grid[(n-1-i)*n+i],1);
  }
  assert.equal(sum(ramp.vectorscope),n);
  assert(ramp.vectorscope.every((count,i)=>!count||[47,48].includes(i%n)&&[47,48].includes(Math.floor(i/n))));
  buf.fill(0);
  for(let i=0;i<n;i++)buf.writeUInt16LE(65535,i*6+2*Math.floor(i/32));
  const bars=measure(buf,{width:n,height:1});
  for(const [channel,luma] of [.2126,.7152,.0722].entries()){
    assert.equal(bars.waveform[Math.round((1-luma)*95)*n+channel*32],1);
    assert.equal(bars.parade[channel][channel*32],1);
  }
  assert.equal(bars.vectorscope.filter(Boolean).length,3);
  assert.equal(bars.vectorscope[37],32);
  assert.equal(bars.vectorscope[52*n+95],32);
}
async function verify(root){
  checkGrids();
  const file=name=>path.join(root,name),src=file('gray.mov'),lut=file("look's cube.cube");
  const service=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
  ff('-f','lavfi','-i','nullsrc=size=160x90:rate=24:duration=1,format=yuv444p10le,geq=lum=502:cb=512:cr=512','-c:v','prores_ks','-profile:v','4',src);
  const c={id:id(),inFrame:0,frames:12};
  const timeline={id:id(),settings:{width:160,height:90,fps:24},tracks:['visual','narration','music'].map(kind=>({id:id(),kind,clips:kind==='visual'?[c]:[]}))};
  let p=await service.create({type:'sceneEditor',filePath:src,recipe:{timeline}});
  const args=()=>({projectId:p.id,revision:p.revision});
  const change=(action,options)=>service.change({...args(),action,...options});
  const grade=async g=>p=await change('batch',{operations:[{kind:'patchClip',id:c.id,patch:{grade:g}}]});
  const read=(action='scopes',frame=0,rest={})=>{
    const input={...args(),action,frame,...rest};
    validateArguments('hub_editor_grading',input);
    return service.grading(input);
  };
  const identity='LUT_3D_SIZE 2\n'+Array.from({length:8},(_,i)=>[i&1,i>>1&1,i>>2].join(' ')).join('\n');
  assert.throws(()=>parseCube('LUT_3D_SIZE 65\n0 0 0',1));
  await fs.writeFile(lut,identity);
  await grade({input:'709',range:'limited'});
  const base=await read();
  base.mean.forEach(x=>near(x,.5));
  await grade({lut:{filePath:lut}});
  (await read()).mean.forEach((x,i)=>near(x,base.mean[i],.002));
  const black=file('black.cube');
  await fs.writeFile(black,'LUT_3D_SIZE 2\n'+'0 0 0\n'.repeat(8));
  await grade({lut:{filePath:black,intensity:.5}});
  (await read()).mean.forEach(x=>near(x,.25));
  await grade({gain:[-1,0,0]});
  const cast=await read();near(cast.mean[0],.25);near(cast.mean[2],.5);
  await grade({gain:[-1,0,0],gamma:[1,0,0]});
  (await read()).mean.forEach(x=>near(x,.5));
  for(const [input,expected] of [['709',.5],['srgb',.4502],['slog3',.64],['pq',.935]]){
    await grade({input});
    const scope=await read();
    console.log(input,scope.mean);
    near(scope.mean[0],expected,.012);
    const obj=await change('exportProRes');
    const meta=probe(obj.filePath);
    assert([undefined,'tv'].includes(meta.color_range));assert.deepEqual([meta.color_space,meta.color_transfer,meta.color_primaries],['bt709','bt709','bt709']);
    const y=ff('-i',obj.filePath,'-frames:v','1','-pix_fmt','yuv422p10le','-f','rawvideo','pipe:1').readUInt16LE();
    near((y-64)/876,scope.mean[0]);
  }
  await grade({input:'pq'});
  p=await change('edit',{recipe:{timeline:{...p.recipe.timeline,color:{working:'pq',output:'pq'}}}});
  const hdr=await read();near(hdr.mean[0],.5);
  const master=await change('exportProResAlpha'),meta=probe(master.filePath);
  assert([undefined,'tv'].includes(meta.color_range));assert.deepEqual([meta.color_space,meta.color_transfer,meta.color_primaries],['bt2020nc','smpte2084','bt2020']);
  const y=ff('-i',master.filePath,'-frames:v','1','-pix_fmt','yuv444p10le','-f','rawvideo','pipe:1').readUInt16LE();
  near((y-64)/876,.5);
  const mp4=file('SDR.mp4'),preview=file('frame.jpg'),source=await probeVideoFile(src);
  await renderSequence(p.recipe.timeline,p.asset,source,mp4);
  assert.equal(probe(mp4).color_transfer,'bt709');
  await renderSequence(p.recipe.timeline,p.asset,source,preview,{time:0});
  for(const input of [mp4,preview]){
    const sample=ff('-i',input,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1')[0];
    near(sample/255,transform([.5,.5,.5],'pq','709')[0],.025);
  }
  // Exercise every input through a PQ working space with both master destinations.
  for(const [input,pqValue] of [['709',.377],['srgb',.362],['slog3',.417],['pq',.5]]){
    await grade({input});
    const result=await change('exportProRes');
    const tags=probe(result.filePath);
    assert.deepEqual([tags.color_space,tags.color_transfer,tags.color_primaries],['bt2020nc','smpte2084','bt2020']);
    const code=ff('-i',result.filePath,'-frames:v','1','-pix_fmt','yuv422p10le','-f','rawvideo','pipe:1').readUInt16LE();
    near((code-64)/876,pqValue,.016);
    const sdr=await read();near(sdr.mean[0],pqValue,.016);
  }
  p=await change('edit',{recipe:{timeline:{...p.recipe.timeline,color:{working:'pq',output:'709'}}}});
  const down=await change('exportProRes');
  assert.equal(probe(down.filePath).color_transfer,'bt709');
  near((await read()).mean[0],.935,.015);
  await verifyOverlay();
  async function verifyOverlay(){
    const red=file('red.png');
    ff('-f','lavfi','-i','color=red@0.5:s=160x90,format=rgba','-frames:v','1',red);
    const keys=Array.from({length:64},(_,frame)=>({frame,x:.48+.04*(frame%2),y:.5}));
    const overlay={id:id(),kind:'overlay',clips:[{id:id(),filePath:red,frames:64,at:0,inFrame:0,
      grade:{lut:{filePath:lut},secondary:{keys,rx:.35,ry:.35,exposure:-1}}}]};
    const base={...timeline.tracks[0],clips:[{...c,frames:64,gap:true}]};
    const t={...timeline,tracks:[base,...timeline.tracks.slice(1),overlay]};
    p=await service.create({type:'sceneEditor',filePath:src,recipe:{timeline:t}});
    const png=await change('exportPngSequence');
    const rgba=ff('-i',png.filePath,'-pix_fmt','rgba','-f','rawvideo','pipe:1');
    const middle=4*(45*160+80);
    near(rgba[3]/255,.5);near(rgba[middle+3]/255,.5);
    near(rgba[middle]/255,.5,.03);near(rgba[0]/255,1,.03);
    const captions={id:id(),style:{size:10},cues:[{id:id(),text:'Sidecar',start:0,end:.25}]};
    const hdr={...timeline,captions,color:{working:'pq',output:'pq'}};
    p=await service.create({type:'sceneEditor',filePath:src,recipe:{timeline:hdr}});
    await assert.rejects(change('exportProRes'),/SRT/);
    p=await change('edit',{recipe:{timeline:hdr,delivery:{captionSidecar:'vtt',width:160,height:90}}});
    const movie=await change('exportProRes');
    assert.match(await fs.readFile(movie.sidecarPath,'utf8'),/Sidecar/);
    const stream=(await service.clipInfo({filePath:movie.filePath})).streams[0];
    assert.equal(stream.color_transfer,'smpte2084');
  }
  await verifyDepth();
  await verifyMotion();
  async function verifyDepth(){
    const ramp=file('ramp.mov');
    ff('-f','lavfi','-i','nullsrc=size=1024x64:rate=24:duration=0.2,format=yuv444p10le,geq=lum=64+X*0.85:cb=512:cr=512','-c:v','prores_ks','-profile:v','4',ramp);
    const track={...timeline,settings:{width:1024,height:64,fps:24}};
    const testClip={...c,frames:4,grade:{input:'709',lut:{filePath:lut}}};
    track.tracks=[{...timeline.tracks[0],clips:[testClip]},...timeline.tracks.slice(1)];
    p=await service.create({type:'sceneEditor',filePath:ramp,recipe:{timeline:track,delivery:{width:1024,height:64}}});
    const master=await change('exportProRes');
    const values=ff('-i',master.filePath,'-frames:v','1','-pix_fmt','yuv422p10le','-f','rawvideo','pipe:1');
    const levels=new Set(Array.from({length:1024},(_,i)=>values.readUInt16LE(i*2)));
    console.log('Graded ramp levels',levels.size);
    assert(levels.size>400);
    await grade({range:'full'});
    const f=await read();
    near(f.min[0],.063);near(f.max[0],.91);
    await grade({input:'slog3',range:'full'});
    const log=await read();assert(log.max[0]>.99&&log.min[0]<.02);
  }
  async function verifyMotion(){
    const moving=file('moving.mov');
    ff('-f','lavfi','-i','nullsrc=size=240x136:rate=24:duration=1,format=yuv444p10le,geq=lum=256+400*between(X\\,40+4*N\\,60+4*N)*between(Y\\,51\\,85):cb=512:cr=512','-c:v','prores_ks','-profile:v','4',moving);
    const secondary={x:50/240,y:.5,rx:19/240,ry:.20,exposure:-1,feather:.1};
    c.grade={secondary};
    timeline.settings={width:240,height:136,fps:24};
    p=await service.create({type:'sceneEditor',filePath:moving,recipe:{timeline}});
    const image=await read('source',1,{clipId:c.id});
    assert.equal(Buffer.from(image.data,'base64').readUInt16BE(),0xffd8);
    const {keys}=await read('track',0,{clipId:c.id,count:12});
    assert.equal(keys.length,12);near(keys.at(-1).x,94/240,.01);
    await grade({secondary:{...secondary,keys}});
    const corrected=keys.map(k=>k.frame===4?{...k,x:.7}:k);
    await grade({secondary:{...secondary,keys:corrected}});
    const fixed=await read('scopes',4);assert(fixed.max[0]>.6);
    p=await change('undo');
    assert((await read('scopes',4)).max[0]<.45);
    const result=await change('exportProRes');
    const data=ff('-i',result.filePath,'-pix_fmt','rgb24','-f','rawvideo','pipe:1');
    for(let i=0;i<12;i++){
      const pixel=x=>data[((136*i+68)*240+x)*3]/255;
      near(pixel(50+4*i),.338,.03);near(pixel(12),.219,.03);
    }
    p=await change('batch',{operations:[{kind:'splitClip',id:c.id,frame:6}]});
    const [head,tail]=p.recipe.timeline.tracks[0].clips;
    assert.equal(head.grade.secondary.keys.length,6);
    near(tail.grade.secondary.keys[0].x,74/240);
    p=await change('undo');assert.equal(p.recipe.timeline.tracks[0].clips.length,1);
    p=await change('save',{name:'Track'});
    assert.deepEqual((await service.open(p.id)).recipe.timeline.tracks[0].clips[0].grade.secondary.keys,keys);
  }
}
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-grade-'));
  try{await verify(dir);console.log('Grading tests passed');}finally{await fs.remove(dir);}
})().catch(e=>{console.error(e,e.stderr?.toString().slice(-700));process.exitCode=1;});
