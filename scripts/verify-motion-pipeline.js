const assert = require('assert/strict');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const Module = require('module');
const { createOperations } = require('../electron/agent/operations.cjs');
const schema = require('../electron/shared/pipelineSchema.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-pipeline-'));
const runtimeRoot = path.join(root, 'runtimes');
let configState = { hardware: { vramMb: 6144, systemRamMb: 16312 }, agentAccessEnabled: false };
const config = { updateConfig: async updater => { configState = updater(configState); return configState; }, ensureStorage: async () => fs.ensureDir(runtimeRoot), getAppPaths: () => ({ configRoot: root, toolsRoot:root, runtimesRoot: runtimeRoot,projectsRoot:path.join(root,'projects'),tempRoot:path.join(root,'temp') }), listGraphWorkflowPresets: async () => [], listPromptStyles: async () => [], readConfig: async () => configState };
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
const {hash}=require('../electron/services/externalQueue');
const jobs=require('../electron/services/renderWorkers').attach({paths:config.getAppPaths,worker:path.resolve('electron/helpers/blender_scene.py')});
require('../electron/services/studioActions').setJobs(jobs);
const call=operations.dispatch;
async function test(){
  const app=await require('../electron/services/blenderService').discover(config.getAppPaths());
  await require('./verify-motion-workers').fixture(root,app);
  const filePath=path.join(root,'test.blend'),original=await hash(filePath);
  const span={object:'Block',start:1,end:4};
  const legacy={heightMeters:.9,plane:{normal:[0,0,1],point:[0,0,.04]}};
  const options={...legacy,actors:[{actor:'Second',map:{hips:'Pelvis2'}}],
    props:[{...span,kind:'door'}],colliders:['Block'],contacts:[{...span,role:'hips'}],
    references:[{...span,shape:'Smile',value:1},{start:1,end:4,role:'head',direction:[0,0,-1]}],
    intentional:[{start:4,end:4,metric:'wrist excursion',role:'leftHand'}],heading:[0,1,0],stanceFraction:.1};
  const source=schema.createNode('blenderMotionQA',{config:{trusted:true,filePath,scene:'Scene',armature:'Actor',start:1,end:4,options}});
  const file=schema.createNode('fileOutput'),text=schema.createNode('textOutput');
  const definition=schema.createEmptyPipeline({id:'qa-test',name:'QA test',nodes:[source,file,text],
    edges:[schema.createEdge(source.id,'file',file.id,'file'),schema.createEdge(source.id,'report',text.id,'text')]});
  async function validate(value){
    const copy=structuredClone(definition);
    copy.nodes[0].config.options=value;
    return call('hub_validate_pipeline',{definition:copy});
  }
  for(const value of [legacy,options]){
    const result=await validate(value);
    assert(result.executable&&result.structurallyValid,JSON.stringify(result.issues));
  }
  for(const patch of [{bogus:true},{actors:[{actor:'Second',bogus:true}]},{actors:[{actor:'Second',plants:{left:[[3,1]]}}]},
    {actors:[{actor:'Actor'}]},{actors:[{actor:'Second',map:{unknown:'x'}}]},{props:[{...span,kind:'invalid'}]},
    {colliders:[null]},{contacts:[{...span,role:'hips',offset:[1]}]},{references:[{...span,shape:'Smile'}]},
    {references:[{start:1,end:2,role:'head',direction:[0,0,0]}]},{intentional:[{...options.intentional[0],end:5}]},
    {heading:[0,0]},{stanceFraction:0},{props:[null]},{references:[{...options.references[0],extra:true}]}]){
    const invalid=await validate({...options,...patch});
    assert(!invalid.executable&&!invalid.structurallyValid,JSON.stringify(patch));
  }
  await call('hub_save_pipeline',{definition});
  const initial=await call('hub_run_pipeline',{pipelineId:definition.id,requestId:'expanded-qa'});
  let run=initial;
  const end=Date.now()+60000;
  while(['running','paused'].includes(run.status)&&Date.now()<end){
    await require('timers/promises').setTimeout(150);
    run=await call('hub_run_status',{detail:'full',runId:initial.runId});
  }
  assert.equal(run.status,'completed',JSON.stringify(run).slice(-1400));
  const outputs=await call('hub_outputs',{runId:initial.runId});
  assert.equal(outputs.length,2);
  const report=await fs.readJson(outputs.find(o=>o.outputPath.endsWith('.json')).outputPath);
  const summary=JSON.parse((await call('hub_read_output',{outputId:outputs.find(o=>o.outputPath.endsWith('.txt')).id})).text);
  assert.equal(report.actors[1].map.hips,'Pelvis2');
  assert.equal(report.suppressed,1);
  assert.equal(summary.issueCount,report.issueCount);
  assert.deepEqual(summary.issues,report.issues.slice(0,8));
  assert(!report.issues.some(i=>i.metric==='wrist excursion'));
  for(const metric of ['door movement','set penetration','seat support','face timing','gaze reference','stance width','travel heading','plant drift','rotation speed'])
    assert(report.issues.some(i=>i.metric===metric),metric);
  assert.equal(await hash(filePath),original);
  console.log('QA validation, save, run, delivered file and text passed',report.issueCount);
}
test().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{await jobs.shutdown();await fs.remove(root);});
