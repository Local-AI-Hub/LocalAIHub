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
const video = new Set(['.mp4','.mov','.mkv','.webm','.avi','.m4v','.wmv','.mpg','.mpeg']);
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
  while (stack.length > 32 || (stack.length > 1 && JSON.stringify(stack).length > 1500000)) stack.shift();
}

function createEditorProjectService(paths = getAppPaths) {
  const pristine=new Map();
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
    const p = await fs.readJson(file);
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
      media,missingDependencies:media.filter(a=>a.missing&&a.uses.length).map(a=>a.id),recipe:recipeOf(doc), fileUrl:pathToFileURL(doc.asset.filePath).href, missingSource:media.some(a=>a.id===doc.asset.id&&a.missing),missing:media.some(a=>a.missing&&a.uses.length),
      dirty:JSON.stringify(doc)!==JSON.stringify(p.saved),canUndo:!!p.undo.length,canRedo:!!p.redo.length};
  }
  async function fresh(doc, folder, draft=false) {
    const p = {version:1,id:randomUUID(),revision:1,updatedAt:new Date().toISOString(),folder:folder || '',
      working:doc,saved:structuredClone(doc),undo:[],redo:[]};
    if(draft){p.draft=true;pristine.set(p.id,p);}else await write(p);
    return view(p);
  }
  async function create(args) {
    let {type,filePath,recipe,name} = args;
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
      const duration=source.kind==='video' ? Math.min(defaults.duration,(await require('./mediaCompositionService').probeVideoFile(filePath)).durationSeconds) : defaults.duration;
      const clip={id:randomUUID(),filePath:null,inFrame:0,frames:Math.max(1,Math.round(duration*30)),start:defaults.start,end:defaults.end};
      recipe={timeline:{id:randomUUID(),tracks:['visual','narration','music'].map(kind=>({id:randomUUID(),kind,clips:kind==='visual'?[clip]:[]}))}};
    }
    return fresh(emptyDocument(type,name || path.parse(filePath).name.slice(0,200),source,recipe),folder);
  }
  async function change(args) {
    if(args.action==='releaseBlank'){pristine.delete(args.projectId);return {};}
    const p = await read(args.projectId);
    if (args.revision !== p.revision) throw new Error('This project changed in another editor. Reopen it to load the latest revision.');
    const previous = structuredClone(p.working);
    let affectedIds;
    switch (args.action) {
      case 'importMedia': case 'relinkAsset': case 'relinkFolder':
        await assets.change(p.working,args.action,args);checkedRecipe(previous.type,recipeOf(p.working));break;
      case 'batch':
        if(!Array.isArray(args.operations)||!args.operations.length||args.operations.length>100)throw Error('Supply 1 to 100 edit operations.');
        args={...args,recipe:structuredClone(recipeOf(previous))};
        const media=await assets.inspect(previous);
        let dimensions;
        if(args.operations.some(op=>['alignLayers','distributeLayers'].includes(op.kind))){
          if(previous.type!=='photoEditor')throw Error('Open a photo project to arrange layers.');
          dimensions=await require('./mediaCompositionService').probeVideoFile(previous.asset.filePath);
        }
        affectedIds=[...new Set(args.operations.flatMap(op=>['alignLayers','distributeLayers'].includes(op.kind)?
          require('../shared/photoLayout.cjs').arrange(args.recipe,op,dimensions.rotated?dimensions.height:dimensions.width,dimensions.rotated?dimensions.width:dimensions.height):
          operations.apply(args.recipe,op,randomUUID,media)))];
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
        if(previous.type==='photoEditor')checkLocked(prior.strokes,next.strokes,'layer');
        if(prior.timeline?.tracks.some(t=>t.locked)&&(prior.timeline.settings?.fps||30)!==(next.timeline?.settings?.fps||30))throw Error('Unlock tracks before changing sequence frame rate.');
        if(prior.timeline)require("../shared/editorTimeline.cjs").keepLockedCuts(prior.timeline,next.timeline);
        if(prior.timeline)checkLocked(checkedRecipe(previous.type,prior).timeline.tracks,next.timeline?.tracks||[],'track');
        assets.normalizedBin(p.working);
        if(prior.timeline&&(next.timeline.tracks.some(t=>t.clips.some(c=>c.speed||c.freeze))||args.action==='batch'&&args.operations.some(o=>['setSourceRange','trimClip','insertClip','overwriteClip','slipClip','rollEdit'].includes(o.kind))))
          await require('./editorTrimHandles').checkSourceHandles(prior.timeline,next.timeline,p.working.asset.filePath);
        edit(p.working,next);
        break;
      case 'moveGroup': {
        if(previous.type!=='photoEditor'||!uuid.test(args.groupId))throw Error('Choose a photo layer group.');
        const recipe=recipeOf(previous);
        const ids=recipe.strokes.filter(s=>s.groupId===args.groupId).map(s=>s.id);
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
    return affectedIds?{...result,affectedIds}:result;
  }
  async function list() {
    await assertNoReparsePointTraversal(paths().projectsRoot,root());
    const files = await fs.readdir(root()).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const result = [];
    for (const f of files) {
      const id=path.basename(f,'.json');
      if (!uuid.test(id) || f!==id+'.json') continue;
      const p=await read(id);
      result.push({id,draft:!!p.draft,name:p.working.name,type:p.working.type,updatedAt:p.updatedAt});
    }
    return result.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  }
  async function render(args, preview) {
    const p=await read(args.projectId);
    if (args.revision !== undefined && p.revision!==args.revision) throw new Error('The project changed. Reload before rendering.');
    const doc=p.working;
    await assets.requireDependencies(doc);
    const recipe=recipeOf(doc);
    if (preview) {
      const dir=path.join(paths().tempRoot,'editor-previews');
      await assertNoReparsePointTraversal(paths().tempRoot,dir);
      await fs.ensureDir(dir);
      const {resolveFfmpegPath,resolveFfprobePath}=require('./mediaCompositionService');
      const inspect=require('./agentMediaService').createMediaInspector({runsRoot:()=>dir,ffmpegPath:resolveFfmpegPath,ffprobePath:resolveFfprobePath});
      return previewEditor({directories:{artifactsDir:dir}},{artifact:doc.asset,requestId:p.id,reviewContext:{editorType:doc.type,recipe}},args,inspect);
    }
    const {ensureRunDirectories,copyArtifactToOutput}=require('./pipelineArtifactService');
    const runId='editor-'+randomUUID();
    const dirs=await ensureRunDirectories(runId);
    await require('./pipelineOutputFolders').assignRunFolder(dirs.root,p.folder);
    const rendered=await renderMediaEdit(doc.type,doc.asset,recipe,dirs.artifactsDir);
    const artifact=Object.values(rendered.outputs)[0];
    artifact.mediaEdit.projectId=p.id;
    const output=await copyArtifactToOutput(artifact,dirs,{runId,title:doc.name});
    const sidecarPath=recipe.delivery?.captionSidecar?await require('./editorSidecar').writeSidecar(output.filePath,recipe):undefined;
    return {projectId:p.id,revision:p.revision,runId,filePath:output.filePath,sidecarPath};
  }
  async function proxy(args){
    const p=await read(args.projectId);
    if(p.revision!==args.revision)throw Error('Reload the latest timeline before previewing.');
    const doc=p.working, t=recipeOf(doc).timeline;
    if(!t)throw Error('Open the timeline before rendering a preview.');
    await assets.requireDependencies(doc);
    const dir=path.join(paths().tempRoot,'editor-proxies',p.id);
    await assertNoReparsePointTraversal(paths().tempRoot,dir);
    await fs.ensureDir(dir);
    const size=args.size??640;
    if(![360,640,960].includes(size))throw Error('Choose a supported preview size.');
    const out=path.join(dir,p.revision+'-'+size+'-studio3.mp4');
    if(!await exists(out)){
      const temp=path.join(dir,randomUUID()+'.mp4');
      try{
        const probe=await require('./mediaCompositionService').probeVideoFile(doc.asset.filePath);
        await require('./editorSequenceRender').renderSequence(t,doc.asset,probe,temp,{proxy:true,proxySize:size});
        await fs.rename(temp,out);
      }finally{await fs.remove(temp);}
    }
    for(const f of await fs.readdir(dir))if(/^\d+(?:-\d+)?(?:-studio3?)?\.mp4$/.test(f)&&parseInt(f,10)<p.revision)await fs.remove(path.join(dir,f)).catch(()=>{});
    return {url:pathToFileURL(out).href};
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
  async function audition(args){
    const p=await read(args.projectId);
    if(p.revision!==args.revision)throw Error('Reload the latest revision before auditioning.');
    if(p.working.type!=='sceneEditor'||!p.working.timelineRecipe)throw Error('Choose a video timeline.');
    const result=await require('./editorRange').audition(p.working,p.id,paths().tempRoot,args);
    return {...result,projectId:p.id,revision:p.revision};
  }
  async function analyze(args){
    const p=await read(args.projectId);if(p.revision!==args.revision)throw Error('Reopen the current photo revision before measuring.');
    return require('./editorFinishing').analyze(p.working,recipeOf(p.working),paths().tempRoot,args);
  }
  return { analyze,presets:args=>serialize(()=>require('./editorFinishing').presets(paths().projectsRoot,args)),audition,photoThumbnail,sampleColor,proxy,clipInfo:args=>require('./editorClipInfo').clipInfo(args,paths), create:args=>serialize(()=>create(args)), open:async id=>view(await read(id)),
    change:args=>serialize(()=>change(args)), list, preview:args=>render(args,true), export:args=>render(args,false) };
}
module.exports = {...createEditorProjectService(),createEditorProjectService};

