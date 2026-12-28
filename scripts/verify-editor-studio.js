const assert=require('node:assert/strict');
const fs=require('fs-extra'),path=require('path'),os=require('os');
const {randomUUID:id}=require('crypto'),{execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const color=require('../electron/services/photoProfile');
const {writeSidecar}=require('../electron/services/editorSidecar');
const ff=(...args)=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true});
async function verify(root){
  const svc=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
  const gray=path.join(root,'gray.png'),red=path.join(root,'red.png');
  for(const [file,tone] of [[gray,'gray'],[red,'red']])ff('-f','lavfi','-i','color='+tone+':s=128x96,format=rgba','-frames:v','1',file);
  let p=await svc.create({type:'photoEditor',filePath:gray});
  const change=async(action,rest)=>p=await svc.change({projectId:p.id,revision:p.revision,action,...rest});
  const inspect=layerId=>svc.analyze({projectId:p.id,revision:p.revision,layerId});
  const image={id:id(),shape:'image',filePath:red,color:'#ffffff',width:.01,points:[[0,0],[1,1]],layout:{x:10,y:12,width:24,height:16,anchorX:0,anchorY:0}};
  const text={id:id(),shape:'text',font:'Arial',fontSize:.095,text:'ONE TWO THREE FOUR',points:[[.02,.02]],color:'#ffffff',width:.01,wrapWidth:45,lineSpacing:1.2,tracking:1,align:'right'};
  await change('edit',{recipe:{strokes:[image,text]}});
  const m=await inspect(image.id);assert.deepEqual(m.bounds,{x:10,y:12,width:24,height:16});assert.equal(m.visible,384);assert.equal(m.histogram[0][255],384);
  const type=await inspect(text.id);assert(type.bounds.height>24&&type.bounds.width>12&&type.bounds.width<53,JSON.stringify(type.bounds));
  const layout={x:10,y:10,width:60,height:24,anchorX:0,anchorY:0};
  await change('edit',{recipe:{strokes:[image,{...text,layout,outline:'#000000',shadow:'#111111'}]}});
  const bounded=await inspect(text.id);
  assert(bounded.visible>0 && bounded.bounds.x>=10 && bounded.bounds.y>=10 &&
    bounded.bounds.x+bounded.bounds.width<=70 && bounded.bounds.y+bounded.bounds.height<=34,JSON.stringify(bounded.bounds));
  for(const format of ['png','jpeg','webp']){
    const result=await renderMediaEdit('photoEditor',p.asset,{...p.recipe,delivery:{format,quality:90}},root);
    const rgb=ff('-i',result.destinationPath,'-pix_fmt','rgb24','-f','rawvideo','pipe:1');
    const offset=(20*128+15)*3;
    assert(rgb[offset]>rgb[offset+1]+80,'Missing red image layer in '+format);
  }
  const rectangle={shape:'rectangle',points:[[.25,.25],[.75,.75]],color:'#00ff00',width:.05};
  for(const format of ['jpeg','webp']){
    const result=await renderMediaEdit('photoEditor',p.asset,{strokes:[rectangle],delivery:{format}},root);
    const rgb=ff('-i',result.destinationPath,'-pix_fmt','rgb24','-f','rawvideo','pipe:1');
    const edge=(24*128+64)*3;
    assert(rgb[edge+1]>rgb[edge]+80,'Missing rectangle edge in '+format);
  }
  const extra={...image,id:id(),layout:{...image.layout,x:55}},last={...image,id:id(),layout:{...image.layout,x:90}};
  await change('edit',{recipe:{strokes:[image,extra,last]}});
  const ids=p.recipe.strokes.map(s=>s.id);
  await change('batch',{operations:[{kind:'distributeLayers',axis:'x',ids},{kind:'alignLayers',axis:'y',align:'end',ids}]});
  assert.deepEqual(p.recipe.strokes.map(s=>s.layout.x),[10,50,90]);
  for(const format of ['png','jpeg','webp']){
    const r=await renderMediaEdit('photoEditor',p.asset,{delivery:{format}},root);
    assert.equal(color.describe(await color.profile(r.destinationPath)).colorSpace,'RGB');
  }
  // Swap the red and blue matrix primaries in a real RGB profile: assigning
  // the new label alone would leave the test pixel red.
  const jpg=(await renderMediaEdit('photoEditor',{kind:'image',filePath:red},{delivery:{format:'jpeg'}},root)).destinationPath;
  const bytes=await fs.readFile(jpg),icc=await color.profile(jpg),tags={};
  for(let j=0;j<icc.readUInt32BE(128);j++){const i=132+j*12;tags[icc.toString('ascii',i,i+4)]=icc.readUInt32BE(i+4);}
  const offset=bytes.indexOf(icc),a=icc.subarray(tags.rXYZ,tags.rXYZ+20),b=icc.subarray(tags.bXYZ,tags.bXYZ+20);
  a.copy(bytes,offset+tags.bXYZ);b.copy(bytes,offset+tags.rXYZ);await fs.writeFile(jpg,bytes);
  const converted=await color.normalized(jpg,root);
  const px=ff('-i',converted,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
  assert(px[2]>200&&px[0]<50,'RGB profile conversion '+JSON.stringify([...px]));
  await svc.presets({action:'save',type:'photoEditor',name:'Proof',delivery:{format:'webp',quality:80}});
  assert.equal((await svc.presets({type:'photoEditor'})).presets[0].delivery.quality,80);
  assert.equal((await svc.presets({type:'sceneEditor'})).presets.length,0);
  const video=path.join(root,'timing.mp4');
  ff('-f','lavfi','-i','testsrc2=s=96x64:r=30:d=3','-f','lavfi','-i','sine=frequency=440:duration=3','-c:v','libx264','-c:a','aac',video);
  p=await svc.create({type:'sceneEditor'});
  const asset=await svc.clipInfo({filePath:video});assert.equal(asset.nativeFrameRate,'30/1');assert.equal(asset.durationSeconds,3);assert.equal(asset.streams.length,2);
  await change('importMedia',{files:[video]});
  const vid=p.media.find(a=>a.filePath===video).id,clip=id(),voice=id(),marker=id();
  const tracks=p.sequence.tracks;
  const batch=(...operations)=>change('batch',{operations});
  await batch({kind:'placeAsset',newId:clip,trackId:tracks[0].id,assetId:vid,frames:30,inFrame:5},{kind:'placeAsset',newId:voice,trackId:tracks[1].id,assetId:vid,frames:36,frame:0},{kind:'linkClip',id:voice,anchorId:clip},{kind:'setMarker',id:marker,name:'Beat',frame:12});
  await batch({kind:'insertGap',frame:0,frames:5},{kind:'setSyncOffset',id:voice,offset:-3},{kind:'patchClip',id:clip,patch:{speed:2,correction:{saturation:0},gainKeys:[{frame:0,gain:0},{frame:29,gain:1}]}});
  assert.equal(p.sequence.tracks[1].clips[0].at,2);assert.equal(p.sequence.markers[0].frame,12);
  const cfg=p.recipe;cfg.timeline.settings={width:96,height:64,fps:30};await change('edit',{recipe:cfg});
  const {dispatch}=require('../electron/agent/operations.cjs').createOperations({editorProjects:svc});
  const applyDelivery=async delivery=>p=await dispatch('hub_editor_update',{detail:'full',
    projectId:p.id,revision:p.revision,action:'edit',recipe:{...p.recipe,delivery}
  });
  await applyDelivery({startFrame:6,endFrame:18});
  const saved=await svc.presets({action:'save',type:'sceneEditor',name:'Range check',delivery:{fps:60,width:96,height:64}});
  await applyDelivery(saved.presets[0].delivery);
  assert.deepEqual(p.recipe.delivery,{...saved.presets[0].delivery,startFrame:6,endFrame:18});
  const ranged=await renderMediaEdit('sceneEditor',p.asset,p.recipe,root);
  assert.equal((await probeVideoFile(ranged.destinationPath)).frameCount,24);
  await applyDelivery({fps:60,startFrame:null,endFrame:null});
  assert.deepEqual(p.recipe.delivery,{fps:60});
  const probe=await probeVideoFile(p.asset.filePath),out=path.join(root,'speed.mp4');
  await renderSequence(p.sequence,p.asset,probe,out);
  assert.equal((await probeVideoFile(out)).frameCount,38);
  await assert.rejects(batch({kind:'setSourceRange',id:clip,inFrame:5,outFrame:120}),/whole timeline frames|source frames/);
  await batch({kind:'setSourceRange',id:clip,inFrame:5,outFrame:65});
  await batch({kind:'patchClip',id:clip,patch:{freeze:true}});
  const freeze=path.join(root,'freeze.mp4');await renderSequence(p.sequence,p.asset,probe,freeze);
  function plane(file,index){return ff('-i',file,'-vf',"select='eq(n,"+index+")',scale=12:8,format=gray",'-frames:v','1','-f','rawvideo','pipe:1');}
  const diff=(a,b)=>a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/a.length;
  assert(diff(plane(freeze,10),plane(freeze,30))<2);
  assert(diff(plane(out,10),plane(out,30))>2);
  assert(diff(plane(out,15),plane(video,25))<3,'Wrong 2x picture frame');
  const g=p.sequence.tracks[1].clips[0];
  await batch({kind:'patchTrack',id:p.sequence.tracks[0].id,patch:{mute:true}},{kind:'patchClip',id:g.id,patch:{gainKeys:[{frame:0,gain:0},{frame:35,gain:2}]}});
  const ramp=path.join(root,'ramp.mp4');await renderSequence(p.sequence,p.asset,probe,ramp);
  function rms(start){
    const pcm=ff('-ss',String(start),'-i',ramp,'-t','0.1','-vn','-ac','1','-ar','8000','-f','f32le','pipe:1');
    let sum=0;for(let i=0;i<pcm.length;i+=4)sum+=pcm.readFloatLE(i)**2;
    return Math.sqrt(sum/(pcm.length/4));
  }
  assert(rms(.92)>3*rms(.15),'Gain keys must change the mixed samples');
  // Six vertical binary bars encode the source index for unambiguous frame selection.
  const numbered=path.join(root,'numbered.mkv');
  ff('-f','lavfi','-i',"nullsrc=s=96x64:r=30:d=2,geq=lum='16+219*mod(floor(N/pow(2,floor(X/16))),2)':cb=128:cr=128",'-c:v','ffv1',numbered);
  const numberedProbe=await probeVideoFile(numbered);
  for(const [speed,inFrame] of [[2,0],[4,0],[4,5],[1.5,3],[.25,4]]){
    const frames=12;
    const sequence={...p.sequence,tracks:p.sequence.tracks.slice(0,3).map((tr,i)=>({...tr,clips:i?[]:[
      {...p.sequence.tracks[0].clips.find(c=>c.id===clip),filePath:numbered,inFrame,frames,speed,freeze:false}
    ]}))};
    const output=path.join(root,'numbered-'+speed+'-'+inFrame+'.mp4');
    await renderSequence(sequence,{kind:'video',filePath:numbered},numberedProbe,output);
    const pixels=ff('-i',output,'-vf','scale=6:1:flags=area,format=gray','-f','rawvideo','pipe:1');
    assert.equal(pixels.length,6*frames);
    for(let n=0;n<frames;n++){
      const actual=pixels.subarray(6*n,6*n+6).reduce((index,v,bit)=>index+((v>128?1:0)<<bit),0);
      assert.equal(actual,inFrame+Math.floor(n*speed),'Source index at output frame '+n+' and speed '+speed);
    }
  }
  const cue={start:.2,end:1,text:'Caption'};
  for(const captionSidecar of ['srt','vtt']){
    const file=await writeSidecar(out,{delivery:{captionSidecar,startFrame:12,endFrame:24},timeline:{...p.sequence,captions:{cues:[cue]}}});
    assert((await fs.readFile(file,'utf8')).replaceAll(',','.').includes('00:00:00.000 --> 00:00:00.400'));
  }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-'));try{await verify(root);console.log('Editor studio render and service checks passed.');}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
