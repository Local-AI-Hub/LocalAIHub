const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('assert/strict');
const {execFileSync}=require('child_process');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const camera=require('../electron/services/cameraPhoto');
const {colorDir}=require('../electron/services/photoProof');
const {resolveFfmpegPath}=require('../electron/services/mediaCompositionService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {effects,processBand}=require('../electron/shared/layerEffects.cjs');
const {readPlane}=require('../electron/services/photoMatte');
const ff=(...args)=>execFileSync(resolveFfmpegPath(),['-v','error',...args]);
const ramp=[[0,0],[1,1]],reverse=[[0,1],[1,0]],half=[[0,0],[1,.5]];
async function verify(dir){
  const paths={configRoot:dir,tempRoot:dir,projectsRoot:dir};
  const raw=path.join(dir,'camera file.NEF'),source=path.join(dir,'base.png'),xmp=raw+'.xmp';
  const bin=path.join(dir,'test app','bin');
  await fs.outputFile(path.join(bin,'darktable.exe'),'fixture');
  await assert.rejects(camera.discover(paths,bin),/Install/);
  await fs.outputFile(path.join(bin,'darktable-cli.exe'),'fixture');
  await camera.discover(paths,path.dirname(bin));
  assert.equal((await camera.discover(paths)).bin,bin);
  const settings=[];
  const history=text=>'<rdf:Description xmlns:rdf="urn:rdf" xmlns:darktable="urn:darktable" darktable:history_end="'+text+'"/>';
  const mock={async run(cli,args,{cwd}){
    assert.equal(cli,path.join(bin,'darktable-cli.exe'));
    assert.notEqual(args[0],raw);
    assert.equal(await fs.readFile(args[0],'utf8'),'mock raw');
    assert(args.includes('plugins/imageio/format/tiff/bpp=16'));
    assert(args.includes('sRGB'));
    const supplied=args[1].endsWith('.xmp');
    const output=args[supplied?2:1];
    assert(!output.includes('\\'));
    assert.equal(path.normalize(output),path.join(cwd,'master.tif'));
    assert.notEqual(cwd,bin);
    settings.push(supplied?await fs.readFile(args[1],'utf8'):null);
    ff('-f','rawvideo','-pix_fmt','rgb48le','-video_size','1024x8','-i',path.join(dir,'pixels'),'-frames:v','1',args[supplied?2:1]);
  }};
  const api=createEditorProjectService(()=>paths,undefined,mock);
  function update(doc,action,extra={}){
    const args={projectId:doc.id,revision:doc.revision,action,...extra};
    validateArguments('hub_editor_update',args);
    return api.change(args);
  }
  const rawPixels=Buffer.alloc(1024*8*6);
  for(let i=0;i<1024*8*3;i++)rawPixels.writeUInt16LE((Math.floor(i/3)%1024)*64,i*2);
  await fs.writeFile(path.join(dir,'pixels'),rawPixels);
  ff('-f','lavfi','-i','color=blue:s=1024x8,format=rgb24','-frames:v','1',source);
  await fs.writeFile(raw,'mock raw');await fs.writeFile(xmp,history('first'));
  let doc=await api.create({type:'photoEditor',filePath:source});
  doc=await update(doc,'developRaw',{filePath:raw});
  const first=doc.cameraVersions[0],layer=doc.recipe.strokes[0];
  const layout={x:4,y:2,width:100,height:6,anchorX:0,anchorY:0};
  const fx={channels:{red:reverse,green:ramp,blue:half}};
  doc=await update(doc,'edit',{recipe:{...doc.recipe,strokes:[{...layer,layout,effects:fx}]}});
  await fs.writeFile(xmp,history('second'));
  doc=await update(doc,'developRaw',{versionId:first.id});
  doc=await update(doc,'developRaw',{versionId:first.id,useCurrent:true});
  assert.deepEqual(settings,[history('first'),history('first'),history('second')]);
  const last=doc.cameraVersions.at(-1);
  assert.notEqual(last.filePath,first.filePath);
  assert.equal(await fs.readFile(raw,'utf8'),'mock raw');
  assert.equal(await fs.readFile(first.sidecarPath,'utf8'),history('first'));
  assert(await fs.pathExists(first.masterPath));
  doc=await update(doc,'save');doc=await api.open(doc.id);
  assert.equal(doc.recipe.strokes[0].id,layer.id);
  assert.deepEqual(doc.recipe.strokes[0].layout,layout);
  assert.deepEqual(doc.recipe.strokes[0].effects,fx);
  doc=await update(doc,'useCameraVersion',{versionId:first.id});
  assert.equal(doc.recipe.strokes[0].filePath,first.filePath);
  doc=await update(doc,'undo');assert.equal(doc.recipe.strokes[0].filePath,last.filePath);
  doc=await update(doc,'redo');
  doc=await update(doc,'edit',{recipe:{...doc.recipe,strokes:[{...doc.recipe.strokes[0],locked:true}]}});
  await assert.rejects(update(doc,'developRaw',{versionId:first.id}),/Unlock/);
  await assert.rejects(update({...doc,revision:1},'developRaw',{versionId:first.id}),/revision/);
  await assert.rejects(camera.develop(paths,{original:raw},{},null,null,{discover:async()=>null}),/Store/);
  let blank=await api.create({type:'photoEditor'});
  blank=await update(blank,'developRaw',{filePath:raw});
  assert.equal(blank.asset.filePath,blank.cameraVersions[0].filePath);
  assert(!blank.blankCanvas);
  const collected=await api.change({action:'packageProject',projectId:blank.id,revision:blank.revision,folderPath:dir});
  const imported=await api.create({type:'photoEditor',packageFolder:collected.folderPath});
  const versionCopy=imported.cameraVersions[0];
  for(const k of ['original','filePath','masterPath','sidecarPath']){
    assert.notEqual(versionCopy[k],blank.cameraVersions[0][k]);
    assert.deepEqual(await fs.readFile(versionCopy[k]),await fs.readFile(blank.cameraVersions[0][k]));
  }
  console.log('Portable RAW, XMP, master and derivative passed.');
  const work=path.join(dir,'editor-assets','camera');
  const before=await fs.readdir(work);
  const project=await api.create({type:'photoEditor',filePath:source});
  const version=project.revision;
  await fs.writeFile(xmp,'<broken>');
  await assert.rejects(update(project,'developRaw',{filePath:raw}),/XMP/);
  await fs.writeFile(xmp,history('second'));
  const badDepth=createEditorProjectService(()=>paths,undefined,{run:async(_,args)=>{
    ff('-i',source,'-pix_fmt','rgb24',args[2]);
  }});
  const job={projectId:project.id,revision:version,action:'developRaw',filePath:raw};
  await assert.rejects(badDepth.change(job),/16-bit/);
  const cancel=createEditorProjectService(()=>paths,undefined,{run:async()=>{
    await cancel.handoffStatus({projectId:project.id,cancel:true});
  }});
  await assert.rejects(cancel.change(job),/canceled/);
  assert.deepEqual(await fs.readdir(work),before);
  assert.equal((await api.open(project.id)).revision,version);
  console.log('Canceled, malformed XMP and low-depth jobs left no version or project change.');
  console.log('Simulated CLI passed discovery, spaces, saved XMP, latest XMP, version restore, undo/redo, source and layer placement, locks and stale revisions.');
  assert.throws(()=>effects({channels:{red:[[1,0],[0,1]]}}),/curve/);
  for(const max of [255,65535]){
    const band=max===255?new Uint8Array([0,55,100,255]):new Uint16Array([0,55,100,65535]);
    processBand(band,1,1,0,effects(fx),max);
    assert.deepEqual(Array.from(band),[max,55,50,max]);
  }
  blank=await update(blank,'edit',{recipe:{...blank.recipe,sourceEffects:fx}});
  const master=await update(blank,'exportTiff');
  const data=ff('-i',master.filePath,'-pix_fmt','rgb48le','-f','rawvideo','-');
  for(let c=0;c<3;c++){
    const values=Array.from({length:1024},(_,x)=>data.readUInt16LE(6*x+2*c));
    assert(new Set(values).size>1000);
    assert(Math.abs(values[500]-[33535,32000,16000][c])<8);
  }
  console.log('Independent RGB curves and high-precision master passed.');
  const profile=path.join(colorDir(),'RSWOP.icm');
  await assert.rejects(update(blank,'proofCmyk',{filePath:path.join(dir,'missing.icc')}),/printer profile/);
  await assert.rejects(update(blank,'proofCmyk',{filePath:path.join(colorDir(),'sRGB Color Space Profile.icm')}),/CMYK/);
  if(await fs.pathExists(profile)){
    const p=await api.create({type:'photoEditor',filePath:source});
    const proof=await update(p,'proofCmyk',{filePath:profile});
    assert(proof.name && !proof.name.includes('\0'));
    const pixel=(await readPlane(proof.filePath,dir)).pixels;
    // LittleCMS relative colorimetric blue via Windows RSWOP, sRGB -> CMYK -> sRGB
    for(const [i,v] of [46,73,123].entries())assert(Math.abs(pixel[i]-v)<=9,pixel.slice(0,3).toString('hex'));
    const flagged=await update(p,'proofCmyk',{filePath:profile,warn:true});
    assert.deepEqual([...(await readPlane(flagged.filePath,dir)).pixels.slice(0,3)],[255,0,255]);
    console.log('Windows ICC proof and shift warning passed.');
  }else console.log('No RSWOP.icm here. Skipped reference proof.');
}
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'Hub camera test '));
  try{await verify(dir);}finally{await fs.remove(dir);}
})().catch(e=>{console.error(e);process.exitCode=1;});
