const photoLimits=require('../shared/photoLimits.cjs');
const path = require('path');
const fs = require('fs-extra');
const { randomUUID } = require('crypto');
const { pathToFileURL } = require('url');
const { getAppPaths } = require('./configService');
const { assertNoReparsePointTraversal } = require('./pathSafetyService');
const { validateRecipe } = require('../shared/mediaEdits.cjs');
const { renderMediaEdit, previewEditor } = require('./mediaEditorService');

const assets=require('./editorAssets');
const operations=require('../shared/editorOperations.cjs');
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const image = new Set(['.png','.jpg','.jpeg','.webp','.bmp','.gif','.tif','.tiff','.avif']);
const video = new Set(['.mxf','.mp4','.mov','.mkv','.webm','.avi','.m4v','.wmv','.mpg','.mpeg']);
function sourceInfo(file, type) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /^[/\\]{2}/.test(file)) throw new Error('Choose a local media file.');
  const ext = path.extname(file).toLowerCase();
  const kind = image.has(ext) ? 'image' : video.has(ext) ? 'video' : '';
  if (!kind || (type === 'photoEditor' && kind !== 'image')) throw new Error('Choose a supported source for this editor.');
  return { filePath: path.normalize(file), kind };
}
function title(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new Error('Enter a project name of up to 200 characters.');
  return name.trim();
}
async function exists(file) {
  try { return (await fs.stat(file)).isFile(); }
  catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false; throw error; }
}
function checkedRecipe(type, value) {
  const recipe = validateRecipe(type, value);
  if (type === 'photoEditor') {
    const used = new Set();
    recipe.strokes.forEach((stroke, index) => {
      const id = value?.strokes?.[index]?.id || randomUUID();
      if (!uuid.test(id) || used.has(id)) throw new Error('Each drawing layer needs a unique ID. Omit the ID for new layers.');
      used.add(id);
      stroke.id = id;
    });
  }
  return recipe;
}
function recipeOf(doc) {
  if (doc.timelineRecipe) return {...doc.timelineRecipe,timeline:doc.sequence};
  if (doc.type === 'sceneEditor') return doc.sequence.tracks[0].clips[0].recipe;
  return { ...doc.layout, crop: doc.crop, strokes: doc.layers.slice(1).map(({kind, ...stroke}) => stroke) };
}
function edit(doc, recipe) {
  const checked = checkedRecipe(doc.type, recipe);
  if (doc.type === 'photoEditor') {
    const {crop,strokes,...layout}=checked;
    doc.layout=layout;
    doc.crop = crop;
    doc.layers = [doc.layers[0], ...checked.strokes.map(s => ({kind:'stroke', ...s}))];
  } else if(checked.timeline){
    const {timeline,...base}=checked;
    doc.timelineRecipe=base;
    doc.sequence=timeline;
    assets.normalizedBin(doc);
  } else {
    if(doc.timelineRecipe)throw Error('Keep the timeline when editing a multi-track project.');
    doc.sequence.tracks[0].clips[0].recipe = checked;
  }
}
function emptyDocument(type, name, source, recipe) {
  const asset = {id:randomUUID(), ...source};
  const doc = {type, name:title(name), asset};
  if (type === 'photoEditor') doc.layers = [{id:randomUUID(), kind:'image', assetId:asset.id}];
  else doc.sequence = {id:randomUUID(), tracks:[{id:randomUUID(), kind:'visual', clips:[{id:randomUUID(),assetId:asset.id}]}]};
  edit(doc, recipe);
  return doc;
}
function remember(stack, document) {
  stack.push(document);
  while (stack.length > 32 || (stack.length > 1 && JSON.stringify(stack).length > 8000000)) stack.shift();
}

function createEditorProjectService(paths = getAppPaths, resolveRepairTool=id=>require('./toolStateService').getResolvedToolState(id),cameraDeps) {
  const pristine=new Map();
  if (paths === getAppPaths) require('./storageReferences').onMigration(rewrite => {
    for (const draft of pristine.values()) rewrite(draft);
  });
  const composite=require('./photoCompositeService');
  async function resolved(id,signal){
    return require('./editorNested').resolve(await read(id),read,paths().tempRoot,signal);
  }
  async function linked(id){
    const p=await read(id);
    return {id,type:p.working.type,name:p.working.name,asset:p.working.asset,recipe:recipeOf(p.working),revision:p.revision};
  }
  async function importOra(file){
    if(!path.isAbsolute(file)||file.startsWith('\\\\'))throw Error('Choose a local OpenRaster file.');
    const dir=path.join(paths().projectsRoot,'editor-assets','openraster',randomUUID());
    await assertNoReparsePointTraversal(paths().projectsRoot,dir);
    await fs.ensureDir(dir);
    const created=[];
    try{
      const documents=await (/\.ps[db]$/i.test(file)?require('./photoshopReader').readPhotoshop(file,dir):require('./openRaster').readOra(file,dir));
      let project;
      for(const item of documents){
        const doc=emptyDocument('photoEditor',item.name,sourceInfo(item.source,'photoEditor'),item.recipe);
        if(item.warnings?.length)doc.importWarnings=item.warnings;
        created.push(await fileFor(item.id));
        project=await fresh(doc,'',false,item.id);
      }
      return project;
    }catch(e){for(const f of created)await fs.remove(f);await fs.remove(dir);throw e;}
  }
  const previewJobs=new Map(),windows=new Map();
  async function photoDependencies(doc){
    const revisions=new Map([[doc.id,doc.revision]]),files=new Set([doc.asset.filePath]);
    function collect(obj){
      if(!obj||typeof obj!=='object')return;
      if(obj.filePath)files.add(obj.filePath);
      for(const v of Object.values(obj))if(typeof v==='object')collect(v);
    }
    async function visit(recipe){
      collect(recipe.sourceEffects);collect(recipe.sourceFilters);collect(recipe.groupEffects);
      for(const s of recipe.strokes)if(!s.hidden)collect(s);
      for(const s of recipe.strokes.filter(s=>s.shape==='linked'&&!s.hidden)){
        if(revisions.has(s.projectId))continue;
        const child=await linked(s.projectId);files.add(child.asset.filePath);revisions.set(child.id,child.revision);await visit(child.recipe);
      }
    }
    await visit(doc.recipe);
    const dependencies=[doc.id,[...revisions].slice(1),await Promise.all([...files].map(require('./editorSegments').stamp))];
    return dependencies;
  }
  async function compositeView(args){
    if(args.progressOnly){
      const current=previewJobs.get(args.projectId);
      return current?.revision===args.revision?current.progress||{}:{};
    }
    const doc=await linked(args.projectId);
    if(doc.type!=='photoEditor')throw Error('Choose a photo project.');
    if(args.revision!==doc.revision)throw Error('The project changed. Reload its latest revision.');
    const dependencies=await photoDependencies(doc);
    if((await read(doc.id)).revision!==doc.revision)throw Error('The photo changed during preview.');
    const version=require('./photoTiles').hash([dependencies,doc.revision]);
    if(args.version===version)return {version};
    await fs.ensureDir(paths().tempRoot);
    const dir=await fs.mkdtemp(path.join(paths().tempRoot,'composite-preview-'));
    const controller=new AbortController();
    const old=previewJobs.get(doc.id);
    if(old&&old.revision<=doc.revision)old.controller.abort();
    if(old?.revision>doc.revision){await fs.remove(dir);throw Error('A newer preview is already running.');}
    const job={revision:doc.revision,controller,dependencies};
    previewJobs.set(doc.id,job);
    try{
      let last=Date.now();
      const preview={dependencies,reused:0,async progress(i,total,base,w,h,working){
        controller.signal.throwIfAborted();
        if(!i||Date.now()-last<1800)return;
        last=Date.now();
        const scale=Math.min(1,640/Math.max(w,h)),dw=Math.max(1,Math.round(w*scale)),dh=Math.max(1,Math.round(h*scale));
        const small=working?new Uint16Array(dw*dh*4):Buffer.alloc(dw*dh*4);
        for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
          const at=4*(Math.floor(y*h/dh)*w+Math.floor(x*w/dw));
          small.set(base.subarray(at,at+4),4*(y*dw+x));
        }
        if(working)require('./photoICC').convert(small,working,'srgb');
        const file=path.join(dir,'partial-'+i+'.png');
        await composite.png(file,working?Buffer.from(small.map(v=>Math.round(v/257))):small,dw,dh,controller.signal);
        job.progress={completed:i,total,url:'data:image/png;base64,'+(await fs.readFile(file)).toString('base64')};
      }};
      const result=await renderMediaEdit('photoEditor',doc.asset,{...doc.recipe,crop:{x:0,y:0,width:1,height:1},imageSize:undefined,canvasSize:undefined,delivery:undefined},dir,controller.signal,undefined,{cache:new Map(),parents:[],dir,storage:{bytes:0},preview});
      controller.signal.throwIfAborted();
      return {version,reusedPlates:preview.reused,url:await photoThumbnail({url:pathToFileURL(result.destinationPath).href})};
    }finally{
      if(previewJobs.get(doc.id)?.controller===controller)previewJobs.delete(doc.id);
      await fs.remove(dir);
    }
  }
  async function captureFilterMask(args){
    const doc=await linked(args.projectId);
    if(doc.type!=='photoEditor'||doc.revision!==args.revision)throw Error('Choose a selection on the current photo revision.');
    const storage=paths(),root=path.join(storage.projectsRoot,'editor-assets','alpha');
    await assertNoReparsePointTraversal(storage.projectsRoot,root);
    await fs.ensureDir(root);await fs.ensureDir(storage.tempRoot);
    const dir=await fs.mkdtemp(path.join(storage.tempRoot,'filter-mask-'));
    try{
      const size=await require('./mediaCompositionService').probeVideoFile(doc.asset.filePath);
      const [width,height]=size.rotated?[size.height,size.width]:[size.width,size.height];
      if(!photoLimits.fits(width,height))throw Error('Use a photo of up to 50.3 megapixels for a filter mask.');
      const mask=await require('./photoRepairService').selectionMask(doc,doc.recipe,{width,height,pixels:{length:width*height*4}},dir);
      const hash=require('crypto').createHash('sha256').update(width+'x'+height+'\n').update(mask).digest('hex');
      const target=path.join(root,hash+'.png');
      if(!await fs.pathExists(target)){
        const tmp=path.join(root,randomUUID()+'.png');
        try{await require('./photoMatte').writeMatte(tmp,mask,width,height,dir);await fs.rename(tmp,target);}
        finally{await fs.remove(tmp);}
      }
      return {shape:'matte',filePath:target};
    }finally{await fs.remove(dir);}
  }
  async function makeLinked(args){
    const doc=await linked(args.projectId);
    if(doc.type!=='photoEditor'||doc.revision!==args.revision)throw Error('Choose layers in the current photo revision.');
    const all=doc.recipe.strokes,ids=new Set(args.layerIds),layers=all.filter(s=>ids.has(s.id));
    const start=all.indexOf(layers[0]);
    if(!layers.length||ids.size!==layers.length||layers.some((s,i)=>s.locked||s!==all[start+i]))
      throw Error('Choose adjacent unlocked layers to make a shared document.');
    if(layers[0].clipped||layers.some(s=>!doc.recipe.groupEffects?.[s.groupId]&&(s.atop||(!s.clipped&&(s.shape==='adjustment'||s.effects?.blend&&s.effects.blend!=='normal')))))
      throw Error('Include a normal base and layers that can render independently of the backdrop.');
    if(all[start+layers.length]?.clipped)throw Error('Include the entire clipping stack in the shared document.');
    const id=randomUUID(),name=title(args.name||layers[0].name||'Shared photo');
    for(const key of Object.keys(doc.recipe.groupEffects||{})){
      const member=s=>require('../shared/photoGroups.cjs').ancestry(s,doc.recipe.groupEffects).includes(key);
      if(layers.some(member)&&(all.some(s=>member(s)&&!ids.has(s.id))||!['normal',undefined].includes(doc.recipe.groupEffects[key].blend)))
        throw Error('Include complete isolated groups with normal blending when creating a linked document.');
    }
    const child=emptyDocument('photoEditor',name,sourceInfo(doc.asset.filePath,'photoEditor'),{sourceOpacity:0,strokes:layers,depth16:doc.recipe.depth16,groupEffects:doc.recipe.groupEffects});
    const replacement={id:randomUUID(),shape:'linked',projectId:id,name,color:'#ffffff',width:.01,points:[[0,0],[1,1]]};
    try{
      await fresh(child,'',false,id);
      const recipe={...doc.recipe,strokes:[...all.slice(0,start),replacement,...all.slice(start+layers.length)]};
      const result=await change({...args,action:'edit',recipe});
      return {...result,affectedIds:[replacement.id]};
    }catch(e){await fs.remove(await fileFor(id));throw e;}
  }
  const handoff=require('./photoHandoff');
  let job;
  function handoffStatus({projectId,cancel}){
    if(!job||job.projectId!==projectId)return {message:''};
    if(cancel)job.controller.abort();
    return {message:job.message};
  }
  const videoHandoff=require('./videoHandoff');
  async function exportVideo(args,parent){
    if(job)throw Error('Wait for the current export to finish.');
    if(!Object.hasOwn(videoHandoff.formats,args.action))throw Error('Select a video handoff format.');
    const controller=new AbortController(),signal=controller.signal;
    job={projectId:args.projectId,controller,message:'Checking the video timeline'};
    try{
      const p=['exportOtio','exportPortableOtio'].includes(args.action)?await read(args.projectId):await resolved(args.projectId,signal),doc=p.working;
      if(p.revision!==args.revision||doc.type!=='sceneEditor'||!doc.timelineRecipe)
        throw Error('Open the current video timeline before exporting.');
      const recipe=checkedRecipe(doc.type,recipeOf(doc));
      await assets.requireDependencies(doc);
      const {projectsRoot}=paths(),root=parent||path.join(projectsRoot,'editor-assets','exchange');
      if(!parent){
        await assertNoReparsePointTraversal(projectsRoot,root);
        await fs.ensureDir(root);
      }
      if(args.openInAudacity&&args.action==='exportRepairCopy'&&!await require('./audacity').discover(paths()))
        throw Error(require('./audacity').missing);
      const result=await videoHandoff.deliver({child:async id=>(await read(id)).working,asset:doc.asset,recipe,name:doc.name,revision:p.revision,
        clipId:args.clipId,repairRange:args.repairRange,format:videoHandoff.formats[args.action],root,signal,progress:message=>{job.message=message;},
        check:async()=>{if((await read(p.id)).revision!==p.revision)throw Error('The timeline changed. Reload before exporting again.');}});
      if(args.openInAudacity&&args.action==='exportRepairCopy')await require('./audacity').launch(paths(),result.filePath);
      return result;
    }catch(e){
      if(signal.aborted)throw Error('Video export canceled.');
      if(e.code==='ENOSPC')throw Error('Free disk space before exporting this master.');
      if(e.code==='ENOENT')throw Error('Check the destination and relink missing timeline media.');
      if(e.code==='EPERM'||e.code==='EACCES')throw Error('Choose a writable export folder.');
      throw e;
    }finally{job=null;}
  }
  async function exportDocument(args,chosenPath){
    if(job)throw Error('Wait for the current photo handoff to finish.');
    if(!Object.hasOwn(handoff.formats,args.action))throw Error('Select a photo handoff format.');
    const format=handoff.formats[args.action],controller=new AbortController(),signal=controller.signal;
    job={projectId:args.projectId,controller,message:'Checking document'};
    const progress=message=>{job.message=message;};
    let dir,tmp;
    try{
      const doc=await linked(args.projectId);
      if(doc.type!=='photoEditor'||doc.revision!==args.revision)throw Error('Open the current photo revision before exporting.');
      doc.recipe=validateRecipe(doc.type,doc.recipe);
      const storage=paths(),area=path.join(storage.projectsRoot,'editor-assets','exchange');
      if(!chosenPath){await assertNoReparsePointTraversal(storage.projectsRoot,area);await fs.ensureDir(area);}
      const dest=chosenPath||path.join(area,doc.id+'-'+randomUUID()+'.'+format);
      if(await exists(dest))throw Error('Choose a new file name to keep the original intact.');
      const [w,h]=await handoff.dimensions(doc.asset.filePath);
      await fs.ensureDir(storage.tempRoot);
      dir=await fs.mkdtemp(path.join(storage.tempRoot,'photo-handoff-'));
      tmp=dest+'.'+randomUUID()+'.tmp';
      let note=handoff.layeredWarning;
      if(format==='psd'||format==='psb'){
        if(doc.recipe.depth16){
          if(!doc.recipe.depth16.photoshop16)throw Error('Enable 16-bit Photoshop raster copies in Export. The legacy writer is 8-bit.');
          note='16-bit working ICC raster copy. '+note;
        }
        await require('./photoshopWriter').writePhotoshop(doc,dir,tmp,w,h,format==='psb',signal,progress);
      }else note=await handoff.master(doc,dir,tmp,w,h,format,signal,progress,args.allow8Bit===true);
      signal.throwIfAborted();
      if((await linked(doc.id)).revision!==doc.revision)throw Error('The photo changed during export. Reload and try again.');
      await fs.rename(tmp,dest);
      return {filePath:dest,revision:doc.revision,note};
    }catch(e){
      if(signal.aborted)throw Error('Photo export canceled.');
      if(e.code==='ENOSPC')throw Error('Free disk space for the photo and temporary files.');
      if(e.code==='ENOENT')throw Error('Relink missing images and check the destination folder.');
      throw e;
    }finally{
      job=null;
      await Promise.all([dir&&fs.remove(dir),tmp&&fs.remove(tmp)]);
    }
  }
  async function exportOra(args,chosenPath){
    const doc=await linked(args.projectId);
    if(doc.type!=='photoEditor'||doc.revision!==args.revision)throw Error('Open the current photo revision before exporting a layered document.');
    const storage=paths(),area=path.join(storage.projectsRoot,'editor-assets','exchange');
    if(!chosenPath){await assertNoReparsePointTraversal(storage.projectsRoot,area);await fs.ensureDir(area);}
    const dest=chosenPath||path.join(area,doc.id+'-'+randomUUID()+'.ora');
    await fs.ensureDir(storage.tempRoot);
    const dir=await fs.mkdtemp(path.join(storage.tempRoot,'ora-export-')),tmp=dest+'.'+randomUUID()+'.tmp';
    try{
      await require('./openRaster').writeOra(doc,dir,tmp);await fs.rename(tmp,dest);
      return {filePath:dest,revision:doc.revision,note:'OpenRaster uses working-space raster plates. Masks, links, styles and adjusted groups are baked. Keep the native project.'};
    }finally{await fs.remove(dir);await fs.remove(tmp);}
  }
  const root = () => path.join(paths().projectsRoot, 'editors');
  let queue = Promise.resolve();
  function serialize(fn) {
    const task = queue.then(fn);
    queue = task.catch(() => {});
    return task;
  }
  async function fileFor(id) {
    if (!uuid.test(id)) throw new Error('Choose a valid editor project ID.');
    const target = path.join(root(),id+'.json');
    await assertNoReparsePointTraversal(paths().projectsRoot,target);
    return target;
  }
  async function write(p) {
    for(const jobs of [previewJobs,asyncPhotos,windows]){
      const job=jobs.get(p.id);
      if(job&&job.revision<p.revision){job.controller.abort();jobs.delete(p.id);}
      for(const [id,active] of jobs)if(active.dependencies?.[1]?.some(([child,rev])=>child===p.id&&rev<p.revision)){
        active.controller.abort();jobs.delete(id);
      }
    }
    const target = await fileFor(p.id);
    await fs.ensureDir(root());
    const tmp = target+'.'+randomUUID()+'.tmp';
    try {
      await fs.writeJson(tmp,p,{flag:'wx'});
      await fs.rename(tmp,target);
      pristine.delete(p.id);
    } finally { await fs.remove(tmp); }
  }
  async function read(id) {
    if(pristine.has(id))return structuredClone(pristine.get(id));
    const file = await fileFor(id);
    if (!await exists(file)) throw new Error('That editor project could not be found.');
    const p = await fs.readJson(file).catch(() => null);
    const validDoc = doc => typeof doc?.asset?.filePath === 'string' && doc.asset.filePath &&
      (doc.type==='photoEditor' ? Array.isArray(doc.layers) && doc.layers.length :
        doc.type==='sceneEditor' && Array.isArray(doc.sequence?.tracks) && doc.sequence.tracks.length);
    if (!p || !validDoc(p.working) || !validDoc(p.saved) ||
        p.working.type!==p.saved.type || typeof p.working.name !== 'string' ||
        typeof p.updatedAt !== 'string' || !Array.isArray(p.undo) || !Array.isArray(p.redo))
      throw Error('Cannot read this editor project. Check permissions or restore the project JSON from backup.');
    if (p.version !== 1 || p.id !== id) throw new Error('This editor project uses an unsupported format.');
    // Older projects could store a different clip ID for an explicit path to
    // the project source. Resolve both snapshots before comparing dirty state.
    if(p.working.timelineRecipe)assets.normalizedBin(p.working);
    if(p.saved.timelineRecipe)assets.normalizedBin(p.saved);
    return p;
  }
  async function view(p) {
    const doc = p.working;
    const media=await assets.inspect(doc);
    return {id:p.id,version:p.version,revision:p.revision,updatedAt:p.updatedAt,draft:!!p.draft, ...doc,
      media,...(doc.smartBins?{binMatches:assets.matches(doc,media)}:{}),missingDependencies:media.filter(a=>a.missing&&a.uses.length).map(a=>a.id),recipe:recipeOf(doc), fileUrl:pathToFileURL(doc.asset.filePath).href, missingSource:media.some(a=>a.id===doc.asset.id&&a.missing),missing:media.some(a=>a.missing&&a.uses.length),
      dirty:JSON.stringify(doc)!==JSON.stringify(p.saved),canUndo:!!p.undo.length,canRedo:!!p.redo.length};
  }
  async function fresh(doc, folder, draft=false,id=randomUUID()) {
    const p = {version:1,id,revision:1,updatedAt:new Date().toISOString(),folder:folder || '',
      working:doc,saved:structuredClone(doc),undo:[],redo:[]};
    if(doc.type==='photoEditor')await composite.checkLinks(recipeOf(doc),[id]);
    if(doc.timelineRecipe)await require('./editorCompound').checkLinks(doc.sequence,id,read);
    if(draft){p.draft=true;pristine.set(p.id,p);}else await write(p);
    return view(p);
  }
  async function create(args) {
    let {type,filePath,recipe,name} = args;
    if(type==='sceneEditor'&&typeof filePath==='string'&&/\.otio$/i.test(filePath)){
      const imported=await require('./editorOtioImport').read(filePath,args.mediaRoot);
      const doc=emptyDocument(type,name||path.parse(filePath).name,sourceInfo(imported.source,type),imported.recipe);
      doc.importWarnings=imported.warnings;
      const created=[];
      try{
        for(const child of imported.children){
          const d=emptyDocument(type,child.name,sourceInfo(child.source,type),child.recipe);
          await fresh(d,'',false,child.id);created.push(child.id);
        }
        return await fresh(doc,'');
      }catch(e){for(const id of created)await fs.remove(await fileFor(id));throw e;}
    }
    if(args.packageFolder)return require('./editorPackage').restore(args.packageFolder,type,paths().projectsRoot,{emptyDocument,sourceInfo,fresh,fileFor});
    if(type==='photoEditor'&&typeof filePath==='string'&&/\.(ora|psd|psb)$/i.test(filePath))return importOra(filePath);
    if(!filePath&&!args.outputId&&!args.reopen&&['photoEditor','sceneEditor'].includes(type)){
      const canvas=path.join(paths().projectsRoot,'editor-assets','canvas-1280x720.png');
      await assertNoReparsePointTraversal(paths().projectsRoot,canvas);
      if(!await exists(canvas)){
        await fs.ensureDir(path.dirname(canvas));
        const tmp=canvas+'.'+randomUUID()+'.tmp';
        try{await fs.copyFile(path.join(__dirname,'../resources/editor-canvas.png'),tmp);await fs.rename(tmp,canvas);}
        finally{await fs.remove(tmp);}
      }
      if(type==='sceneEditor'&&!recipe?.timeline)recipe={...recipe,timeline:{autoLength:true,id:randomUUID(),settings:{width:1280,height:720,fps:30},
        tracks:['visual','narration','music'].map(kind=>({id:randomUUID(),kind,clips:[]}))}};
      const doc=emptyDocument(type,name||'Untitled '+(type==='photoEditor'?'photo':'video'),sourceInfo(canvas,type),recipe);
      doc.blankCanvas=true;
      return fresh(doc,'',args.transient===true);
    }
    if (Boolean(filePath) === Boolean(args.outputId)) throw new Error('Choose one source file or one saved output.');
    if (args.reopen && !args.outputId) throw new Error('Select an edited output to reopen.');
    let folder = '';
    let allowMissing = false;
    if (args.outputId) {
      const outputs = await require('./pipelineOutputStoreService').listPipelineOutputs();
      const output = outputs.find(o => o.id === args.outputId);
      if (!output) throw new Error('That saved output could not be found.');
      let legacy = args.reopen && (output.artifact?.mediaEdit||output.artifact?.compositionExport?.editorEdit);
      const {hasBurnCaptions,burnedEdit}=require('./editorCaptionImport');
      if(args.reopen&&!legacy&&type==='sceneEditor'&&hasBurnCaptions(output.artifact?.subtitleBurn))legacy=await burnedEdit(output.artifact.subtitleBurn);
      if (legacy?.projectId && await exists(await fileFor(legacy.projectId))) return view(await read(legacy.projectId));
      if (legacy) { type = legacy.type; recipe = legacy.recipe; allowMissing = true; }
      filePath = legacy?.sourcePath || output.outputPath;
      folder = output.outputFolder;
    }
    if (!['photoEditor','sceneEditor'].includes(type)) throw new Error('Choose the Photo or Video workspace.');
    const source = sourceInfo(filePath,type);
    if (!allowMissing && !await exists(source.filePath)) throw new Error('The source file could not be found.');
    if(args.timelineWorkspace && type==='sceneEditor' && !recipe && !args.reopen){
      const defaults=require('../shared/mediaEdits.cjs').defaults.sceneEditor;
      const meta=source.kind==='video'?await require('./mediaCompositionService').probeVideoFile(filePath):null;
      // Matroska may report an approximate rational (e.g. 19001/317 for 60000/1001).
      const clock=require('../shared/editorClock.cjs');
      const nativeRate=clock.rates.find(rate=>Math.abs(rate-meta?.fps)<0.00001);
      const fps=nativeRate||30;
      const frames=meta?require('../shared/sourceFrames.cjs').sourceFrames(meta,fps):Math.max(1,Math.round(defaults.duration*fps));
      if(frames>clock.limit(fps))throw Error('Choose a source of up to two hours or import a shorter selection.');
      const clip={id:randomUUID(),filePath:null,inFrame:0,frames,start:defaults.start,end:meta?defaults.start:defaults.end};
      let settings;
      if(meta){
        const width=meta.rotated?meta.height:meta.width,height=meta.rotated?meta.width:meta.height;
        const scale=Math.min(1,4096/Math.max(width,height));
        settings={width:Math.max(2,2*Math.round(width*scale/2)),height:Math.max(2,2*Math.round(height*scale/2)),fps};
      }
      recipe={timeline:{id:randomUUID(),settings,tracks:['visual','narration','music'].map(kind=>({id:randomUUID(),kind,clips:kind==='visual'?[clip]:[]}))}};
    }
    return fresh(emptyDocument(type,name || path.parse(filePath).name.slice(0,200),source,recipe),folder);
  }
  async function photoTask(args,preview=false){
    if(job)throw Error('Wait for the current photo job or cancel it first.');
    const controller=new AbortController(),signal=controller.signal;
    job={projectId:args.projectId,controller,message:'Checking photo project'};
    const progress=message=>{job.message=message;};
    let version,committed=false;
    try{
      const p=await read(args.projectId),storage=paths();
      if(p.working.type!=='photoEditor'||args.revision!==p.revision)throw Error('Open the current photo project revision.');
      if(args.action==='proofCmyk'){
        progress('Rendering CMYK soft proof');
        const result=await require('./photoProof').proof({...p.working,recipe:recipeOf(p.working),revision:p.revision},args,storage,signal);
        signal.throwIfAborted();
        if(preview)return result;
        const filePath=path.join(storage.projectsRoot,'editor-assets','exchange',randomUUID()+'.png');
        await assertNoReparsePointTraversal(storage.projectsRoot,filePath);
        await fs.outputFile(filePath,Buffer.from(result.proof.split(',')[1],'base64'),{flag:'wx'});
        return {filePath,name:result.name,revision:p.revision,warn:result.warn};
      }
      const camera=require('./cameraPhoto');
      if(args.action==='useCameraVersion'){
        version=p.working.cameraVersions?.find(v=>v.id===args.versionId);
        if(!version||!await exists(version.filePath))throw Error('The saved derivative is missing. Develop the RAW again.');
        committed=true;
      }else{
        const plan=camera.plan(p.working,args);
        version=await camera.develop(storage,plan,args,signal,progress,cameraDeps);
      }
      return await serialize(async()=>{
        const latest=await read(p.id);
        if(latest.revision!==args.revision)throw Error('The project changed. Reload before developing again.');
        signal.throwIfAborted();
        const doc=latest.working,previous=structuredClone(doc),id=version.layerId;
        const layer=doc.layers.find(s=>s.id===id);
        if(layer?.locked)throw Error('Unlock this image before updating it.');
        if(layer===doc.layers[0]){
          doc.asset.filePath=version.filePath;
          delete doc.blankCanvas;
        }else{
          if(layer&&layer.shape!=='image')throw Error('Choose a placed image layer.');
          if(layer)layer.filePath=version.filePath;
          else doc.layers.push({kind:'stroke',id,shape:'image',filePath:version.filePath,points:[[0,0],[1,1]],
            name:path.basename(version.original).slice(0,200),color:'#ffffff',width:.01});
          edit(doc,recipeOf(doc));
        }
        if(!committed)(doc.cameraVersions??=[]).push(version);
        assets.normalizedBin(doc);
        remember(latest.undo,previous);latest.redo=[];latest.group=null;latest.revision++;latest.updatedAt=new Date().toISOString();
        await write(latest);committed=true;
        return {...await view(latest),affectedIds:[id]};
      });
    }catch(e){
      if(signal.aborted)throw Error('Photo job canceled.');
      if(e.code==='ENOSPC')throw Error('Free space for the RAW copy, master and developed image.');
      throw e;
    }finally{
      job=null;
      if(version&&!committed)await fs.remove(path.dirname(version.filePath));
    }
  }
  async function repair(args){
    const p=await read(args.projectId);
    if(args.revision!==p.revision)throw Error('This project changed. Reopen it before repairing the photo.');
    const storage=paths();
    await fs.ensureDir(storage.tempRoot);
    const dir=await fs.mkdtemp(path.join(storage.tempRoot,'photo-repair-'));
    try{
      const {png,layer}=await require('./photoRepairService').prepareRepair(p.working,recipeOf(p.working),args.repair,dir,resolveRepairTool);
      return await serialize(async()=>{
        const latest=await read(p.id);
        if(latest.revision!==args.revision)throw Error('The project changed during the repair. Reapply it to the latest revision.');
        const target=path.join(storage.projectsRoot,'editor-assets','repairs',layer.id+'.png');
        await assertNoReparsePointTraversal(storage.projectsRoot,target);
        await fs.ensureDir(path.dirname(target));
        const recipe=recipeOf(latest.working);
        recipe.strokes=[...recipe.strokes,{...layer,filePath:target}];
        const previous=structuredClone(latest.working);
        edit(latest.working,recipe);
        remember(latest.undo,previous);
        latest.redo=[];latest.group=null;latest.revision++;latest.updatedAt=new Date().toISOString();
        try{await fs.copyFile(png,target,fs.constants.COPYFILE_EXCL);await write(latest);}
        catch(e){if(e.code!=='EEXIST')await fs.remove(target);throw e;}
        return {...await view(latest),affectedIds:[layer.id]};
      });
    }finally{await fs.remove(dir);}
  }
  const footage=require('./editorFootage').create();
  async function change(args) {
    if(args.action==='releaseBlank'){pristine.delete(args.projectId);return {};}
    const p = await read(args.projectId);
    if (args.revision !== p.revision) throw new Error('This project changed in another editor. Reopen it to load the latest revision.');
    const previous = structuredClone(p.working);
    let affectedIds,cutoutMethod;
    switch (args.action) {
      case 'shotBoard': {
        const preview=await require('./shotBoard').apply(p.working,args.board||{},p.id,paths().tempRoot);
        if(preview)return {...preview,revision:p.revision};
        break;
      }
      case 'packageProject':
        if(previous.timelineRecipe&&previous.sequence.tracks.some(tr=>tr.clips.some(c=>c.nestedId)))throw Error('Live child projects need separate storage. Replace live placements with pinned compounds before packaging.');
        return require('./editorPackage').collect(args.folderPath,p.id,read,recipeOf,args.production?.includeFonts===true);
      case 'production': {
        const result=await require('./productionAssets').manage(p.working,args,paths());
        if(result)return result;
        break;
      }
      case 'footage': {
        const result=await footage(previous,args,paths(),resolveRepairTool);
        if(result.operation)return change({...args,action:'batch',operations:[result.operation]});
        return {...result,revision:p.revision};
      }
      case 'dialogue': {
        if(!previous.timelineRecipe)throw Error('Open a timeline to edit dialogue.');
        const recipe=structuredClone(recipeOf(previous));
        const result=await require('./editorDialogue').task(recipe,args,paths(),resolveRepairTool);
        if(!result.commit)return {...result,revision:p.revision};
        try{
          return await serialize(()=>change({projectId:p.id,revision:p.revision,action:'edit',recipe}));
        }catch(e){if(result.target)await fs.remove(result.target);throw e;}
      }
      case 'reviewAudioTake': case 'importAudioTake': {
        if(!previous.timelineRecipe)throw Error('Open a timeline to repair audio.');
        const recipe=structuredClone(recipeOf(previous));
        const review=await require('./audioRepair').take(recipe.timeline,args,paths().projectsRoot);
        if(args.action==='reviewAudioTake')return {...review,revision:p.revision};
        return change({projectId:p.id,revision:p.revision,action:'edit',recipe});
      }
      case 'appendCompound': case 'refreshCompound': {
        if(job)throw Error('Wait for the current export to finish.');
        if(p.id===args.childId)throw Error('A compound cannot contain its own project.');
        const child=await resolved(args.childId),recipe=structuredClone(recipeOf(previous));
        const controller=new AbortController();
        job={projectId:p.id,controller,message:'Preparing compound clip'};
        try{
          await require('./editorCompound').prepare({parent:p,recipe,child,read,root:paths().projectsRoot,
            refresh:args.action==='refreshCompound',render:async(file,fps)=>{
              await assets.requireDependencies(child.working);
              const source=child.working.asset;
              const probe=await require('./mediaCompositionService').probeVideoFile(source.filePath);
              await require('./editorSequenceRender').renderSequence(checkedRecipe('sceneEditor',recipeOf(child.working)).timeline,
                source,probe,file,{signal:controller.signal,master:'422',delivery:{fps,burnIn:child.working.timelineRecipe?.delivery?.burnIn}});
            }});
        }finally{job=null;}
        return change({projectId:p.id,revision:p.revision,action:'edit',recipe});
      }
      case 'cutout': {
        const result=await require('./photoCutoutService').applyCutout(previous,structuredClone(recipeOf(previous)),args.cutout,paths());
        edit(p.working,result.recipe);cutoutMethod=result.used;
        break;
      }
      case 'appendStudioRender': {
        const track=p.working.sequence?.tracks.find(t=>t.kind==='visual'&&!t.locked);
        if(previous.type!=='sceneEditor'||!track||!Number.isFinite(args.seconds)||args.seconds<=0)throw Error('Choose a Video timeline with an unlocked visual track.');
        await assets.change(p.working,'importMedia',{files:[args.filePath]});
        const media=await assets.inspect(p.working);
        const asset=media.find(a=>a.filePath===args.filePath);
        if(!asset||!['image','video'].includes(asset.kind))throw Error('Choose a completed still or video.');
        const recipe=structuredClone(recipeOf(p.working));
        const frames=Math.max(1,Math.round(args.seconds*recipe.timeline.settings.fps));
        affectedIds=[...operations.apply(recipe,{kind:'placeAsset',assetId:asset.id,trackId:track.id,frames},randomUUID,media)];
        edit(p.working,recipe);
        break;
      }
      case 'indexCamera': case 'smartBins': case 'importSequence': {
        if(!previous.timelineRecipe)throw Error('Open a video timeline first.');
        const ingest=require('./editorIngest');
        if(args.action==='indexCamera')await ingest.index(p.working);
        else if(args.action==='smartBins'){
          if(!Array.isArray(args.queries)||args.queries.length>32||args.queries.some(q=>typeof q!=='string'||!q.trim()||q.length>100))throw Error('Save up to 32 short search phrases.');
          p.working.smartBins=[...new Set(args.queries)];
        }else{
          const f=await ingest.sequence(args.filePath,args.frameCount,previous.sequence.settings?.fps||30,paths().projectsRoot);
          await assets.change(p.working,'importMedia',{files:[f]});
        }
        break;
      }
      case 'importMedia': case 'relinkAsset': case 'relinkFolder':
        await assets.change(p.working,args.action,args);
        if(args.action!=='importMedia')delete p.working.camera;
        checkedRecipe(previous.type,recipeOf(p.working));
        if(args.action!=='importMedia'&&p.working.timelineRecipe)await require('./editorInterview').checkConform(p.working.sequence);
        break;
      case 'batch':
        if(!Array.isArray(args.operations)||!args.operations.length||args.operations.length>100)throw Error('Supply 1 to 100 edit operations.');
        args={...args,recipe:structuredClone(recipeOf(previous))};
        const media=await assets.inspect(previous);
        let dimensions;
        if(args.operations.some(op=>['alignLayers','distributeLayers'].includes(op.kind))){
          if(previous.type!=='photoEditor')throw Error('Open a photo project to arrange layers.');
          dimensions=await require('./mediaCompositionService').probeVideoFile(previous.asset.filePath);
        }
        const changed=new Set();
        for(const op of args.operations){
          let ids;
          if(['appendInterview','switchAngle'].includes(op.kind)){
            if(!args.recipe.timeline)throw Error('Open a video timeline for interview editing.');
            const interview=require('./editorInterview');
            ids=op.kind==='appendInterview'?await interview.append(args.recipe.timeline,op,media):interview.switchAngle(args.recipe.timeline,op);
          }else if(['alignLayers','distributeLayers'].includes(op.kind)){
            ids=require('../shared/photoLayout.cjs').arrange(args.recipe,op,dimensions.rotated?dimensions.height:dimensions.width,dimensions.rotated?dimensions.width:dimensions.height);
          }else ids=operations.apply(args.recipe,op,randomUUID,media);
          for(const item of ids)changed.add(item);
        }
        affectedIds=[...changed];
        // Validate the completed batch against the same recipe and locks as a single edit.

      case 'edit':
        if (!args.recipe || typeof args.recipe !== 'object' || Array.isArray(args.recipe)) throw new Error('Supply an editor recipe.');
        const prior=recipeOf(previous);
        const delivery=args.recipe.delivery;
        let requested=args.recipe;
        if(args.preserveDeliveryRange && args.action==='edit' && prior.timeline && prior.delivery?.endFrame!=null &&
           delivery && !Object.hasOwn(delivery,'startFrame') && !Object.hasOwn(delivery,'endFrame')){
          requested={...requested,delivery:{...delivery,startFrame:prior.delivery.startFrame,endFrame:prior.delivery.endFrame}};
        }
        const next=checkedRecipe(previous.type,requested);
        function checkLocked(items,updated,label){
          for(const [i,item] of items.entries()){
            if(!item.locked)continue;
            const replacement=updated.find(x=>x.id===item.id);
            if(!replacement || !require('util').isDeepStrictEqual({...item,locked:false},{...replacement,locked:false}) || (label==='layer' && updated.indexOf(replacement)!==i))throw Error('Unlock the '+label+' before changing it.');
          }
        }
        if(previous.type==='photoEditor'){
          checkLocked(prior.strokes,next.strokes,'layer');
          const parents=(s,r)=>require('../shared/photoGroups.cjs').ancestry(s,r.groupEffects).map(id=>[id,r.groupEffects[id]]);
          for(const s of prior.strokes)if(s.locked&&s.groupId&&!require('util').isDeepStrictEqual(parents(s,prior),parents(s,next)))
            throw Error('Unlock group members before changing group effects.');
        }
        if(prior.timeline?.tracks.some(t=>t.locked)&&(prior.timeline.settings?.fps||30)!==(next.timeline?.settings?.fps||30))throw Error('Unlock tracks before changing sequence frame rate.');
        if(prior.timeline)require("../shared/editorTimeline.cjs").keepLockedCuts(prior.timeline,next.timeline);
        if(prior.timeline)checkLocked(checkedRecipe(previous.type,prior).timeline.tracks,next.timeline?.tracks||[],'track');
        assets.normalizedBin(p.working);
        if(prior.timeline&&next.timeline){
          const trimBatch=args.action==='batch'&&args.operations.some(o=>['appendInterview','switchAngle','setSourceRange','trimClip','insertClip','overwriteClip','slipClip','rollEdit'].includes(o.kind));
          const retimed=next.timeline.tracks.some(t=>t.clips.some(c=>c.fx?.ramp||c.speed||c.freeze));
          if(args.action==='edit'||trimBatch||retimed)
            await require('./editorTrimHandles').checkSourceHandles(prior.timeline,next.timeline,p.working.asset.filePath,!trimBatch&&!retimed);
        }
        edit(p.working,next);
        break;
      case 'moveGroup': {
        if(previous.type!=='photoEditor'||!uuid.test(args.groupId))throw Error('Choose a photo layer group.');
        const recipe=recipeOf(previous);
        const ids=recipe.strokes.filter(s=>s.groupId===args.groupId||require("../shared/photoGroups.cjs").ancestry(s,recipe.groupEffects).includes(args.groupId)).map(s=>s.id);
        const size=recipe.strokes.some(s=>s.layout&&ids.includes(s.id))?await require('./mediaCompositionService').probeVideoFile(previous.asset.filePath):{};
        recipe.strokes=require('../shared/photoGeometry.cjs').translateLayers(recipe.strokes,ids,args.dx,args.dy,size.rotated?size.height:size.width,size.rotated?size.width:size.height);
        edit(p.working,recipe);
        break;
      }
      case 'discardDraft': {
        if(!p.draft)throw Error('Only an unsaved project can be discarded.');
        if(!pristine.delete(p.id))await fs.unlink(await fileFor(p.id));
        return {discarded:true};
      }
      case 'relink': {
        const source = sourceInfo(args.filePath,p.working.type);
        if (source.kind !== p.working.asset.kind || !await exists(source.filePath)) throw new Error('Choose an existing replacement of the same media kind.');
        Object.assign(p.working.asset,source);delete p.working.blankCanvas;
        break;
      }
      case 'undo':
      case 'redo': {
        const from = p[args.action];
        if (!from.length) throw new Error('No more edits to '+args.action+'.');
        remember(args.action === 'undo' ? p.redo : p.undo,previous);
        p.working = from.pop();
        if(p.working.timelineRecipe)assets.normalizedBin(p.working);
        break;
      }
      case 'restore': p.working = structuredClone(p.saved); break;
      case 'save':
        if (args.name) p.working.name = title(args.name);
        delete p.draft;
        p.saved = structuredClone(p.working);
        break;
      case 'saveAs': {
        const copy = structuredClone(p.working);
        copy.name = title(args.name);
        return fresh(copy,p.folder);
      }
      default: throw new Error('Choose a supported project action.');
    }
    if(p.working.timelineRecipe)await require('./editorCompound').checkLinks(p.working.sequence,p.id,read);
    if(p.working.type==='photoEditor')await composite.checkLinks(recipeOf(p.working),[p.id]);
    const group = args.action==='edit' && uuid.test(args.group) ? args.group : null;
    if (!['undo','redo'].includes(args.action) && JSON.stringify(previous)!==JSON.stringify(p.working)) {
      if (!group || group!==p.group) remember(p.undo,previous);
      p.redo = [];
    }
    p.group = group;
    p.revision++;
    p.updatedAt = new Date().toISOString();
    await write(p);
    const result=await view(p);
    return {...result,...(affectedIds?{affectedIds}:{}),...(cutoutMethod?{cutoutMethod}:{})};
  }
  async function list() {
    await assertNoReparsePointTraversal(paths().projectsRoot,root());
    const files = await fs.readdir(root()).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const result = [];
    for (const f of files) {
      const id=path.basename(f,'.json');
      if (!uuid.test(id) || f!==id+'.json') continue;
      try {
        const p=await read(id);
        result.push({id,draft:!!p.draft,name:p.working.name,type:p.working.type,updatedAt:p.updatedAt});
      } catch {
        const warning = 'Cannot read '+f+'. Check permissions or restore this project from backup.';
        result.push({id,name:'Unreadable project',type:null,updatedAt:'',warning});
      }
    }
    return result.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  }
  const asyncPhotos=new Map();
  async function previewRequest(args){
    if(!args.asyncPreview&&!args.cancelPreview)return render(args,true);
    const p=await read(args.projectId);
    if(p.working.type!=='photoEditor'||p.revision!==args.revision)throw Error('Choose the latest photo revision.');
    const old=asyncPhotos.get(p.id);
    if(args.cancelPreview){old?.controller.abort();asyncPhotos.delete(p.id);return {status:'cancelled'};}
    if(old){
      if(old.status==='running')return {status:old.status,...old.progress};
      asyncPhotos.delete(p.id);
      if(old.error)throw old.error;
      return {...old.result,status:'completed'};
    }
    if(asyncPhotos.size>=4)throw Error('Finish or cancel earlier previews first.');
    const job={revision:p.revision,controller:new AbortController(),status:'running'};
    asyncPhotos.set(p.id,job);
    render(args,true,job).then(result=>{job.result=result;},error=>{job.error=error;}).finally(()=>{
      job.status='done';
      setTimeout(()=>{if(asyncPhotos.get(p.id)===job)asyncPhotos.delete(p.id);},60000).unref();
    });
    return {status:'running'};
  }
  async function variants(args){
    if(job)throw Error('Wait for the current export to finish.');
    const doc=await linked(args.projectId);
    if(job)throw Error('Wait for the current export to finish.');
    if(doc.type!=='photoEditor'||doc.revision!==args.revision||!doc.recipe.variants?.length)throw Error('Open a current photo with saved variants.');
    const root=paths().projectsRoot,folder=path.join(root,'editor-assets','exchange','variants-'+randomUUID());
    await assertNoReparsePointTraversal(root,folder);await fs.ensureDir(folder);
    const controller=new AbortController(),signal=controller.signal,files=[];
    job={controller,projectId:doc.id};
    try{
      for(const [i,v] of doc.recipe.variants.entries()){
        signal.throwIfAborted();
        job.message='Rendering variant '+(i+1);
        const recipe=require('../shared/photoVariants.cjs').apply(doc.recipe,v);
        const out=await renderMediaEdit('photoEditor',doc.asset,recipe,folder,signal);
        const name=String(i+1).padStart(2,'0')+'-'+v.name.replace(/[^a-zA-Z0-9_-]/g,'_')+path.extname(out.destinationPath);
        await fs.rename(out.destinationPath,path.join(folder,name));
        files.push({file:name,...v});
      }
      if((await read(doc.id)).revision!==doc.revision)throw Error('The document changed during export.');
      const filePath=path.join(folder,'variants.json');
      await fs.writeJson(filePath,{version:1,files},{spaces:2});
      return {folder,filePath,files,revision:doc.revision};
    }catch(e){await fs.remove(folder);throw e;}finally{job=null;}
  }
  async function render(args, preview,job) {
    const p=await resolved(args.projectId,job?.controller.signal);
    if (args.revision !== undefined && p.revision!==args.revision) throw new Error('The project changed. Reload before rendering.');
    const doc=p.working;
    await assets.requireDependencies(doc);
    let recipe=recipeOf(doc);
    if(args.variant!=null){
      const v=recipe.variants?.[args.variant];
      if(!Number.isInteger(args.variant)||!v)throw Error('Choose an existing artboard or layer comp.');
      recipe=require('../shared/photoVariants.cjs').apply(recipe,v);
    }
    if (preview) {
      const dir=path.join(paths().tempRoot,'editor-previews');
      await assertNoReparsePointTraversal(paths().tempRoot,dir);
      await fs.ensureDir(dir);
      const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
      const inspect=require('./agentMediaService').createMediaInspector({runsRoot:()=>dir,ffmpegPath:resolveFfmpegPath,ffprobePath:resolveFfprobePath});
      const clock=require('../shared/editorClock.cjs'),timeline=recipe.timeline;
      const fps=timeline?.settings?.fps||30,df=!!timeline?.settings?.dropFrame;
      if([args.frame,args.timeSeconds,args.timecode].filter(x=>x!=null).length>1)throw Error('Choose one preview position.');
      if(args.frame!=null||args.timecode!=null){
        const frame=args.frame??clock.decode(args.timecode,fps,df);
        if(!timeline||!Number.isInteger(frame)||frame<0||frame>=require('../shared/editorTimeline.cjs').duration(timeline))
          throw Error('Choose a frame within the sequence.');
        args={...args,timeSeconds:frame/fps};
      }
      const preview=doc.type==='photoEditor'?{dependencies:await photoDependencies({...doc,id:p.id,revision:p.revision,recipe}),reused:0}:null;
      if(job&&preview)job.dependencies=preview.dependencies;
      if(job&&preview)preview.progress=(completed,total)=>{job.progress={completed,total};};
      const result=await previewEditor({directories:{artifactsDir:dir},preview,signal:job?.controller.signal},{artifact:doc.asset,requestId:p.id,reviewContext:{editorType:doc.type,recipe}},args,inspect);
      if(!timeline)return preview?{...result,reusedPlates:preview.reused}:result;
      const frame=Math.round(result.timeSeconds*fps);
      return {...result,frame,timecode:clock.format(frame,fps,df),timebase:clock.text(fps)};
    }
    const {ensureRunDirectories,copyArtifactToOutput}=require('./pipelineArtifactService');
    const runId='editor-'+randomUUID();
    const dirs=await ensureRunDirectories(runId);
    await require('./pipelineOutputFolders').assignRunFolder(dirs.root,p.folder);
    const rendered=await renderMediaEdit(doc.type,doc.asset,recipe,dirs.artifactsDir);
    const artifact=Object.values(rendered.outputs)[0];
    artifact.mediaEdit.projectId=p.id;
    for(const tr of artifact.mediaEdit.recipe.timeline?.tracks||[])for(const c of tr.clips)if(c.nestedId)c.filePath=null;
    const output=await copyArtifactToOutput(artifact,dirs,{runId,title:doc.name});
    const sidecarPaths=[];
    const format=recipe.delivery?.captionSidecar;
    for(const captionSidecar of format==='both'?['srt','vtt']:format?[format]:[])
      sidecarPaths.push(...await require('./editorSidecar').writeTracks(output.filePath,{...recipe,delivery:{...recipe.delivery,captionSidecar}}));
    const [sidecarPath]=sidecarPaths;
    return {projectId:p.id,revision:p.revision,runId,filePath:output.filePath,sidecarPath,sidecarPaths,loudness:artifact.loudness};
  }
  const previews=new Map();
  async function proxy(args){
    const id=args.projectId, current=previews.get(id);
    if(args.cancel){
      if(current&&current.token===args.token)current.controller.abort();
      return {canceled:true};
    }
    if(!args.token)return renderProxy(args);
    current?.controller.abort();
    const job={token:args.token,controller:new AbortController()};
    previews.set(id,job);
    try{return await renderProxy(args,job.controller.signal);}
    catch(error){if(job.controller.signal.aborted)throw Error('Preview canceled.');throw error;}
    finally{if(previews.get(id)===job)previews.delete(id);}
  }
  async function renderProxy(args,signal){
    const p=await resolved(args.projectId,signal);
    if(p.revision!==args.revision)throw Error('Reload the latest timeline before previewing.');
    const doc=p.working, t=recipeOf(doc).timeline;
    if(!t)throw Error('Open the timeline before rendering a preview.');
    await assets.requireDependencies(doc);
    const dir=path.join(paths().tempRoot,'editor-proxies',p.id);
    await assertNoReparsePointTraversal(paths().tempRoot,dir);
    await fs.ensureDir(dir);
    const size=args.size==='auto'?require('./editorSegments').adaptive(t):args.size??640;
    let segments;
    if(![360,640,720,960].includes(size))throw Error('Choose a supported preview size.');
    const files=new Set([doc.asset.filePath]);
    function dependencies(node) {
      if (!node || typeof node!=='object') return;
      for (const [key,value] of Object.entries(node)) {
        if (typeof value==='string' && /^(filePath|proxyPath|lutPath|audioPath|sourcePath)$/.test(key) && value) files.add(value);
        else if (typeof value==='object') dependencies(value);
      }
    }
    dependencies(t);
    async function fingerprint() {
      signal?.throwIfAborted();
      const stamps=await Promise.all([...files].sort().map(async file=>{
        const stat=await fs.stat(file,{bigint:true}).catch(()=>null);
        if(!stat?.isFile())throw Error('Relink missing timeline media or grade LUT before previewing.');
        return [file,stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].map(String);
      }));
      return require('crypto').createHash('sha256').update(JSON.stringify(stamps)).digest('hex').slice(0,24);
    }
    const key=await fingerprint();
    const name=p.revision+'-'+size+'-studio9-'+key+'.mp4';
    const out=path.join(dir,name);
    async function checkCurrent() {
      if ((await read(p.id)).revision!==p.revision || await fingerprint()!==key)
        throw Error('Timeline or media changed while preparing playback. Try previewing again.');
      signal?.throwIfAborted();
    }
    if(!await exists(out)){
      const temp=path.join(dir,randomUUID()+'.mp4');
      try{
        signal?.throwIfAborted();
        const probe=await require('./mediaCompositionService').probeVideoFile(doc.asset.filePath);
        signal?.throwIfAborted();
        const frames=require('../shared/editorTimeline.cjs').duration(t);
        if(frames>6*(t.settings?.fps||30))segments=await require('./editorSegments').segments(doc,paths().tempRoot,p.id,probe,temp,size,0,frames,signal);
        else await require('./editorSequenceRender').renderSequence(t,doc.asset,probe,temp,{delivery:recipeOf(doc).delivery,proxy:true,proxySize:size,signal});
        await checkCurrent();
        await fs.rename(temp,out);
      }finally{await fs.remove(temp);}
    }
    await checkCurrent();
    for(const f of await fs.readdir(dir)){
      signal?.throwIfAborted();
      const old=/^(\d+)(?:-(\d+))?(?:-studio[3456789]?(?:-[a-f0-9]{16,24})?)?\.mp4$/.exec(f);
      if(old && f!==name && (+old[1]<p.revision || (+old[1]===p.revision && +old[2]===size)))
        await fs.remove(path.join(dir,f)).catch(()=>{});
    }
    signal?.throwIfAborted();
    return {url:pathToFileURL(out).href,size,segments};
  }
  async function sampleColor({projectId,revision,x,y}){
    const p=await read(projectId);
    if(p.revision!==revision||p.working.type!=='photoEditor')throw Error('Open the latest photo project before sampling.');
    const dir=path.join(paths().tempRoot,'editor-previews');
    await assertNoReparsePointTraversal(paths().tempRoot,dir);
    await fs.ensureDir(dir);
    const {destinationPath}=await renderMediaEdit('photoEditor',p.working.asset,recipeOf(p.working),dir,undefined,0);
    const raw=destinationPath+'.rgba';
    try{
      const {probeVideoFile,resolveFfmpegPath}=require('./mediaCompositionService');
      const size=await probeVideoFile(destinationPath);
      if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=size.width||y>=size.height)throw Error('Choose a pixel inside the canvas.');
      await require('./commandService').runCommand(resolveFfmpegPath(),['-v','error','-i',destinationPath,'-vf','format=rgba,crop=1:1:'+x+':'+y+':exact=1','-frames:v','1','-f','rawvideo',raw],{errorMessage:'Could not sample this pixel.'});
      const pixel=await fs.readFile(raw);
      return {color:'#'+pixel.subarray(0,3).toString('hex'),alpha:pixel[3]};
    }finally{await Promise.all([fs.remove(destinationPath),fs.remove(raw)]);}
  }
  async function photoThumbnail({url}){
    const file=sourceInfo(require('url').fileURLToPath(url),'photoEditor').filePath;
    const dir=path.join(paths().tempRoot,'editor-previews');
    await assertNoReparsePointTraversal(paths().tempRoot,dir);
    await fs.ensureDir(dir);
    const work=await fs.mkdtemp(path.join(dir,'thumb-'));const output=path.join(work,'preview.png');
    try{
      await require('./commandService').runCommand(require('./mediaCompositionService').resolveFfmpegPath(),['-v','error','-protocol_whitelist','file,pipe','-i',await require('./photoProfile').normalized(file,work),'-vf',"scale=w='min(iw,1200)':h='min(ih,1200)':force_original_aspect_ratio=decrease",'-frames:v','1',output],{errorMessage:'Could not decode the image preview.'});
      return 'data:image/png;base64,'+(await fs.readFile(output)).toString('base64');
    }finally{await fs.remove(work);}
  }
  async function interview(args){
    const p=await read(args.projectId),t=p.working.sequence;
    if(!t||p.working.type!=='sceneEditor'||p.revision!==args.revision)throw Error('Reload the current video timeline first.');
    const media=await assets.inspect(p.working),service=require('./editorInterview');
    if(!['alignMany','align','buildProxy','removeProxy','proxyStatus'].includes(args.action))throw Error('Choose a source proxy or sync action.');
    const data=args.action==='alignMany'?await service.alignMany(args,media,t.settings?.fps||30,paths().tempRoot):args.action==='align'?await service.align(args,media,t.settings?.fps||30,paths().tempRoot):
      await service.proxy(args,media,paths().tempRoot,p.id);
    if((await read(p.id)).revision!==p.revision)throw Error('The timeline changed. Reload before using the result.');
    return {...data,revision:p.revision};
  }
  async function grading(args){
    const p=await resolved(args.projectId);
    if(p.revision!==args.revision||p.working.type!=='sceneEditor'||!p.working.timelineRecipe)
      throw Error('Open the current video timeline before grading.');
    await assets.requireDependencies(p.working);
    const doc={...p.working,sequence:checkedRecipe('sceneEditor',recipeOf(p.working)).timeline};
    const data=await require('./editorScopes').inspect(doc,args,paths().tempRoot);
    if((await read(p.id)).revision!==p.revision)throw Error('The timeline changed. Measure the new revision.');
    return {...data,revision:p.revision,frame:args.frame};
  }
  async function audition(args){
    const p=await read(args.projectId);
    if(p.revision!==args.revision)throw Error('Reload the latest revision before auditioning.');
    if(p.working.type!=='sceneEditor'||!p.working.timelineRecipe)throw Error('Choose a video timeline.');
    let job,result;
    if(args.progressive&&args.playerToken){
      const old=windows.get(p.id);
      if(args.stopPlayer){
        if(old?.token===args.playerToken)old.controller.abort();
        return {cancelled:true};
      }
      old?.controller.abort();
      job={token:args.playerToken,controller:new AbortController(),revision:p.revision};
      windows.set(p.id,job);
    }
    try{
      const tree=await require('./editorNested').resolve(p,read,paths().tempRoot,job?.controller.signal);
      result=await require('./editorRange').audition(tree.working,p.id,paths().tempRoot,args,job?.controller.signal);
      job?.controller.signal.throwIfAborted();
    }finally{if(job&&windows.get(p.id)===job)windows.delete(p.id);}
    if((await read(p.id)).revision!==p.revision)throw Error('Timeline changed while preparing playback.');
    return {...result,nextFrame:args.endFrame,projectId:p.id,revision:p.revision};
  }
  async function analyze(args){
    const p=await read(args.projectId);if(p.revision!==args.revision)throw Error('Reopen the current photo revision before measuring.');
    return require('./editorFinishing').analyze(p.working,recipeOf(p.working),paths().tempRoot,args);
  }
  async function inpaintStatus({backend}){
    const {message}=await require('./photoRepairService').inpaintStatus(backend,resolveRepairTool);
    return {message};
  }
  async function repairSelection(args){
    const p=await read(args.projectId);
    if(p.revision!==args.revision)throw Error('Reload the current revision to preview the selection.');
    return require('./photoRepairService').selectionPreview(p.working,recipeOf(p.working),paths().tempRoot);
  }
  async function sharedPhoto(args){
    const doc=await linked(args.projectId);
    if(doc.type!=='photoEditor'||(args.revision!=null&&doc.revision!==args.revision))throw Error('Choose the current photo project.');
    const root=paths().projectsRoot,dir=path.join(root,'shared-layers');
    const filePath=path.join(dir,doc.id+'.png');
    await assertNoReparsePointTraversal(root,filePath);
    await fs.ensureDir(dir);
    const tmp=await fs.mkdtemp(path.join(dir,'.photo-'));
    try{
      const recipe={...doc.recipe,delivery:undefined};
      const {destinationPath}=await renderMediaEdit('photoEditor',doc.asset,recipe,tmp);
      await fs.rename(destinationPath,filePath);
      return {filePath,name:doc.name,revision:doc.revision};
    }finally{await fs.remove(tmp);}
  }
  const api={ sharedPhoto:args=>serialize(()=>sharedPhoto(args)), interview,glyphs:require("./photoGlyphs").glyphs,proofCmyk:args=>photoTask({...args,action:'proofCmyk'},true), exportVideo,exportDocument,handoffStatus,compositeView,captureFilterMask,exportOra,installCutout:()=>require('./photoCutoutService').install(paths()),analyze,presets:args=>serialize(()=>require('./editorFinishing').presets(paths().projectsRoot,args)),grading,audition,photoThumbnail,sampleColor,proxy,clipInfo:args=>require('./editorClipInfo').clipInfo(args,paths), create:args=>serialize(()=>create(args)), open:async id=>view(await read(id)),
    inpaintStatus,repairSelection,change:args=>args.action==='exportVariants'?variants(args):args.action==='dialogue'||(args.action==='footage'&&args.footage?.mode!=='insert')?change(args):Object.hasOwn(videoHandoff.formats,args.action)?exportVideo(args):['developRaw','useCameraVersion','proofCmyk'].includes(args.action)?photoTask(args):Object.hasOwn(handoff.formats,args.action)?exportDocument(args):args.action==='exportOra'?exportOra(args):args.action==='repair'?repair(args):serialize(()=>args.action==='makeLinked'?makeLinked(args):change(args)), list, preview:previewRequest, export:args=>render(args,false) };
  return Object.fromEntries(Object.entries(api).map(([key,fn])=>[key,require("./storageOperations").writer((...args)=>composite.withProjects(linked,()=>fn(...args)))]));
}
module.exports = {...createEditorProjectService(),createEditorProjectService};

