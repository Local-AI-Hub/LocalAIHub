const assert = require('assert/strict');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const Module = require('module');
const { spawn } = require('child_process');
const { promisify } = require('util');
const execFile = promisify(require('child_process').execFile);
const extract = require('extract-zip');
const net = require('net');
const { createBridge } = require('../electron/agent/bridge.cjs');
const { callBridge } = require('../electron/agent/client.cjs');
const { createOperations } = require('../electron/agent/operations.cjs');
const { TOOLS } = require('../electron/agent/contracts.cjs');
const schema = require('../electron/shared/pipelineSchema.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localaihub-agent-test-'));
const runtimeRoot = path.join(root, 'runtimes');
let configState = { hardware: { vramMb: 6144, systemRamMb: 16312 }, agentAccessEnabled: false };
const config = { updateConfig: async updater => { configState = updater(configState); return configState; }, ensureStorage: async () => fs.ensureDir(runtimeRoot), getAppPaths: () => ({ configRoot: root, runtimesRoot: runtimeRoot,projectsRoot:path.join(root,'projects'),tempRoot:path.join(root,'temp') }), listGraphWorkflowPresets: async () => [], listPromptStyles: async () => [], readConfig: async () => configState };
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  const owner = String(parent?.filename || '').replace(/\\/g, '/');
  if (request === 'electron') return { app: { getPath: () => root, getVersion: () => 'test', isPackaged: false }, nativeImage: null };
  if (request === './configService' && owner.includes('/electron/services/')) return config;
  if (owner.endsWith('/electron/services/pipelineExecutionService.js')) {
    if (request === './providerRegistry') return { initializeProviderRegistry: async () => {} };
    if (request === './providerService') return { listProviderConnections: async () => [] };
    if (request === './toolRegistry') return { getToolCatalog: () => [{ id: 'ollama', name: 'Ollama', compatibility: { minimumVramMb: 2048, recommendedVramMb: 4096, minimumRamMb: 4096, recommendedRamMb: 8192 } }] };
    if (request === './toolStateService') return { buildMergedToolStateList: async () => [], getResolvedToolState: async () => null };
    if (request === './modelService') return { listDownloadedModels: async () => [] };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const execution = require('../electron/services/pipelineExecutionService');
const store = require('../electron/services/pipelineStoreService');
const { listPipelineOutputs } = require('../electron/services/pipelineOutputStoreService');
const operations = createOperations({ studio:require('../electron/services/studioService').studio, editorProjects:require('../electron/services/editorProjectService'), humanizeError:e=>e.message, version: 'test', schema, execution, store, readConfig: config.readConfig, listTools: async () => [{ id: 'test', name: 'Test', status: 'stopped' }], listModels: async () => [], listOutputs: listPipelineOutputs, runsRoot: () => path.join(runtimeRoot, 'pipeline-runs') });
execution.setPipelineEventSink(({ run }) => operations.remember(run));
const descriptorPath = path.join(root, 'agent-connection.json');
const bridge = createBridge({ dispatch: operations.dispatch, descriptorPath, sanitizeError: e => e.message });
const call = (method, params = {}) => callBridge(method, params, descriptorPath);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitRun(id) {
  for (let i = 0; i < 200; i++) { const run = await call('hub_run_status', {detail:'full', runId: id }); if (!['running', 'paused'].includes(run.status)) return run; await delay(20); }
  throw Error('Pipeline did not finish.');
}
function mcpClient(serverPath) {
  const child = spawn(process.execPath, [serverPath], { windowsHide: true, env: { ...process.env, LOCALAIHUB_AGENT_CONNECTION: descriptorPath }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '', sequence = 0, stderr = '';
  const pending = new Map();
  child.stderr.on('data', b => { stderr += b; });
  child.stdout.on('data', b => {
    buffer += b;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const reply = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
      const handler = pending.get(reply.id); if (handler) { pending.delete(reply.id); handler(reply); }
    }
  });
  return { child, stderr: () => stderr, request(method, params) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('MCP request timed out: '+method+' '+stderr)), 10000);
      pending.set(id, value => { clearTimeout(timer); resolve(value); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params })+'\n');
    });
  } };
}
async function verifyEditorProjects(client) {
  const source = path.join(root,'plate.png');
  const relocated = path.join(root,'relocated.png');
  await execFile(require('ffmpeg-ffprobe-static').ffmpegPath,['-loglevel','error','-f','lavfi','-i','testsrc2=size=160x120','-frames:v','1',source],{windowsHide:true});
  const photo = await call('hub_editor_create',{detail:'full',type:'photoEditor',filePath:source,name:'Original plate'});
  let doc = photo;
  const send=async (project,action,fields)=>{
    const response=await client.request('tools/call',{name:'hub_editor_update',arguments:{detail:'full',projectId:project.id,revision:project.revision,action,...fields}});
    assert(!response.result.isError,JSON.stringify(response.result.content[0]));
    return response.result.structuredContent.result;
  };
  const blank=await call('hub_editor_create',{detail:'full',type:'photoEditor',name:'Media bin verification'});
  const binProject=await send(blank,'importMedia',{files:[source]});
  const placed=await send(binProject,'batch',{operations:[{kind:'placeAsset',assetId:binProject.media.find(a=>a.filePath===source).id}]});
  assert.equal(placed.recipe.strokes.length,1);
  const masked=await send(placed,'batch',{operations:[{kind:'patchLayer',id:placed.recipe.strokes[0].id,patch:{effects:{mask:{shape:'ellipse',points:[[0,0],[1,1]]}}}}]});
  assert.equal(masked.recipe.strokes[0].effects.mask.shape,'ellipse');
  const change = async (action,extra={}) => doc = await call('hub_editor_update',{detail:'full',projectId:doc.id,revision:doc.revision,action,...extra});
  await change('edit',{recipe:{crop:{x:0.25,y:0,width:0.5,height:1},strokes:[{color:'#008877',width:0.02,points:[[0.3,0.2],[0.6,0.5]]}]}});
  const layerId=doc.layers[1].id;
  const fresh = require('../electron/services/editorProjectService').createEditorProjectService(config.getAppPaths);
  assert.equal((await fresh.open(doc.id)).layers[1].id,layerId);
  assert(doc.dirty);
  await assert.rejects(call('hub_editor_update',{detail:'full',action:'save',projectId:doc.id,revision:photo.revision}),/revision/);
  await change('undo'); assert.equal(doc.layers.length,1);
  await change('redo'); assert.equal(doc.layers[1].id,layerId);
  await change('save',{name:'Edited plate'}); assert.equal(doc.dirty,false);
  const copy = await call('hub_editor_update',{detail:'full',action:'saveAs',projectId:doc.id,revision:doc.revision,name:'Copy'});
  assert.notEqual(copy.id,doc.id);
  await fs.rename(source,relocated);
  assert((await call('hub_editor_open',{projectId:doc.id})).missing);
  await change('relink',{filePath:relocated}); assert.equal(doc.asset.id,photo.asset.id);
  await change('restore'); assert(doc.missing);
  await change('relink',{filePath:relocated});
  const preview = await client.request('tools/call',{name:'hub_editor_preview',arguments:{projectId:doc.id}});
  assert.equal(preview.result.content[1]?.type,'image',JSON.stringify(preview.result.content[0]));
  assert.equal(preview.result.structuredContent.result.streams[0].width,80);
  async function exported(project) {
    const args={projectId:project.id,revision:project.revision,requestId:'export-'+project.id};
    const {jobId} = await call('hub_editor_export',args);
    assert.equal((await call('hub_editor_export',args)).jobId,jobId);
    let job;
    for(let i=0;i<150;i++) {
      job=await call('hub_job_status',{jobId});
      if(job.status!=='running')break;
      await delay(40);
    }
    assert.equal(job.status,'completed',JSON.stringify(job.error));
    return (await call('hub_outputs',{runId:job.result.runId}))[0];
  }
  const out = await exported(doc);
  assert.equal(out.artifact.mediaEdit.projectId,doc.id);
  assert.equal((await call('hub_editor_create',{detail:'full',type:'photoEditor',outputId:out.id,reopen:true})).id,doc.id);
  const sidecarPath=out.outputPath.replace(/\.png$/,'.image.json');
  const legacy=await fs.readJson(sidecarPath);
  delete legacy.mediaEdit.projectId;
  await fs.writeJson(sidecarPath,legacy);
  const migrated=await call('hub_editor_create',{detail:'full',type:'photoEditor',outputId:out.id,reopen:true});
  assert.notEqual(migrated.id, doc.id);
  assert.equal(migrated.asset.filePath,relocated);
  assert.deepEqual(migrated.recipe.crop,doc.recipe.crop);
  const cameraFile=path.join(path.dirname(source),'native-rate.mkv');
  await execFile(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error','-f','lavfi','-i','testsrc2=size=160x120:rate=60000/1001','-frames:v','40','-c:v','ffv1',cameraFile],{windowsHide:true});
  assert.equal((await call('hub_studio_generation',{action:'status'})).status,'idle');
  assert.equal((await call('hub_capture_setup',{action:'status'})).job.state,'idle');
  assert((await call('hub_facial_animation',{action:'expressions'})).presets.some(p=>p.name==='Smile'));
  const takeScene=await call('hub_studio_edit',{detail:'full',action:'create',name:'Reference delivery'});
  const linkedTake=await call('hub_performance_edit',{action:'link',projectId:takeScene.id,revision:1,filePath:cameraFile});
  const sheetResult=await client.request('tools/call',{name:'hub_performance_view',arguments:{action:'sheet',projectId:takeScene.id,revision:linkedTake.revision,frame:0,count:3,step:2}});
  assert.equal(sheetResult.result.isError,false,JSON.stringify(sheetResult.result.content[0]));
  assert.equal(sheetResult.result.content[1].mimeType,'image/jpeg');
  assert.deepEqual(sheetResult.result.structuredContent.result.frames.map(f=>f.frame),[0,2,4]);
  assert(!sheetResult.result.structuredContent.result.preview);
  const native=await call('hub_editor_create',{detail:'full',type:'sceneEditor',filePath:cameraFile,timelineWorkspace:true});
  assert.equal(native.recipe.timeline.settings.fps,60000/1001);
  assert.equal(native.recipe.timeline.tracks[0].clips[0].frames,40);
  const scene=await call('hub_editor_create',{detail:'full',type:'sceneEditor',outputId:out.id,recipe:{duration:0.3}});
  const sequence=(await fresh.open(scene.id)).sequence;
  assert.equal(sequence.tracks[0].clips[0].assetId,scene.asset.id);
  assert.equal(sequence.tracks[0].id,scene.sequence.tracks[0].id);
  const frame=await call('hub_editor_preview',{projectId:scene.id,timeSeconds:0.2});
  assert.equal(frame.timeSeconds,0.2);
  assert((await exported(scene)).outputPath.endsWith('.mp4'));
  const uuid=require('crypto').randomUUID;
  await change('edit',{recipe:{...doc.recipe,strokes:[...doc.recipe.strokes,{shape:'text',points:[[0.1,0.2]],text:'Two\nlines',font:'Georgia',fontSize:0.08,width:0.01,color:'#ffcc99',locked:true}]}});
  assert.equal((await fresh.open(doc.id)).recipe.strokes.at(-1).text,'Two\nlines');
  await assert.rejects(()=>change('edit',{recipe:{...doc.recipe,strokes:doc.recipe.strokes.slice(0,-1)}}),/unlock/i);
  const timeline={id:sequence.id,tracks:[{id:sequence.tracks[0].id,kind:'visual',locked:true,clips:[{id:sequence.tracks[0].clips[0].id,inFrame:0,frames:3},{id:uuid(),filePath:relocated,inFrame:0,frames:5}]},...['narration','music'].map(kind=>({id:uuid(),kind,clips:[]}))]};
  const multi=await call('hub_editor_update',{detail:'full',projectId:scene.id,revision:scene.revision,action:'edit',recipe:{...scene.recipe,timeline}});
  assert.equal(multi.sequence.tracks[0].clips[0].assetId,scene.asset.id);
  const shortened=structuredClone(multi.recipe);
  shortened.timeline.tracks[0].clips.pop();
  await assert.rejects(()=>call('hub_editor_update',{detail:'full',projectId:scene.id,revision:multi.revision,action:'edit',recipe:shortened}),/unlock/i);
  const unlocked=structuredClone(multi.recipe);
  unlocked.timeline.tracks[0].locked=false;
  await call('hub_editor_update',{detail:'full',projectId:scene.id,revision:multi.revision,action:'edit',recipe:unlocked});
  const clipInfo=await call('hub_editor_clip_info',{filePath:relocated});
  assert(clipInfo.width>0 && clipInfo.height>0 && clipInfo.frames>0);
  const multiFrame=await call('hub_editor_preview',{projectId:scene.id,timeSeconds:0.12});
  assert.equal(multiFrame.timeSeconds,4/30);
  const box={color:'#ffffff',width:.02,points:[[.1,.1],[.8,.8]]};
  const precise=await call('hub_editor_create',{detail:'full',type:'photoEditor',filePath:relocated,recipe:{
    crop:{x:.1,y:.1,width:.8,height:.8},imageSize:{width:240,height:120},canvasSize:{width:320,height:180},guides:[{axis:'x',position:.5}],
    strokes:[{...box,shape:'image',filePath:relocated},{...box,shape:'rectangle',dashed:true},{...box,shape:'ellipse'},
    {...box,points:[[.2,.3]],shape:'text',font:'Arial',text:'Title',fontSize:.1,outline:'#000000',shadow:'#114477'}]}});
  assert.deepEqual((await fresh.open(precise.id)).recipe,precise.recipe);
  const thumbnail=await exported(precise);
  const ff=require('ffmpeg-ffprobe-static');
  const probe=async file=>JSON.parse((await execFile(ff.ffprobePath,['-v','error','-show_streams','-of','json',file])).stdout).streams[0];
  const thumb=await probe(thumbnail.outputPath);
  assert.deepEqual([thumb.width,thumb.height],[320,180]);
  const finish=await call('hub_editor_create',{detail:'full',type:'photoEditor',filePath:relocated,recipe:{
    adjustments:{temperature:.5,brightness:.2,mask:[{radius:.12,points:[[.5,.5]]}]},
    delivery:{width:128,height:72,format:'webp',quality:85}}});
  const finished=await exported(finish);
  assert.equal(path.extname(finished.outputPath),'.webp');
  assert.deepEqual(finished.artifact.mediaEdit.recipe,finish.recipe);
  const deliveredScene=await call('hub_editor_create',{detail:'full',type:'sceneEditor',filePath:relocated,recipe:{
    timeline,delivery:{width:320,height:180,fps:60,startFrame:1,endFrame:6}}});
  const rangeResponse=await client.request('tools/call',{name:'hub_editor_audition',arguments:{projectId:deliveredScene.id,revision:deliveredScene.revision,startFrame:1,endFrame:6}});
  assert(!rangeResponse.result.isError,JSON.stringify(rangeResponse.result.content[0]));
  assert.deepEqual(rangeResponse.result.content.map(c=>c.type),['text','audio','resource_link']);
  assert(rangeResponse.result.structuredContent.result.waveform.length>0);
  const film=await probe((await exported(deliveredScene)).outputPath);
  assert.deepEqual([film.width,film.height,film.r_frame_rate,Number(film.nb_frames)],[320,180,'60/1',10]);
  const sample=(x,y)=>call('hub_editor_sample_color',{projectId:precise.id,revision:precise.revision,x,y});
  assert.equal((await sample(0,0)).alpha,0);
  assert.equal((await sample(160,90)).alpha,255);
  const groupId=uuid();
  const groupRecipe={...precise.recipe,sourceOpacity:0,strokes:[{...box,id:uuid(),shape:'rectangle',groupId,opacity:.5},{...box,id:uuid(),shape:'ellipse',groupId,opacity:.25}]};
  const group=await call('hub_editor_update',{detail:'full',projectId:precise.id,revision:precise.revision,action:'edit',recipe:groupRecipe});
  const moved=await call('hub_editor_update',{detail:'full',projectId:group.id,revision:group.revision,action:'moveGroup',groupId,dx:.05,dy:.04});
  for(const [i,layer] of (await fresh.open(group.id)).recipe.strokes.entries()){
    assert.equal(layer.groupId,groupId);assert.equal(layer.opacity,groupRecipe.strokes[i].opacity);
    assert(Math.abs(layer.points[0][0]-.15)<1e-8&&Math.abs(layer.points[0][1]-.14)<1e-8);
  }
  const flat=await call('hub_editor_create',{detail:'full',type:'photoEditor',filePath:relocated,recipe:{sourceOpacity:0,strokes:[
    {shape:'image',filePath:relocated,width:.01,color:'#ffffff',points:[[0,0],[1,1]],opacity:.5}]}});
  const alpha=await call('hub_editor_sample_color',{projectId:flat.id,revision:flat.revision,x:80,y:60});
  assert(Math.abs(alpha.alpha-128)<=1,'Half-opacity image layer must preserve alpha over a transparent source.');
  await call('hub_editor_update',{detail:'full',projectId:moved.id,revision:moved.revision,action:'undo'});
  const cap=require('../electron/shared/editorCaptions.cjs');
  for(const [ext,content] of [['srt','1\n00:00:00,000 --> 00:00:00,400\nFirst cue'],['vtt','WEBVTT\n\n00:00.000 --> 00:00.400\nFirst cue']]){
    const filePath=path.join(root,'captions.'+ext);
    await fs.writeFile(filePath,content);
    assert.equal((await call('hub_editor_import_captions',{filePath})).cues[0].text,'First cue');
  }
  const transcript={kind:'text',transcription:{segments:[{start:0,end:.8,text:'first SECOND',words:[{word:'first',start:0,end:.28},{word:' SECOND',start:.301,end:.75}]}]}};
  const handoff=await require('../electron/services/editorCaptionImport').attachCaptions({...scene.recipe,duration:1},transcript,{kind:'image'});
  const captions=handoff.timeline.captions,original=captions.cues[0];
  captions.cues=cap.splitCue(original,1,original.words[1].start,uuid);
  captions.style.size=14;
  assert.equal(captions.cues[1].start,.301);
  const t={...handoff.timeline,settings:{width:320,height:180,fps:24}};
  t.tracks[0].clips[0].frames=24;
  t.tracks[0].clips[0].end=t.tracks[0].clips[0].start;
  const timed=await call('hub_editor_create',{detail:'full',type:'sceneEditor',filePath:relocated,recipe:{...handoff,timeline:t}});
  assert.deepEqual((await fresh.open(timed.id)).recipe.timeline.captions,captions);
  const movie=await exported(timed);
  const stream=await probe(movie.outputPath);
  assert.deepEqual([stream.width,stream.height,stream.r_frame_rate,Number(stream.nb_frames)],[320,180,'24/1',24]);
  const raw=async file=>(await execFile(ff.ffmpegPath,['-v','error','-i',file,'-vf','crop=320:52:0:128,format=gray','-f','rawvideo','pipe:1'],{encoding:'buffer',maxBuffer:2000000})).stdout;
  const pixels=await raw(movie.outputPath),stride=320*52;
  function diff(a,b){let sum=0;for(let i=0;i<stride;i++)sum+=Math.abs(pixels[a*stride+i]-pixels[b*stride+i]);return sum/stride;}
  assert(diff(7,8)>diff(6,7)+1,'Caption must switch on the first 24 fps frame at or after the second word.');
  assert(diff(19,20)>diff(18,19)+1,'Caption must disappear on the first frame after the cue ends.');
  const imported=require('../electron/services/editorCaptionImport');
  const burn=await imported.burnedEdit({sourceVideoPath:movie.outputPath,editableCues:transcript.transcription.segments});
  assert.equal(burn.recipe.timeline.captions.cues[0].words[1].start,.301);
  const sourceNode=schema.createNode('imageInput',{config:{filePath:relocated}});
  const subs=schema.createNode('fileInput',{config:{filePath:path.join(root,'captions.vtt')}});
  const editor=schema.createNode('sceneEditor',{config:{review:true,recipe:{duration:1}}});
  const endNode=schema.createNode('videoOutput');
  const graph=schema.createEmptyPipeline({id:'verify-caption-entry',name:'Caption handoff',nodes:[sourceNode,subs,editor,endNode],
    edges:[schema.createEdge(sourceNode.id,'image',editor.id,'visual'),schema.createEdge(subs.id,'file',editor.id,'captions'),schema.createEdge(editor.id,'video',endNode.id,'video')]});
  await call('hub_save_pipeline',{definition:graph});
  const run=await call('hub_run_pipeline',{pipelineId:graph.id,requestId:'caption-handoff'});
  for(let i=0;i<200&&execution.getActiveRunSnapshot()?.status==='running';i++)await delay(25);
  const review=execution.getActiveRunSnapshot()?.pendingValidation;
  assert(review?.reviewContext?.projectId,JSON.stringify(execution.getActiveRunSnapshot()).slice(-1500));
  const reviewDoc=await fresh.open(review.reviewContext.projectId);
  assert.equal(reviewDoc.recipe.timeline.captions.cues[0].text,'First cue');
  await call('hub_review_decision',{runId:run.runId,requestId:review.requestId,decision:'pass'});
  assert.equal((await waitRun(run.runId)).status,'completed');
  assert((await call('hub_editor_projects')).some(p=>p.id===copy.id));
}

async function main() {
  let client;
  try {
    await assert.rejects(() => call('hub_status'), /enable Agent access/);
    await bridge.start();
    assert.equal((await call('hub_tools'))[0].id, 'test');
    await assert.rejects(() => call('hub_status', { unwanted: true }), /Unknown argument/);
    await assert.rejects(() => call('eval', {}), /not supported/);
    const descriptor = await fs.readJson(descriptorPath);
    const unauthorized = await new Promise((resolve, reject) => {
      const socket = net.createConnection(descriptor.endpoint); let text='';
      socket.on('error',reject); socket.on('connect',()=>socket.write(JSON.stringify({token:'bad',method:'hub_status'})+'\n')); socket.on('data',b=>{text+=b}); socket.on('end',()=>resolve(JSON.parse(text)));
    });
    assert.equal(unauthorized.error.code, 'UNAUTHORIZED');
    for (const { type } of await call('hub_node_types')) {
      const info = await call('hub_node_types', { type });
      assert.deepEqual(Object.keys(info.configSchema.properties), Object.keys(schema.getDefaultNodeConfig(type)));
    }
    const rvcConfig = { executionMode: 'localTool', operationId: 'audioTransform', toolId: 'rvc', rvcInference: { pitchChange: -5, indexRate: 0 } };
    const preview = await call('hub_node_types', { type: 'llmPrompt', config: rvcConfig });
    assert.deepEqual(preview.configuredPorts.outputs.map(port => port.id), ['audio']);
    assert.equal(preview.sampleNode.config.rvcInference.indexRate, 0);
    assert.equal(preview.configSchema.properties.rvcInference.properties.pitchMethod.enum.includes('harvest'), true);
    for (const [types, expected] of [
      [['textInput', 'llmPrompt'], [0, 'text', 1, 'prompt']],
      [['imageInput', 'textInput', 'imageOutput'], [0, 'image', 2, 'image']],
      [['textInput'], null],
      [['llmPrompt', 'imageOutput'], null],
      [['textInput', 'imageOutput'], null],
    ]) {
      const { pipeline, edgeExample } = await call('hub_create_draft', { name: 'Draft connections', types });
      assert.deepEqual(pipeline.edges, []);
      if (expected) {
        const [from, output, to, input] = expected;
        assert.deepEqual(edgeExample.source, { nodeId: pipeline.nodes[from].id, portId: output });
        assert.deepEqual(edgeExample.target, { nodeId: pipeline.nodes[to].id, portId: input });
        assert.equal(schema.buildPipelineGraph({ ...pipeline, edges: [edgeExample] }).edges.length, 1);
      } else {
        assert.equal(edgeExample, null);
      }
    }
    const configured = (await call('hub_create_draft', { name: 'Configuration roundtrip', types: ['llmPrompt', 'collectionMap'] })).pipeline;
    configured.nodes[0].config = rvcConfig;
    configured.nodes[1].config.perItemValidation.ollamaOptions = { temperature: 0, seed: 7 };
    await call('hub_save_pipeline', { definition: configured });
    const saved = await call('hub_get_pipeline', { pipelineId: configured.id });
    assert.deepEqual(saved.nodes[0].config.rvcInference, rvcConfig.rvcInference);
    assert.deepEqual(saved.nodes[1].config.perItemValidation.ollamaOptions, { temperature: 0, seed: 7 });
    configured.nodes[0].config.rvcInference.indexRate = 2;
    await assert.rejects(call('hub_validate_pipeline', { definition: configured }), /indexRate/);
    const draft = (await call('hub_create_draft', { name: 'Agent verification', types: ['textInput', 'textOutput'] })).pipeline;
    draft.nodes[0].config.text = 'A real pipeline through the agent bridge.';
    draft.edges = [schema.createEdge(draft.nodes[0].id, 'text', draft.nodes[1].id, 'text')];
    const analysis = await call('hub_validate_pipeline', { definition: draft });
    assert.equal(analysis.executable, true, JSON.stringify(analysis.issues));
    assert.deepEqual((await execution.analyzeWithCurrentContext(draft)).context.hardware, configState.hardware);
    configState.hardware = null;
    assert.equal((await execution.analyzeWithCurrentContext(draft)).context.hardware, null);
    configState.hardware = { vramMb: 6144, systemRamMb: 16312 };
    const hardwareDraft = schema.createEmptyPipeline();
    const inputNode = schema.createNode('textInput');
    const modelNode = schema.createNode('llmPrompt');
    const outputNode = schema.createNode('textOutput');
    modelNode.config = { ...modelNode.config, executionMode: 'ollama', toolId: 'ollama', model: 'test' };
    hardwareDraft.nodes = [inputNode, modelNode, outputNode];
    hardwareDraft.edges = [schema.createEdge(inputNode.id, 'text', modelNode.id, 'text'), schema.createEdge(modelNode.id, 'text', outputNode.id, 'text')];
    assert.equal((await call('hub_validate_pipeline', { definition: hardwareDraft })).nodeSummaries[modelNode.id].compatibility.label, 'Recommended');
    configState.hardware = null;
    assert.equal((await call('hub_validate_pipeline', { definition: hardwareDraft })).nodeSummaries[modelNode.id].compatibility.label, 'Hardware unknown');
    configState.hardware = { vramMb: 6144, systemRamMb: 16312 };
    draft.runSettings = {...draft.runSettings,outputFolder:'Bridge project'};
    await call('hub_save_pipeline', { definition: draft });
    await assert.rejects(() => call('hub_save_pipeline', { definition: draft }), /already exists/);
    assert.equal((await call('hub_get_pipeline', { pipelineId: draft.id })).name, draft.name);
    const [a,b] = await Promise.all([call('hub_run_pipeline', { pipelineId:draft.id,requestId:'once' }),call('hub_run_pipeline', { pipelineId:draft.id,requestId:'once' })]);
    assert.equal(a.runId,b.runId);
    assert.equal((await waitRun(a.runId)).status, 'completed');
    await assert.rejects(()=>call('hub_run_pipeline',{pipelineId:'different',requestId:'once'}),/another pipeline/);
    const outputs = await call('hub_outputs', {runId:a.runId});
    assert.equal(outputs[0].outputFolder,'Bridge project');
    assert(outputs.length>0);
    const content = await call('hub_read_output',{outputId:outputs[0].id});
    assert(content.text.includes('A real pipeline'));
    assert(!content.output.summary.startsWith('Transcript'), 'Plain text must not be labeled as a transcript.');
    const artifacts = require('../electron/services/pipelineArtifactService');
    assert(artifacts.summarizeArtifact(artifacts.createTextArtifact('spoken words', { transcription: { backend: 'whisper' } })).includes('Whisper transcript'));
    await assert.rejects(()=>call('hub_read_output',{outputId:'../private'}),/could not be found/);
    // Concurrent UI/service calls must be blocked before async preflight completes.
    const starts=await Promise.allSettled([execution.runPipeline(draft),execution.runPipeline(draft)]);
    assert.equal(starts.filter(r=>r.status==='fulfilled').length,1);
    assert.match(starts.find(r=>r.status==='rejected').reason.message,/already running/);
    await waitRun(starts.find(r=>r.status==='fulfilled').value.runId);
    const review = schema.createNode('validation', { config: { mode: 'user' } });
    const failedOutput = schema.createNode('textOutput');
    const paused = schema.createEmptyPipeline({ id: 'agent-review', name: 'Agent review', nodes: [draft.nodes[0], review, draft.nodes[1], failedOutput], edges: [schema.createEdge(draft.nodes[0].id, 'text', review.id, 'input'), schema.createEdge(review.id, 'pass', draft.nodes[1].id, 'text'), schema.createEdge(review.id, 'fail', failedOutput.id, 'text')] });
    await call('hub_save_pipeline', { definition: paused });
    const reviewRun = await call('hub_run_pipeline', { pipelineId: paused.id, requestId: 'review' });
    for (let i=0;i<100 && execution.getActiveRunSnapshot().status!=='paused';i++) await delay(20);
    assert.equal(execution.getActiveRunSnapshot().status,'paused');
    let lifecycleCalled = false;
    await assert.rejects(() => execution.withIdlePipelineForToolAction(async () => { lifecycleCalled = true; }), /active pipeline/);
    assert.equal(lifecycleCalled, false);
    await assert.rejects(()=>call('hub_cancel_run',{runId:'wrong-run'}),/could not find/);
    const pending = execution.getActiveRunSnapshot().pendingValidation;
    await assert.rejects(()=>call('hub_review_decision',{runId:reviewRun.runId,requestId:'stale',decision:'pass'}),/pending validation/);
    await call('hub_review_decision',{runId:reviewRun.runId,requestId:pending.requestId,decision:'pass'});
    assert.equal((await waitRun(reviewRun.runId)).status,'completed');
    let releaseLifecycle;
    const lifecycle = execution.withIdlePipelineForToolAction(() => new Promise(resolve => { releaseLifecycle = resolve; }));
    await assert.rejects(() => execution.runPipeline(draft), /already running/);
    await assert.rejects(() => execution.withIdlePipelineForToolAction(async () => {}), /tool action/);
    releaseLifecycle(); await lifecycle;
    await assert.rejects(() => execution.withIdlePipelineForToolAction(async () => { throw Error('simulated lifecycle failure'); }), /simulated/);
    const recovered = await execution.runPipeline(draft);
    assert.equal((await waitRun(recovered.runId)).status, 'completed');
    const cli = await execFile(process.execPath,[path.resolve(__dirname,'../electron/agent/cli.cjs'),'hub_status'],{env:{...process.env,LOCALAIHUB_AGENT_CONNECTION:descriptorPath},windowsHide:true});
    assert.equal(JSON.parse(cli.stdout).version,'test');
    // Exercise the actual child-process stdio transport, not an in-process mock.
    await execFile(process.execPath,[path.resolve(__dirname,'build-agent-extension.js')],{windowsHide:true});
    const extensionRoot=path.join(root,'extension');
    await extract(path.resolve(__dirname,'../release/LocalAIHub.mcpb'),{dir:extensionRoot});
    const manifest=await fs.readJson(path.join(extensionRoot,'manifest.json'));
    assert.equal(manifest.manifest_version,'0.3');
    assert.equal(manifest.tools.length,TOOLS.length);
    client=mcpClient(path.join(extensionRoot,manifest.server.entry_point));
    assert.equal((await client.request('tools/list',{})).error.code,-32000);
    const init=await client.request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'verifier',version:'1'}});
    assert.equal(init.result.protocolVersion,'2025-11-25');
    client.child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    assert.equal((await client.request('tools/list',{})).result.tools.length,TOOLS.length);
    assert.equal((await client.request('tools/call',{name:'hub_status',arguments:{}})).result.isError,false);
    await verifyEditorProjects(client);
    assert.equal((await client.request('tools/call',{name:'hub_status',arguments:{extra:true}})).error.code,-32602);
    assert.equal((await client.request('made_up',{})).error.code,-32601);
    await bridge.stop();
    assert.equal(await fs.pathExists(descriptorPath),false);
    assert.equal((await client.request('tools/call',{name:'hub_status',arguments:{}})).result.isError,true);
    assert.equal(client.stderr(),'');
    await bridge.start();
    assert.notEqual((await fs.readJson(descriptorPath)).token,descriptor.token);
    assert.equal((await call('hub_status')).version,'test');
    await bridge.stop();
    const accessService = require('../electron/services/agentAccessService');
    assert.equal((await accessService.startAgentAccess()).running, false);
    assert.equal((await accessService.setAgentAccess(true)).running, true);
    assert.equal((await call('hub_status')).version, 'test');
    await accessService.stopAgentAccess();
    assert.equal((await accessService.startAgentAccess()).running, true, 'Enabled preference survives bridge restart.');
    assert.equal((await accessService.setAgentAccess(false)).enabled, false);
    await assert.rejects(() => call('hub_status'), /enable Agent access/);
    await accessService.stopAgentAccess();
    const React=require('react');
    const {renderToStaticMarkup}=require('react-dom/server');
    const source=await fs.readFile(path.resolve(__dirname,'../src/components/AgentAccessPanel.jsx'),'utf8');
    const compiled=require('esbuild').transformSync(source,{loader:'jsx',format:'cjs',jsx:'automatic'}).code;
    const renderedModule=new Module(path.resolve(__dirname,'../src/components/agent-render-test.cjs'),module);
    renderedModule.filename=path.resolve(__dirname,'../src/components/agent-render-test.cjs');
    renderedModule.paths=module.paths;
    renderedModule._compile(compiled,renderedModule.filename);
    const markup=renderToStaticMarkup(React.createElement(renderedModule.exports.default));
    assert(markup.includes('Enable agent access') && markup.includes('Show Claude Desktop extension') && markup.includes('Data returned to a cloud agent'));
    console.log('Agent access passed: real pipeline save/validate/run/output, deduplication, shared start lock, auth, revocation, restart, and MCP subprocess.');
  } finally {
    if(client) {client.child.kill(); await new Promise(resolve=>client.child.once('close',resolve));}
    await bridge.stop();
    await require('../electron/services/backgroundTaskService').disposeBackgroundTasks();
    Module._load=originalLoad;
    await fs.remove(root);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});


