const assert=require('node:assert/strict');
const fs=require('fs-extra'),path=require('path'),os=require('os');
const {fileURLToPath}=require('url');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'hub-072b-'));
process.env.APPDATA=path.join(root,'roaming');
process.env.LOCALAPPDATA=path.join(root,'local');
process.env.TEMP=process.env.TMP=root;
const service=name=>require('../electron/services/'+name);
const config=service('configService');
const paths={...config.buildManagedSubdirectoryPaths(root),managedRoot:root,configRoot:root};
config.getAppPaths=()=>paths;
config.ensureStorage=async()=>paths;
const art=service('pipelineArtifactService'),outputs=service('pipelineOutputStoreService');
const folders=service('pipelineOutputFolders');
const editor=()=>service('editorProjectService').createEditorProjectService(()=>paths);
const bridge=require('../electron/agent/operations.cjs').createOperations({
  editorProjects:editor(),listOutputs:outputs.listPipelineOutputs,runsRoot:()=>path.join(paths.runtimesRoot,'pipeline-runs')
});
const list=()=>bridge.dispatch('hub_outputs',{});
const ff=(...args)=>require('child_process').execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,
  ['-v','error','-y',...args],{windowsHide:true});
async function hyper(){
  const hf=service('hyperFramesProjectService'),options={managedRoot:root};
  const {project}=await hf.createHyperFramesProject({templateId:'blank',displayName:'QA'},options);
  const {projectId}=project;
  const React=require('react'),render=require('react-dom/server').renderToStaticMarkup;
  const code=require('esbuild').transformSync(fs.readFileSync(path.join(__dirname,'../src/components/HyperFramesProjectEditor.jsx'),'utf8'),{loader:'jsx',format:'cjs'}).code;
  let copied='',state,buttons={},effect;
  const api={
    getHyperFramesProjectEditorState:()=>hf.getHyperFramesProjectEditorState(projectId,options),
    ensureHyperFramesProjectAuthoringRuntime:()=>hf.ensureHyperFramesProjectAuthoringRuntime(projectId,options),
    saveHyperFramesProjectFile:x=>hf.saveHyperFramesProjectTextFile(projectId,x.relativePath,x.content,options),
    readHyperFramesProjectFile:x=>hf.readHyperFramesProjectTextFile(projectId,x.relativePath,options),
  };
  const window={confirm:()=>true,localAIHub:Object.fromEntries(Object.entries(api).map(([k,f])=>[k,async x=>({ok:true,data:await f(x)})]))};
  // Keep real React rendering and capture the handlers from the rendered tree.
  const hooks={...React,createElement(type,props,...children){
    if(type==='button')buttons[children[0]]=props;
    return React.createElement(type,props,...children);
  },useState(initial){
    return initial===null?[state,x=>{state=x;}]:React.useState(initial);
  },useEffect(fn){effect=fn;}};
  const mod={exports:{}};
  new Function('module','exports','require','window','navigator',code)(mod,mod.exports,()=>hooks,window,{clipboard:{writeText:x=>{copied=x;}}});
  const mount=()=>render(React.createElement(mod.exports.default,{project}));
  for(state of [null,{}, {authoringScaffold:{externalAiPrompt:' '},authoringRuntime:{}}]){
    mount();
    for(const label of ['Copy External-AI Prompt','Add Local Runtime','Insert Verified Scaffold'])assert(buttons[label].disabled);
  }
  effect();
  for(let i=0;i<200&&!state.authoringScaffold?.files;i++)await new Promise(r=>setTimeout(r,10));
  assert(mount().includes(state.authoringRuntime.relativePath));
  await buttons['Copy External-AI Prompt'].onClick();
  assert.equal(copied,hf.getHyperFramesAuthoringScaffold().externalAiPrompt);
  assert(copied.length>20);
  await buttons['Add Local Runtime'].onClick();
  assert(await fs.pathExists(path.join(hf.getHyperFramesProjectsRoot(options),projectId,state.authoringRuntime.relativePath)));
  await buttons['Insert Verified Scaffold'].onClick();
  for(const file of state.authoringScaffold.files){
    const actual=(await api.readHyperFramesProjectFile(file)).content;
    assert.equal(actual.replace(/\r\n/g,'\n'),file.content.replace(/\r\n/g,'\n'));
  }
  console.log('E: initial and loaded render, missing scaffold, clipboard, runtime and scaffold insertion passed');
}

async function damaged(){
  const svc=editor(),good=await svc.create({type:'photoEditor'}),bad=await svc.create({type:'sceneEditor'});
  const file=path.join(paths.projectsRoot,'editors',bad.id+'.json');
  const healthy=await art.ensureRunDirectories('neighbor'),broken=await art.ensureRunDirectories('broken');
  const save=dirs=>art.copyArtifactToOutput(art.createTextArtifact('text'),dirs,{title:'fixture'});
  await save(healthy);
  const target=(await save(broken)).filePath;
  await folders.assignRunFolder(broken.root,'Safe');
  const marker=path.join(broken.root,folders.marker);
  assert.equal((await list()).find(x=>x.runId==='broken').outputFolder,'Safe');
  for(const data of ['{"folder":','[]','{"folder":"Safe","outputs":{"a":12}}']){
    await fs.writeFile(file,data);
    await fs.writeFile(marker,data);
    const rows=await bridge.dispatch('hub_editor_projects',{});
    assert(rows.find(x=>x.id===bad.id).warning && rows.some(x=>x.id===good.id));
    assert(!(await editor().open(good.id)).missingSource);
    assert((await editor().list()).find(x=>x.id===bad.id).warning);
    const records=await list();
    assert.equal(records.find(x=>x.runId==='neighbor').outputFolder,'');
    const row=records.find(x=>x.runId==='broken');
    assert(row.folderWarning && row.outputFolder===null);
    await assert.rejects(outputs.moveOutputToFolder(target,'Other'));
    await assert.rejects(outputs.deletePipelineOutput(target,{deleteMode:'permanent'}));
    await assert.rejects(outputs.deleteOutputFolder('Safe',{deleteMode:'permanent'}));
    await assert.rejects(folders.assignRunFolder(broken.root,'Other'));
    for(const f of [marker,file])assert.equal(await fs.readFile(f,'utf8'),data);
    assert(await fs.pathExists(target));
  }
  // Simulate a record changing after enumeration but before it can be parsed.
  await fs.writeJson(marker,{folder:'Safe'});
  const read=fs.readJson;
  fs.readJson=async (name,...args)=>{
    if(name===marker)await fs.writeFile(marker,'{');
    return read(name,...args);
  };
  try{
    assert((await list()).find(row=>row.runId==='broken').folderWarning);
  }finally{fs.readJson=read;}
  delete require.cache[require.resolve('../electron/services/pipelineOutputStoreService')];
  assert((await service('pipelineOutputStoreService').listPipelineOutputs()).find(x=>x.runId==='broken').folderWarning);
  await fs.writeJson(marker,{folder:''});
  assert.equal((await folders.readMembership(broken.root)).folder,'');
  console.log('F: damaged neighbors, fresh service, MCP warnings and safe mutation failures passed');
}

async function metadata(){
  const dirs=await art.ensureRunDirectories('metadata');
  const save=a=>art.copyArtifactToOutput(a,dirs,{title:'Final'});
  const generation={backend:'fixture',model:'test',seed:12345,prompt:'blue'};
  const trim={startSeconds:1},stitch={sourceItemCount:2};
  const cases=[
    ['png',{imageGeneration:generation,imageNormalization:{backend:'fixture'},videoFrameExtraction:{timestampSeconds:1},mediaEdit:{recipe:{sourceOpacity:0.7}}}],
    ['wav',{audio:{durationSeconds:1},audioNormalization:{sampleRate:44100},audioExtraction:{durationSeconds:1},audioStitch:stitch,mediaTrim:trim}],
    ['mp4',{videoGeneration:generation,videoNormalization:{width:64},videoStitch:stitch,mediaTrim:trim,hyperFramesRender:{projectId:'test'},subtitleBurn:{captionSource:{filePath:'a.srt'}},compositionExport:{recipeId:'test'}}],
    ['mp4',{compositionExport:{recipeId:'legacy'}}],
    ['srt',{subtitleExport:{captionSource:{filePath:'a.txt'}}}],
  ];
  async function reopen(saved){
    const row=(await list()).find(x=>x.outputPath===saved.filePath);
    const {output}=await bridge.dispatch('hub_read_output',{outputId:row.id});
    assert.equal(output.artifact.filePath,saved.filePath);
    assert.deepEqual(output.artifact.metadataPaths,saved.metadataPaths);
    return output.artifact;
  }
  for(const [ext,fields] of cases){
    const file=path.join(root,'example.'+ext);
    if(ext==='png')await fs.copy(path.join(__dirname,'../electron/resources/editor-canvas.png'),file);
    else if(ext==='wav')ff('-f','lavfi','-i','anullsrc','-t','0.1',file);
    else if(ext==='mp4')video(file,'red');
    else await fs.writeFile(file,'1\n00:00:00,000 --> 00:00:01,000\nQA');
    const saved=await save(await art.buildFileArtifact(file,fields));
    const current=await reopen(saved);
    for(const key of Object.keys(fields)){
      assert(saved[key],key);
      assert.deepEqual(current[key],saved[key],key);
    }
    if(ext==='png')assert.equal(current.imageGeneration.seed,12345);
    if(fields.videoNormalization)assert.equal(current.width,saved.width);
  }
  const legacy=path.join(dirs.outputsDir,'legacy.png');
  await fs.copy(path.join(root,'example.png'),legacy);
  const side=path.join(dirs.outputsDir,'legacy.image.json');
  await fs.writeJson(side,{fileName:'wrong.png',filePath:'wrong.png',imageGeneration:{model:'saved',seed:8}});
  const reopened=(await list()).find(x=>x.outputPath===legacy);
  assert.equal(reopened.artifact.filePath,legacy);
  assert.equal(reopened.artifact.imageGeneration.seed,8);
  await fs.writeJson(side,{imageGeneration:{model:'older'}});
  assert.deepEqual((await list()).find(x=>x.outputPath===legacy).artifact.imageGeneration,{model:'older'});
  await fs.copy(legacy,path.join(dirs.outputsDir,'legacy.jpg'));
  assert(!(await list()).find(x=>x.outputPath===legacy).artifact.imageGeneration);
  assert.deepEqual((await outputs.buildPipelineOutputDeletionPreview(legacy)).preservedMetadata,[side]);
  const text=await save(art.createTextArtifact('qa',{imageAnalysis:{model:'vision-fixture'},transcription:{model:'speech'}}));
  const item=await reopen(text);
  assert.equal(item.imageAnalysis.model,'vision-fixture');
  assert.equal(item.transcription.model,'speech');
  await fs.writeFile(text.metadataPaths[1],'{');
  const again=(await list()).find(x=>x.outputPath===text.filePath).artifact;
  assert(!again.imageAnalysis && again.metadataPaths.length===1);
  assert(!(await reopen(await save(art.createTextArtifact('plain')))).imageAnalysis);
  console.log('G: save/list/MCP readback across media, text, subtitles and malformed sidecars passed');
}

function video(file,color){
  ff('-f','lavfi','-i','color='+color+':s=64x64:r=30:d=0.5','-c:v','libx264',file);
}
async function proxies(){
  const svc=editor(),filePath=path.join(root,'source.mp4'),other=path.join(root,'other.mp4');
  video(filePath,'red');video(other,'blue');
  const create=()=>svc.create({type:'sceneEditor',timelineWorkspace:true,filePath});
  const p=await create(),request={projectId:p.id,revision:p.revision,size:360};
  const proxy=async(extra={})=>fileURLToPath((await svc.proxy({...request,...extra})).url);
  function color(file,channel,time=0){
    const rgb=ff('-ss',String(time),'-i',file,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','-');
    assert(rgb[channel]>220,JSON.stringify([...rgb]));
  }
  const red=await proxy();color(red,0);
  const stamp=(await fs.stat(red)).mtimeMs;
  assert.equal(await proxy(),red);assert.equal((await fs.stat(red)).mtimeMs,stamp);
  video(filePath,'blue');
  const blue=await proxy();assert.notEqual(red,blue);color(blue,2);
  assert(!await fs.pathExists(red));
  assert.notEqual(await proxy({size:640}),blue);
  assert.notEqual(await proxy({projectId:(await create()).id}),blue);
  const recipe=p.recipe,clips=recipe.timeline.tracks[0].clips;
  clips.push({...clips[0],filePath:other,id:require('crypto').randomUUID()});
  const next=await svc.change({projectId:p.id,revision:p.revision,action:'edit',recipe});
  await assert.rejects(proxy(),/latest/);
  request.revision=next.revision;
  color(await proxy(),2,0.65);
  video(other,'red');color(await proxy(),0,0.65);
  const render=service('editorSequenceRender'),real=render.renderSequence;
  render.renderSequence=async(...args)=>{await real(...args);video(other,'blue');};
  try{await assert.rejects(proxy({size:720}),/changed/);}finally{render.renderSequence=real;}
  assert(!(await fs.readdir(path.dirname(blue))).some(x=>x.includes('-720-')));
  const first=assert.rejects(proxy({token:'first'}),/canceled/);
  const second=proxy({token:'second'});
  await first;color(await second,2,0.65);
  const canceled=assert.rejects(proxy({token:'stop'}),/canceled/);
  await svc.proxy({...request,token:'stop',cancel:true});await canceled;
  await fs.unlink(other);await assert.rejects(proxy(),/missing/i);
  console.log('H: decoded source and secondary clip pixels, reuse, invalidation, render race and cancellation passed');
}

async function composition(){
  const dirs=await art.ensureRunDirectories('compositions');
  assert.equal(art.createCompositionArtifact({}).composition.compositionMode,'imageSlideshow');
  for(const [compositionMode,id] of Object.entries({imageSlideshow:'image-sequence-optional-audio-bed',videoSequence:'video-sequence-optional-audio-bed',singleVideoMix:'single-video-audio-mix'})){
    for(const spec of [{},{recipeId:'explicit'},{recipeLabel:'label'},{recipeId:'  ',recipeLabel:' '},{recipeId:'custom',recipeLabel:'custom label'}]){
      const a=art.createCompositionArtifact({compositionMode,...spec});
      const recipe=a.composition;
      assert.equal(recipe.recipeId,spec.recipeId?.trim()||id);
      assert(recipe.recipeLabel);
      if(spec.recipeLabel?.trim())assert.equal(recipe.recipeLabel,spec.recipeLabel);
      const saved=await art.copyArtifactToOutput(a,dirs,{title:'Mix'});
      const listed=(await list()).find(x=>x.outputPath===saved.directoryPath);
      assert.equal(listed.artifact.composition.recipeLabel,recipe.recipeLabel);
      assert.equal(listed.artifact.composition.recipeId,recipe.recipeId);
    }
  }
  const legacy=path.join(dirs.outputsDir,'legacy','manifest.json');
  await fs.outputJson(legacy,{kind:'composition',compositionMode:'videoSequence',tracks:[]});
  const reopened=(await list()).find(x=>x.artifact.manifestPath===legacy);
  assert.equal(reopened.artifact.composition.recipeId,'video-sequence-optional-audio-bed');
  console.log('I: all composition modes and absent, partial, blank and explicit recipes passed');
}
(async()=>{
  try{
    for(const test of [hyper,damaged,metadata,proxies,composition]){
      try{await test();}catch(error){console.error(test.name,error);process.exitCode=1;}
    }
  }finally{await fs.remove(root);}
})();
