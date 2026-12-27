// All storage, subprocess media and deletion targets belong to this disposable root.
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs-extra');
const Module = require('module');
const { execFileSync } = require('child_process');
const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'hub-stability-'));
const configRoot = path.join(root, 'config');
const initial = path.join(root, 'initial');
let managedRoot = initial, failCommit = false, removing, gate;
const tools = {};
const directories = base => Object.fromEntries(
  'tools downloads models logs libraries recordings projects runtimes snapshots temp'.split(' ').map(name => [name+'Root',path.join(base,name)]));
const paths = () => ({ ...directories(managedRoot), managedRoot, configRoot, localRoot: configRoot,
  root: configRoot, appInstallDir:path.join(root,'app'), defaultManagedRoot: initial, knownManagedRoots:[managedRoot], legacyConfigRoots:[] });
const normalize = value => value ? path.resolve(value) : '';
const config = {
  getAppPaths: paths, ensureStorage: async () => paths(), readConfig: async () => ({tools}),
  normalizeDirectoryPath: normalize, normalizeOptionalDirectoryPath: normalize, buildManagedSubdirectoryPaths: directories,
  updateConfig: async fn => {
    if (failCommit) throw Error('Injected commit failure');
    const result = fn({tools});
    managedRoot = result.managedDataRoot || initial;
    return result;
  },
};
const service = name => require('../electron/services/'+name);
const original = Module._load;
let disposals = 0, installProbe, modelProbe;
process.env.OLLAMA_MODELS = path.join(root,'ollama');
global.fetch = async () => { throw Error('Network disabled for storage verification'); };
Module._load = function(request, parent, main) {
  if (request === 'electron') return {app:{getPath:()=>root},nativeImage:null};
  if (request === './configService') return config;
  if (request === './supportEventService') return {recordSupportEvent:()=>{},appendSupportGuidance:v=>v};
  if (request === './hardwareService' && parent.filename.endsWith('modelService.js')) return {detectStorageSnapshot:async()=>modelProbe()};
  if (request === './toolRegistry') return {initializeToolRegistry:async()=>installProbe?.(),getToolCatalog:()=>[],getToolDefinitions:()=>[],getToolManifest:()=>null};
  if (request === './windowsUninstallService') return {getWindowsShortcutRoots:()=>[],
    collectStaleWindowsUninstallEntries:async()=>[],collectStaleToolWindowsShortcuts:async()=>[]};
  if (request === './backgroundTaskService') return {runBackgroundTask:async()=>1};
  if (request === './storageMaintenanceService') return {removePathWithRetries:async file=>{
    assert(file.startsWith(root+path.sep));
    if (removing) await removing();
    await fs.remove(file);
  }};
  if (parent?.filename.endsWith('pipelineExecutionService.js')) {
    if (request === './providerRegistry') return {initializeProviderRegistry:async()=>{}};
    if (request === './providerService') return {listProviderConnections:async()=>[]};
    if (request === './toolStateService') return {buildMergedToolStateList:async()=>[]};
    if (request === './pipelineToolOrchestrationService') return {createPipelineToolOrchestrator:()=>({
      ensureToolForNode:async n=>gate?.('ensure-'+n.id), releaseToolForNode:async n=>gate?.('release-'+n.id),
      dispose:async()=>{disposals++;await gate?.('dispose');},
    })};
    if (request === './pipelineArtifactService') return {...artifacts,copyArtifactToOutput:async (...args)=>{
      await gate?.('copy-'+args[2].outputNodeId);
      return artifacts.copyArtifactToOutput(...args);
    }};
  }
  return original.call(this,request,parent,main);
};
const artifacts = service('pipelineArtifactService');
const outputs = service('pipelineOutputStoreService');
const maintenance = service('storageOperations');
const {inspectCleanupTargets,runCleanup} = service('storageCleanupService');
const {setManagedDataRoot} = service('storageLocationService');
const migrate = dest => setManagedDataRoot(dest,{migrateExistingData:true});
const execution = service('pipelineExecutionService');
const schema = require('../electron/shared/pipelineSchema.cjs');
const editor = () => service('editorProjectService').createEditorProjectService(paths);
const studio = () => service('studioService').createStudio(paths().projectsRoot);
const entries = preview => preview.categories.flatMap(c=>c.entries.map(e=>e.path));

async function cleanup() {
  const folder = path.join(paths().downloadsRoot,'test-tool'), part = path.join(folder,'installer.exe.download');
  const install = path.join(paths().toolsRoot,'new-install');
  const staging = path.join(paths().downloadsRoot,'new-install__restore');
  await fs.ensureDir(staging);
  await fs.ensureDir(install);
  await fs.outputFile(part,'partial');
  const preview = await inspectCleanupTargets();
  const stale = entries(preview);
  for (const name of [folder,part,install,staging]) assert(stale.includes(name),name);
  const handle = await fs.open(part,'a');
  try {
    const installer = service('installerService');
    const models = service('modelService');
    for (const step of ['installer','model']) {
      let release;
      const hold = new Promise(resolve=>{release=resolve;});
      let started = false;
      const probe = async()=>{started=true;await hold;throw Object.assign(Error('cancelled'),{name:'AbortError'});};
      const tool = {id:'ollama'}, payload = {id:'test',source:'ollama',downloadId:'test'};
      if (step==='installer') installProbe=probe; else modelProbe=probe;
      const operation = step==='installer' ? installer.installTool('fixture') : models.downloadModel(tool,payload);
      const result = operation.catch(error=>error);
      await new Promise(resolve=>setImmediate(resolve));
      if (!started) throw await result;
      if (step==='model') assert(models.cancelModelDownload(tool,payload).canceled);
      const deferred = await runCleanup(stale);
      assert.equal(deferred.deferred,true);
      assert.equal(deferred.removedEntries.length,0);
      assert.equal((await inspectCleanupTargets()).totalEntries,0);
      release();
      assert.equal((await result).message,'cancelled');
      installProbe=modelProbe=null;
      assert(!maintenance.busy());
    }
    await maintenance.writer(async()=>{
      await fs.write(handle,Buffer.from('data'));
      assert.equal((await inspectCleanupTargets()).deferred,true);
      const report = await runCleanup(stale);
      assert.equal(report.skippedEntries.length,stale.length);
      assert.equal(report.removedEntries.length,0);
      await assert.rejects(migrate(path.join(root,'blocked')),/Wait for active/);
      throw Error('cancelled');
    })().catch(error=>assert.equal(error.message,'cancelled'));
  } finally { await fs.close(handle); }
  const changed = await runCleanup(preview.categories.flatMap(c=>c.entries).filter(e=>e.path===part));
  assert.equal(changed.skippedEntries.length,1);
  assert(await fs.pathExists(part));
  tools.linked = {source:'external',installDir:install};
  removing = async()=>{
    await assert.rejects(editor().create({type:'photoEditor'}),/maintenance/);
    await assert.rejects(execution.runPipeline({}),/maintenance/);
    assert((await runCleanup([part])).deferred);
  };
  const fresh = (await inspectCleanupTargets()).categories.flatMap(c=>c.entries);
  const done = await runCleanup([install,fresh.find(e=>e.path===part)]);
  removing = null;
  assert.deepEqual(done.removedEntries.map(e=>e.path),[part]);
  assert.deepEqual(done.skippedEntries.map(e=>e.path),[install]);
  assert(await fs.pathExists(install));
  assert(!(await fs.pathExists(part)));
  console.log('Cleanup, linked data, writer exclusion and cancellation passed');
}

async function media() {
  const dirs = await artifacts.ensureRunDirectories('media');
  const save = a=>artifacts.copyArtifactToOutput(a,dirs,{title:'Final'});
  const images = [];
  for (const [ext,color,opacity] of [['png','red',0.7],['jpg','blue',0.3]]) {
    const file = path.join(root,'image.'+ext);
    execFileSync(require('ffmpeg-static'),['-loglevel','error','-f','lavfi','-i','color='+color+':s=16x16','-frames:v','1',file],{windowsHide:true});
    images.push(await artifacts.buildFileArtifact(file,{mediaEdit:{recipe:{sourceOpacity:opacity}}}));
  }
  const [txt,png,jpg] = await Promise.all([artifacts.createTextArtifact('test'),...images].map(save));
  assert.equal(new Set([txt,png,jpg].map(a=>path.parse(a.filePath).name)).size,3);
  const wave = path.join(root,'tone.wav');
  execFileSync(require('ffmpeg-static'),['-loglevel','error','-f','lavfi','-i','anullsrc','-t','0.1',wave],{windowsHide:true});
  const audio = await save(await artifacts.buildFileArtifact(wave,{audio:{durationSeconds:0.1}}));
  const composition = artifacts.createCompositionArtifact({recipeId:'test',recipeLabel:'Fixture',tracks:[{kind:'audio',artifact:audio}]});
  await save(composition);
  assert.notEqual(path.parse(audio.filePath).name,path.parse(png.filePath).name);
  const list = await outputs.listPipelineOutputs();
  for (const [image,opacity] of [[png,0.7],[jpg,0.3]]) {
    assert.equal((await fs.readJson(image.metadataPaths[0])).mediaEdit.recipe.sourceOpacity,opacity);
    assert.equal(list.find(r=>r.outputPath===image.filePath).artifact.mediaEdit.recipe.sourceOpacity,opacity);
  }
  await outputs.deletePipelineOutput(txt.filePath,{deleteMode:'permanent'});
  assert(await fs.pathExists(png.metadataPaths[0]));
  const legacy = path.join(dirs.outputsDir,path.parse(png.filePath).name+'.txt');
  await fs.writeFile(legacy,'legacy');
  const mixed = await outputs.listPipelineOutputs();
  assert.equal(mixed.find(row=>row.outputPath===png.filePath).artifact.mediaEdit.recipe.sourceOpacity,0.7);
  const preview = await outputs.buildPipelineOutputDeletionPreview(legacy);
  assert.deepEqual(preview.selectedPaths,[legacy]);
  assert.deepEqual(preview.preservedMetadata,png.metadataPaths);
  const trash = [];
  await outputs.deletePipelineOutput(legacy,{trashItem:async f=>{trash.push(f); await fs.rename(f,path.join(root,'trash'));}});
  assert.deepEqual(trash,[legacy]);
  const sibling = legacy.replace(/\.txt$/,'.jpg');
  await fs.copy(jpg.filePath,sibling);
  const ambiguous = (await outputs.listPipelineOutputs()).find(row=>row.outputPath===png.filePath);
  assert(!ambiguous.artifact.mediaEdit);
  await outputs.moveOutputToFolder(sibling,'Legacy');
  const report = await outputs.deleteOutputFolder('Legacy',{deleteMode:'permanent'});
  assert.deepEqual(report.preservedMetadata,png.metadataPaths);
  await outputs.moveOutputToFolder(jpg.filePath,'Delete');
  await outputs.deleteOutputFolder('Delete',{deleteMode:'permanent'});
  assert(!(await fs.pathExists(jpg.metadataPaths[0])));
  assert(await fs.pathExists(png.metadataPaths[0]));
  console.log('Mixed outputs, independent recipes, legacy preservation, trash and folder deletion passed');
}


async function migration() {
  const transient = await service('editorProjectService').create({type:'photoEditor',transient:true});
  const photo = await editor().create({type:'photoEditor'});
  const video = await editor().create({type:'sceneEditor'});
  const source = path.join(paths().projectsRoot,'test.glb');
  await fs.outputFile(source,'existence fixture');
  const external = path.join(root,'initial','projects-other','file.png');
  await fs.outputFile(external,'external');
  const projectFile = path.join(paths().projectsRoot,'editors',photo.id+'.json');
  const doc = await fs.readJson(projectFile);
  const version = {original:source, masterPath:source, sidecarPath:source, filePath:source, id:source};
  const development = path.join('editor-assets','camera','fixture','development.json');
  await fs.outputJson(path.join(paths().projectsRoot,development),version);
  doc.saved.cameraVersions = doc.working.cameraVersions = [version,{original:external}];
  doc.undo.push(structuredClone(doc.working));
  doc.redo.push(structuredClone(doc.working));
  doc.working.name='unsaved';
  await fs.writeJson(projectFile,doc);
  const pipeline = path.join(configRoot,'pipelines','fixture.json');
  await fs.outputJson(pipeline,{filePath:source,text:source,externalPath:external});
  let s = await studio()({action:'create',name:'Ref'});
  const action = async (action,operations)=>s=await studio()({action,projectId:s.id,revision:s.revision,operations});
  await fs.outputFile(path.join(paths().projectsRoot,'sky.hdr'),'fixture');
  await action('update',[{op:'scene',patch:{stage:{hdri:path.join(paths().projectsRoot,'sky.hdr')}}},{op:'add',type:'skeleton',id:'ref',patch:{source}}]);
  await action('update',[{op:'add',type:'skeleton',id:'other',patch:{source}}]);
  await action('undo');
  const dirs = await artifacts.ensureRunDirectories('collection');
  const collection = artifacts.createArtifactCollection([{itemId:'original',artifact:artifacts.createTextArtifact('note')}],{itemKind:'text'});
  await artifacts.copyArtifactToOutput(collection,dirs,{title:'Saved'});
  const get = async ()=>(await outputs.listPipelineOutputs()).find(r=>r.kind==='collection');
  const first = await get();
  assert(first);
  const next = path.join(root,'next');
  const conflict = path.join(next,'projects','test.glb');
  await fs.outputFile(conflict,'keep');
  await assert.rejects(migrate(next),/already exists/);
  assert.equal(await fs.readFile(conflict,'utf8'),'keep');
  await fs.unlink(conflict);
  await fs.outputFile(path.join(next,'projects','existing'),'keep');
  failCommit=true;
  await assert.rejects(migrate(next),/Injected commit failure/);
  failCommit=false;
  assert.deepEqual(await fs.readJson(projectFile),doc);
  assert.equal((await fs.readJson(pipeline)).filePath,source);
  for (const target of [next,path.join(root,'empty')]) {
    await migrate(target);
    assert.equal(await fs.readFile(path.join(target,'projects','existing'),'utf8'),'keep');
    const draft = await service('editorProjectService').open(transient.id);
    assert(!draft.missingSource);
    const saved = await outputs.listPipelineOutputs();
    const composition = saved.find(row=>row.kind==='composition');
    const audio = composition.artifact.composition.tracks[0].artifact;
    assert(await fs.pathExists(audio.filePath));
    assert(await fs.pathExists(audio.metadataPaths[0]));
    const current = await editor().open(photo.id);
    assert(!current.missingSource && current.dirty && current.canUndo && current.canRedo);
    assert(!(await editor().open(video.id)).missingSource);
    const data = await fs.readJson(path.join(paths().projectsRoot,'editors',photo.id+'.json'));
    for (const state of [data.saved,data.working,...data.undo,...data.redo]) assert(await fs.pathExists(state.asset.filePath));
    const moved = path.join(paths().projectsRoot,'test.glb');
    const migrated = {original:moved, masterPath:moved, sidecarPath:moved, filePath:moved, id:source};
    assert.deepEqual(await fs.readJson(path.join(paths().projectsRoot,development)),migrated);
    for(const state of [data.saved,data.working,...data.undo,...data.redo])
      assert.deepEqual(state.cameraVersions,[migrated,{original:external}]);
    await action('open'); assert.deepEqual(s.missing,[]); assert.equal(s.stage.hdri,path.join(paths().projectsRoot,'sky.hdr'));
    await action('redo'); assert.deepEqual(s.missing,[]); assert.equal(s.stage.hdri,path.join(paths().projectsRoot,'sky.hdr'));
    await action('undo'); assert.deepEqual(s.missing,[]); assert.equal(s.stage.hdri,path.join(paths().projectsRoot,'sky.hdr'));
    const now = await get(), item = now.artifact.items[0];
    assert.equal(now.id,first.id);
    assert.equal(item.itemId,'original');
    const manifest = await fs.readJson(now.artifact.manifestPath);
    assert.equal(manifest.items[0].artifact.filePath,item.artifact.filePath);
    assert(await fs.pathExists(item.artifact.filePath));
    assert.equal(item.artifact.fileUrl,require('url').pathToFileURL(item.artifact.filePath).href);
    assert.deepEqual(await fs.readJson(pipeline),{filePath:path.join(target,'projects','test.glb'),text:source,externalPath:external});
  }
  const old = await get();
  const record = await fs.readJson(old.artifact.manifestPath);
  record.items[0].artifact.filePath = first.artifact.items[0].artifact.filePath;
  await fs.writeJson(old.artifact.manifestPath,record);
  assert(await fs.pathExists((await get()).artifact.items[0].artifact.filePath));
  console.log('Editor, Studio history, collections, external references, merge, rollback and repeated migration passed');
}

const {createNode,createEdge,createEmptyPipeline} = schema;
function definition(mode) {
  const record = mode==='record';
  const kind = record?'audio':'text';
  const input = record ? createNode('recordInput',{id:'input',config:{mode:'microphone',microphoneId:'fixture'}})
    : createNode('textInput',{id:'input',config:{text:'fixture'}});
  const nodes = [input,createNode(kind+'Output',{id:'output'})];
  const edges = [createEdge('input',kind,'output',kind)];
  if (mode==='validation') {
    nodes.push(createNode('validation',{id:'review',config:{mode:'user'}}));
    edges.splice(0,1,createEdge('input',kind,'review','input'),createEdge('review','pass','output',kind),createEdge('review','fail','other',kind));
    nodes.push(createNode('textOutput',{id:'other'}));
  }
  if (mode==='copy-output') {
    nodes.splice(1,0,createNode('textOutput',{id:'prior'}));
    edges.unshift(createEdge('input','text','prior','text'));
  }
  return createEmptyPipeline({name:'Cancellation QA',nodes,edges});
}

async function cancellation() {
  const bridge = require('../electron/agent/operations.cjs').createOperations({execution});
  execution.setPipelineRecordingController({cancel:async()=>{},start:async()=>{},stop:async()=>{}});
  for (const mode of ['ensure-input','copy-output','release-output','dispose','validation','record','normal']) {
    const events = [], before = disposals;
    let unblock, accepted = false;
    const held = new Promise(resolve=>{unblock=resolve;});
    let reached = false;
    gate = async point=>{if (mode===point) {reached=true;await held;}};
    execution.setPipelineEventSink(({run})=>events.push(run));
    const {runId} = await execution.runPipeline(definition(mode));
    const deadline = Date.now()+5000;
    while (Date.now()<deadline) {
      const state = execution.getActiveRunSnapshot();
      if (!['running','paused'].includes(state.status)) break;
      if (!accepted && (reached || state.status==='paused')) {
        assert((await inspectCleanupTargets()).deferred);
        if (mode==='release-output') assert(!(await outputs.listPipelineOutputs()).some(row=>row.runId===runId));
        accepted=(await bridge.dispatch('hub_cancel_run',{runId})).cancelRequested;
        unblock();
      }
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    const end = execution.getActiveRunSnapshot();
    assert.equal(end.status,mode==='normal'?'completed':'cancelled',mode+' '+end.message);
    assert.equal(disposals,before+1);
    assert.throws(()=>execution.cancelPipelineRun(runId),/no active/);
    if (mode!=='normal') {
      assert(accepted && !events.some(e=>e.status==='completed'));
      const count = ['dispose','copy-output'].includes(mode)?1:0;
      assert.equal(end.terminalResults.length,count,mode);
      if (mode!=='dispose') assert.equal(end.nodeStates.output.status,'cancelled');
      assert.equal((await outputs.listPipelineOutputs()).filter(r=>r.runId===runId).length,count,mode);
    }
    console.log('Pipeline '+mode+' passed');
  }
}

(async()=>{
  try {
    await fs.ensureDir(configRoot);
    await cleanup();
    await media();
    await migration();
    await cancellation();
  } finally {
    Module._load = original;
    await fs.remove(root);
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
