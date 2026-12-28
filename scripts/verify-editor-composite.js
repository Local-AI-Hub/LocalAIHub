const assert=require('assert/strict');
const fs=require('fs-extra');
const os=require('os'),path=require('path');
const {randomUUID}=require('crypto');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {png}=require('../electron/services/photoCompositeService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {readPlane}=require('../electron/services/photoMatte');
const {promisify}=require('util');

async function verify(dir){
  const getPaths=()=>({projectsRoot:dir,tempRoot:dir});
  let api=createEditorProjectService(getPaths);
  const w=48,h=32;
  async function fixture(name,rgba){
    const buf=Buffer.alloc(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)buf.set(rgba(x,y),4*(w*y+x));
    const file=path.join(dir,name+'.png');await png(file,buf,w,h);return file;
  }
  const background=await fixture('paper',()=>[20,40,60,255]);
  const red=await fixture('red',()=>[200,40,20,255]);
  const blue=await fixture('blue',()=>[0,0,220,255]);
  const half=await fixture('shape',x=>[120,80,40,x<w/2?128:0]);
  // Compare the isolated RGBA plate path with the previous transparent
  // overlay on both transparent and opaque sources, including edge pixels.
  const {compose}=require('../electron/services/photoCompositeService');
  const {renderMediaEdit}=require('../electron/services/mediaEditorService');
  const control=(...args)=>renderMediaEdit(...args.slice(0,7));
  for(const filePath of [half,background]){
    const parts=[{...layer('rectangle',{opacity:.45,fill:'#172336'}),points:[[.02,.025],[.9,.92]]},
      {...layer('image',{filePath:half,opacity:.92}),points:[[.17,.25],[.8,.75]]}];
    const draw=async render=>(await compose(render,{kind:'image',filePath},{strokes:parts},w,h,dir)).pixels;
    assert.deepEqual(await draw(renderMediaEdit),await draw(control));
  }
  const create=(filePath,name)=>api.create({type:'photoEditor',filePath,name});
  function layer(shape,extra={}){return {id:randomUUID(),shape,width:.01,color:'#ffffff',points:[[0,0],[1,1]],...extra};}
  function update(doc,action,extra={}){
    const args={projectId:doc.id,revision:doc.revision,action,...extra};
    validateArguments('hub_editor_update',args);return api.change(args);
  }
  const edit=(doc,patch)=>update(doc,'edit',{recipe:{...doc.recipe,...patch}});
  async function image(doc){
    const out=await api.compositeView({projectId:doc.id,revision:doc.revision});
    const file=path.join(dir,'preview.png');await fs.writeFile(file,Buffer.from(out.url.split(',')[1],'base64'));
    return (await readPlane(file,dir)).pixels;
  }
  const at=(buf,x,y=16)=>Array.from(buf.subarray((y*w+x)*4,(y*w+x)*4+4));
  let child=await create(red,'Shared badge'),parent=await create(background,'Postcard');
  const left=layer('linked',{projectId:child.id,points:[[0,0],[.5,1]]});
  const right={...left,id:randomUUID(),points:[[.5,0],[1,1]]};
  parent=await edit(parent,{strokes:[left,right]});
  let px=await image(parent);assert.deepEqual(at(px,8),[200,40,20,255]);assert.deepEqual(at(px,36),at(px,8));
  child=await update(child,'relink',{filePath:blue});
  px=await image(parent);assert.deepEqual(at(px,8),[0,0,220,255]);assert.deepEqual(at(px,36),at(px,8));
  await assert.rejects(edit(child,{strokes:[layer('linked',{projectId:parent.id})]}),/contain itself/);
  const base=layer('image',{filePath:half,name:'Half-alpha base'});
  const ink=layer('image',{filePath:red,clipped:true,name:'Red ink'});
  const shape={shape:'rectangle',points:[[0,0],[.25,1]]};
  const adjust=layer('adjustment',{name:'Masked corrections',filters:[
    {type:'exposure',amount:-1,opacity:1,mask:shape},{type:'invert',amount:1,opacity:1,mask:shape}]});
  parent=await edit(parent,{strokes:[base,ink,adjust],selection:shape});
  px=await image(parent);
  assert.deepEqual(at(px,36),[20,40,60,255]);assert.deepEqual(at(px,18),[110,40,40,255]);
  assert.deepEqual(at(px,6),[200,235,235,255]); // invert after half exposure
  const selected=await api.captureFilterMask({projectId:parent.id,revision:parent.revision});
  adjust.filters.reverse();adjust.filters[0].mask=selected;
  parent=await edit(parent,{strokes:[base,ink,adjust]});
  px=await image(parent);assert.deepEqual(at(px,6),[73,108,108,255]);assert.deepEqual(at(px,18),[110,40,40,255]);
  assert(parent.media.some(a=>a.filePath===selected.filePath));
  parent=await update(parent,'undo');assert.deepEqual(at(await image(parent),6),[200,235,235,255]);
  parent=await update(parent,'redo');parent=await update(parent,'save');
  api=createEditorProjectService(getPaths);parent=await api.open(parent.id);assert.deepEqual(await image(parent),px);
  console.log('Verified linked project refresh, circular references, clipping, filter masks and history.');
  const archive=await update(parent,'exportOra');
  console.log('Wrote layered exchange archive.');
  const zip=await promisify(require('yauzl').open)(archive.filePath,{lazyEntries:true,autoClose:false});
  const entries=[];try{
    await new Promise((ok,fail)=>{zip.on('entry',e=>{entries.push(e);zip.readEntry();});zip.on('end',ok);zip.on('error',fail);zip.readEntry();});
    assert.equal(entries[0].fileName,'mimetype');assert.equal(entries[0].compressionMethod,0);
    for(const name of ['stack.xml','mergedimage.png','Thumbnails/thumbnail.png'])assert(entries.some(e=>e.fileName===name));
    const merged=path.join(dir,'merged.png'),stream=await promisify(zip.openReadStream.bind(zip))(entries.find(e=>e.fileName==='mergedimage.png'));
    await require('stream/promises').pipeline(stream,fs.createWriteStream(merged));
    assert.deepEqual((await readPlane(merged,dir)).pixels,px);
  }finally{zip.close();}
  console.log('Verified file structure and merged PNG pixels.');
  const imported=await create(archive.filePath,'Roundtrip');
  assert(imported.recipe.strokes.length>=2);assert.deepEqual(await image(imported),px);
  // A separately authored, conventional stack with offsets, z-order, hidden
  // content and opacity. It has no Hub-specific metadata or Source layer.
  const external=path.join(dir,'artist.ora');
  const zipOut=require('archiver')('zip'),done=require('stream/promises').pipeline(zipOut,fs.createWriteStream(external));
  zipOut.append('image/openraster',{name:'mimetype',store:true});
  zipOut.append('<image version="0.0.3" w="48" h="32"><stack><layer name="Hidden blue" visibility="hidden" src="data/blue.png"/><layer name="Papier &amp; encre" opacity="0.5" x="-24" y="4" src="data/red.png"/><layer name="Paper" src="data/paper.png"/></stack></image>',{name:'stack.xml'});
  for(const f of [blue,red,background])zipOut.file(f,{name:'data/'+path.basename(f)});
  await Promise.all([zipOut.finalize(),done]);
  const artist=await create(external);assert.equal(artist.recipe.strokes[1].name,'Papier & encre');
  let importedPixels=await image(artist);assert.deepEqual(at(importedPixels,12),[110,40,40,255]);
  assert.deepEqual(at(importedPixels,30),[20,40,60,255]);assert.deepEqual(at(importedPixels,12,1),[20,40,60,255]);
  const invisible=await edit(parent,{strokes:[{...base,hidden:true},ink]});
  assert.deepEqual(at(await image(invisible),18),[20,40,60,255]);
  parent=await update(invisible,'undo');
  const replacement=await update(parent,'makeLinked',{layerIds:[base.id,ink.id],name:'Reusable stamp'});
  assert.equal(replacement.recipe.strokes[0].shape,'linked');assert.deepEqual(await image(replacement),px);
  assert.deepEqual((await update(replacement,'undo')).recipe,parent.recipe);
  console.log('Passed shared instances, child revision refresh, circular links, clipping alpha, stacked masked adjustments, reorder, undo/redo, save/reopen, shared conversion and layered OpenRaster pixel round trip.');
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-composite-'));try{await verify(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e);process.exitCode=1;});
