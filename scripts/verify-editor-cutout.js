const assert=require('node:assert/strict');
const os=require('os');
const path=require('path');
const fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {readPlane,hydrate}=require('../electron/services/photoMatte');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const processing=require('../electron/shared/layerEffects.cjs');
const {validateRecipe}=require('../electron/shared/mediaEdits.cjs');
const {split}=require('../electron/shared/cutout.cjs');

async function verify(dir){
  const paths={projectsRoot:dir,tempRoot:dir,toolsRoot:process.env.HUB_TEST_TOOLS_ROOT,modelsRoot:process.env.HUB_TEST_MODELS_ROOT};
  const service=createEditorProjectService(()=>paths);
  const w=192,h=256,source=Buffer.alloc(w*h*4);
  // Two identical disconnected objects and one sub-pixel-width strand at the border.
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const inFirst=x>=25&&x<77&&y>=44&&y<209;
    const inOther=x>=125&&x<162&&y>=50&&y<200;
    const a=inFirst||inOther?1:x===77&&y>60&&y<195?.5:0;
    source.set([Math.round(220*a),Math.round(240*(1-a)),Math.round(80*a),255],(y*w+x)*4);
  }
  const raw=path.join(dir,'scene.raw'),file=path.join(dir,'scene.png');
  await fs.writeFile(raw,source);
  execFileSync(ffmpegPath,['-v','error','-f','rawvideo','-pixel_format','rgba','-video_size',w+'x'+h,'-i',raw,'-frames:v','1',file],{windowsHide:true});
  let project=await service.create({type:'photoEditor',filePath:file});
  async function change(action,params={}){
    const args={projectId:project.id,revision:project.revision,action,...params};
    validateArguments('hub_editor_update',args);
    project=await service.change(args);
  }
  const cutout=(operation,fields={})=>change('cutout',{cutout:{operation,...fields}});
  const edit=recipe=>change('edit',{recipe});
  async function render(){
    const result=await renderMediaEdit('photoEditor',project.asset,project.recipe,dir);
    return (await readPlane(result.destinationPath,dir)).pixels;
  }
  const p=(x,y)=>4*(w*y+x);
  await cutout('subject',{method:'contrast',box:[[.07,.1],[.48,.9]]});
  let pixels=await render();
  assert.equal(pixels[p(44,128)+3],255);assert.equal(pixels[p(144,128)+3],0);
  const shared=await service.sharedPhoto({projectId:project.id,revision:project.revision});
  const alpha=(await readPlane(shared.filePath,dir)).pixels;
  assert.equal(alpha[p(44,128)+3],255);assert.equal(alpha[p(144,128)+3],0);
  const video=await service.create({type:'sceneEditor'});
  const videoWithLayer=await service.change({action:'importMedia',projectId:video.id,revision:video.revision,files:[shared.filePath]});
  assert(videoWithLayer.media.some(a=>a.filePath===shared.filePath));
  const studio=require('../electron/services/studioService').createStudio(dir);
  const scene=await studio({action:'create',name:'Layer test'});
  const shot=await require('../electron/services/studioMedia').library({action:'photo',projectId:scene.id,revision:1,entryId:project.id},paths,studio,service);
  assert.equal(shot.objects[0].source,shared.filePath);
  await cutout('connected',{seed:[.75,.5],tolerance:.01});
  await service.sharedPhoto({projectId:project.id});
  assert.equal((await readPlane(shared.filePath,dir)).pixels[p(44,128)+3],0);
  await cutout('connected',{seed:[.22,.5],tolerance:.01});
  pixels=await render();
  assert.equal(pixels[p(44,128)+3],255);assert.equal(pixels[p(144,128)+3],0);
  await cutout('saveChannel',{name:'Jacket'});
  const channel=project.recipe.alphaChannels[0];
  assert.equal(channel.name,'Jacket');
  const revision=project.revision;
  await assert.rejects(cutout('saveChannel',{name:'jacket'}),/unique/);
  assert.equal((await service.open(project.id)).revision,revision);
  const fx={...project.recipe.sourceEffects,refine:{radius:.04,strength:1,decontaminate:1}};
  await edit({...project.recipe,sourceEffects:fx});
  pixels=await render();
  const plane=await hydrate(fx.mask,dir),reference=Buffer.from(source);
  processing.processBand(reference,w,h,0,{...fx,mask:plane});
  for(const y of [64,126,127,128,129,191]){
    const q=p(77,y);
    assert(reference[q+3]>70&&reference[q+3]<155,'Recovered translucent strand');
    assert(reference[q+1]<80,'Removed green spill');
    assert.deepEqual([...pixels.subarray(q,q+4)],[...reference.subarray(q,q+4)],'Band and full frame agree');
    for(const background of [0,255]){
      const a=pixels[q+3]/255;
      const green=pixels[q+1]*a+background*(1-a);
      assert(green<background*(1-a)+30,'No strong green halo on either backdrop');
    }
  }
  await cutout('saveChannel',{name:'Refined'});
  await cutout('loadChannel',{name:'Refined'});
  const restored=await render();
  assert.equal(restored[p(77,128)+3],pixels[p(77,128)+3]);
  await cutout('deleteChannel',{name:'Refined'});assert.equal(project.recipe.alphaChannels.length,1);
  await change('undo');assert.equal(project.recipe.alphaChannels.length,2);
  const corners=[[.1,.15],[.9,.15],[.9,.85],[.1,.85]];
  const poly=xs=>xs.map(anchor=>({anchor,incoming:anchor,outgoing:anchor}));
  const outer=poly(corners);outer[0].outgoing=[.3,0];outer[1].incoming=[.7,0];
  const hole=poly([[.4,.4],[.6,.4],[.6,.6],[.4,.6]]);
  const pathMask={shape:'bezier',contours:[outer,hole]};
  await edit({...project.recipe,selection:pathMask,sourceEffects:{mask:pathMask},cutoutPaths:[{name:'Outline',contours:[outer,hole]}]});
  pixels=await render();
  assert.equal(pixels[p(96,128)+3],0);assert.equal(pixels[p(48,80)+3],255);assert.equal(pixels[p(96,22)+3],255);
  const [ab,abc,m,bcd,cd]=split(outer[0].anchor,outer[0].outgoing,outer[1].incoming,outer[1].anchor);
  assert(m[1]<.15);assert.equal(ab.length+abc.length+bcd.length+cd.length,8);
  await change('save');const reopened=await service.open(project.id);
  assert.deepEqual(reopened.recipe.cutoutPaths,project.recipe.cutoutPaths);
  const imageId=randomUUID();
  await edit({...project.recipe,sourceOpacity:0,strokes:[{id:imageId,shape:'image',points:[[0,0],[1,1]],filePath:file,color:'#ffffff',width:.01}]});
  await cutout('loadChannel',{name:'Jacket',layerId:imageId});
  pixels=await render();assert.equal(pixels[p(45,128)+3],255);assert.equal(pixels[p(144,128)+3],0);
  await edit({...project.recipe,strokes:project.recipe.strokes.map(s=>({...s,locked:true}))});
  await assert.rejects(cutout('subject',{layerId:imageId,method:'contrast'}),/unlocked/);
  await assert.rejects(service.change({projectId:project.id,revision:1,action:'cutout',cutout:{operation:'subject'}}),/changed/);
  assert.throws(()=>validateRecipe('photoEditor',{sourceEffects:{mask:{shape:'bezier',contours:[[]]}}}),/anchors/);
  assert.throws(()=>validateRecipe('photoEditor',{sourceEffects:{refine:{radius:NaN}}}),/radius/);
  // Import a saved PNG into another project, then verify alpha pixels and dependency relinking.
  const previousProject=project.id;
  project=await service.create({type:'photoEditor',filePath:file});
  await cutout('importChannel',{name:'Borrowed mask',filePath:channel.filePath});
  await cutout('loadChannel',{name:'Borrowed mask'});
  const imported=await render();
  assert.equal(imported[p(44,128)+3],255);assert.equal(imported[p(144,128)+3],0);
  const portable=path.join(dir,'portable-alpha.png');
  await fs.copyFile(channel.filePath,portable);
  const matteAsset=project.media.find(entry=>entry.uses.some(use=>use.kind==='alpha'));
  await change('relinkAsset',{assetId:matteAsset.id,filePath:portable});
  assert.equal(project.recipe.alphaChannels[0].filePath,portable);
  assert.equal(project.recipe.sourceEffects.mask.filePath,portable);
  await change('save');assert.deepEqual((await service.open(project.id)).recipe,project.recipe);
  assert.equal((await service.open(previousProject)).recipe.alphaChannels[0].filePath,channel.filePath);
  if(process.env.HUB_TEST_SUBJECT_IMAGE){
    project=await service.create({type:'photoEditor',filePath:process.env.HUB_TEST_SUBJECT_IMAGE});
    await cutout('subject',{method:'ai'});
    assert.equal(project.cutoutMethod,'U-2-Net (CPU)');
    const matte=await readPlane(project.recipe.sourceEffects.mask.filePath,dir,true);
    assert(matte.pixels.some(v=>v>220)&&matte.pixels.some(v=>v<25));
    const report=await service.analyze({projectId:project.id,revision:project.revision});
    assert(report.visible>0&&report.visible<=report.width*report.height);
    console.log('Local CPU U-2-Net produced a usable mask on the supplied photograph.',matte.width,matte.height);
  }
  console.log('Passed boxed subject, connected wand, translucent edge and spill, black/white composites, path hole, placed layer, alpha save/load, project reopen, undo and lock checks.');
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-cutout-'));try{await verify(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e);process.exitCode=1;});
