const {hash}=require('./server');
const {createMedia}=require('./media');
const {randomUUID}=require('crypto');

const label=v=>typeof v==='string'&&!/[\\:\x00-\x1f]|sk-|github_pat_|Bearer |https?:/i.test(v)&&!v.startsWith('/')?v.slice(0,120):'';
const number=v=>Number.isFinite(v)?v:0;
const page=(rows,offset)=>({items:rows.slice(offset,offset+20),next:rows.length>offset+20?offset+20:-1});
const localTypes=new Set(('recordInput textInput imageInput audioInput videoInput fileInput collectionInput collectionBuilder collectionOutput fileOutput textOutput imageOutput videoOutput audioOutput trimMedia normalizeImage extractVideoFrame extractAudio audioStitch videoStitch burnSubtitles exportSubtitles mediaComposition').split(' '));
function createDashboard({execution,store,hardware,tools,models,manager,media,capture}){
  let runOwner,job,busy=false;
  const selections=new Map();
  const running=new Set();
  async function call(route,a,d,guard){
    const device=d.device;
    if(route==='clock')return capture.clock(d);
    if(['begin','chunk','finish','discard','deliver'].includes(route))return capture.call(route,a,d,guard,runOwner);
    switch(route){
      case 'status':{
        const h=await hardware();
        const r=execution.getActiveRunSnapshot();
        const states=Object.values(r?.nodeStates||{});
        return {input:d.scopes.includes('capture')&&d.scopes.includes('run')?require('./capture').pending(r,device,runOwner):null,gpu:label(h.gpuModel),vram:number(h.vramMb),ram:number(h.systemRamMb),
          run:r&&{id:r.runId,name:label(r.pipelineName),status:label(r.status),done:states.filter(n=>n.status==='completed').length,total:states.length,
            cancel:runOwner?.device===device&&runOwner.id===r.runId&&['running','paused'].includes(r.status)&&!r.cancelRequested},
          download:job?.device===device?{id:job.jobId,status:job.status,percent:number(job.progress?.percent)}:null};
      }
      case 'pipelines':return page((await store.listPipelines()).map(p=>({id:p.id,name:label(p.name),nodes:p.nodeCount})).filter(p=>p.name.toLowerCase().includes(a.query.toLowerCase())),a.offset);
      case 'validate':
      case 'start':{
        const pipeline=await store.getPipeline(a.id);
        if(pipeline.id!==a.id)throw Error();
        const revision=hash(JSON.stringify(pipeline));
        const paid=pipeline.nodes.some(n=>!localTypes.has(n.type)||n.config?.providerId);
        const blocked=pipeline.nodes.some(n=>n.type==='recordInput'&&(!d.scopes.includes('capture')||
          !['microphone','webcam','webcamMic'].includes(n.config.mode)));
        const {analysis}=await execution.analyzeWithCurrentContext(pipeline);
        const ready=!!analysis.executable&&!blocked&&(!paid||d.scopes.includes('paid'));
        if(route==='validate')return {ready,paid,revision,blocked};
        if(!ready||revision!==a.revision)throw Error();
        guard();
        if(running.has(device))throw Error();
        running.add(device);
        try{
          const run=await execution.runPipeline(pipeline);
          runOwner={device,id:run.runId};
          return {id:run.runId};
        }finally{running.delete(device);}
      }
      case 'cancel':
        if(device!==runOwner?.device||runOwner.id!==a.id)throw Error();
        execution.cancelPipelineRun(a.id);
        return {requested:true};
      case 'outputs':case 'recordings':return media.list(route,a.offset);
      case 'files':case 'download':case 'preview':return media.open(route,a,guard);
      case 'tools':{
        const rows=await tools();
        return {items:rows.map(t=>({id:t.id,name:label(t.name),status:label(t.status),
          sources:models.supportsModelManager(t)?(models.getModelManagerConfig(t).sources||[{id:'huggingface'}]).map(s=>s.id):[]}))};
      }
      case 'models':return page((await models.listDownloadedModels(await manager.target(a.toolId))).map(m=>({name:label(m.name),bytes:number(m.sizeBytes)})),a.offset);
      case 'search':{
        const {items}=await manager.search(a);
        guard();
        return {items:items.map(m=>{
          if(selections.size>=256)selections.delete(selections.keys().next().value);
          selections.set(m.selectionId,{device,license:label(m.license)});
          return {selectionId:m.selectionId,name:label(m.name),license:label(m.license),bytes:number(m.sizeBytes),
            fit:label(m.hardwareFit?.label),blocked:!!m.blockingReason||!!m.downloaded,
            choices:m.choices.map(c=>({index:c.choiceIndex,name:label(c.label),bytes:number(c.sizeBytes),fit:label(c.hardwareFit?.label),disabled:!!c.disabled}))};
        })};
      }
      case 'check':case 'install':{
        const sel=selections.get(a.selectionId);
        if(sel?.device!==device)throw Error();
        const choice={selectionId:a.selectionId,choiceIndex:a.choiceIndex<0?undefined:a.choiceIndex};
        const check=await manager.preflight(choice);
        const result={bytes:number(check.requiredBytes),free:number(check.availableBytes),low:!!check.requiresConfirmation,blocked:!!check.blocked,license:sel.license};
        if(route==='check'){sel.checked=a.choiceIndex;return result;}
        if(sel.checked!==a.choiceIndex||result.blocked||(result.low&&!a.lowDiskConfirmed)||busy)throw Error();
        const resolved=await manager.resolveSelection(choice);
        guard();
        if(busy||!selections.delete(a.selectionId))throw Error();
        busy=true;
        const task=job={device,jobId:randomUUID(),toolId:resolved.tool.id,status:'downloading'};
        execution.withIdlePipelineForToolAction(()=>manager.install(resolved,{lowDiskConfirmed:a.lowDiskConfirmed},task))
          .then(()=>task.status='completed',()=>task.status=task.status==='canceling'?'canceled':'failed').finally(()=>busy=false);
        return {id:task.jobId};
      }
      case 'stopDownload':
        if(job?.device!==device||job.jobId!==a.id||job.status!=='downloading')throw Error();
        job.status='canceling';
        try{await manager.cancel(job);}catch{job.status='downloading';throw Error();}
        return {requested:true};
      default:throw Error();
    }
  }
  return {call,close(){media.close();selections.clear();},clear(device){for(const [id,s] of selections)if(s.device===device)selections.delete(id);}};
}

function live(changed){
  const config=require('../services/configService');
  const execution=require('../services/pipelineExecutionService');
  const models=require('../services/modelService');
  const tools=()=>require('../services/toolStateService').buildMergedToolStateList({resolveStatuses:true,includeSnapshots:false});
  const hardware=async()=> (await config.readConfig()).hardware||{};
  const manager=require('../agent/modelManager.cjs').createModelManager({models,listTools:tools,hardware,
    storage:()=>require('../services/hardwareService').detectStorageSnapshot(),changed,withIdlePipeline:execution.withIdlePipelineForToolAction});
  const media=createMedia({paths:config.getAppPaths,outputs:require('../services/pipelineOutputStoreService').listPipelineOutputs,
    recordings:require('../services/recordingService').listRecentRecordings});
  const capture=require('./capture').createCapture({paths:config.getAppPaths,execution,recorder:require('../services/recordingService')});
  return createDashboard({execution,capture,store:require('../services/pipelineStoreService'),hardware,tools,models,manager,media});
}
module.exports={createDashboard,live};
