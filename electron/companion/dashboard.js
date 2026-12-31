const {hash,random}=require('./server');
const {createMedia}=require('./media');
const {randomUUID}=require('crypto');

const label=v=>typeof v==='string'&&!/[\\:\x00-\x1f]|sk-|github_pat_|Bearer |https?:/i.test(v)&&!v.startsWith('/')?v.slice(0,120):'';
const catalog=require('./toolInstall').catalog;
const number=v=>Number.isFinite(v)?v:0;
const page=(rows,offset)=>({items:rows.slice(offset,offset+20),next:rows.length>offset+20?offset+20:-1});
const localTypes=new Set(('recordInput textInput imageInput audioInput videoInput fileInput collectionInput collectionBuilder collectionOutput fileOutput textOutput imageOutput videoOutput audioOutput trimMedia normalizeImage extractVideoFrame extractAudio audioStitch videoStitch burnSubtitles exportSubtitles mediaComposition').split(' '));
function jobLabel(name,fallback){
  return typeof name==='string'&&/^[\p{L}\p{N} ()_-]{1,56}$/u.test(name)&&!/(?:sk-|github|bearer|token|secret|password|[\w-]{24})/i.test(name)?name:fallback;
}
function createDashboard({registry,execution,store,hardware,tools,models,manager,media,capture,managed,paths}){
  const inputs=require("./inputs").createInputs(paths);
  let runOwner,job,busy=false;
  const offers=new Map();
  const selections=new Map();
  const running=new Set();
  async function call(route,a,d,guard,begin){
    const device=d.device;
    if(route.startsWith('input'))return inputs.transfer(route,a,d,guard,store);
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
      case 'prepare':case 'launch':case 'validate':
      case 'start':{
        const pipeline=structuredClone(await store.getPipeline(a.id));
        if(pipeline.id!==a.id)throw Error();
        const revision=hash(JSON.stringify(pipeline));
        const launch=route==='launch';
        if(route!=='validate'&&revision!==a.revision)throw Error();
        if(launch&&running.has(device))throw Error();
        const draft=launch||route==='prepare'?await inputs.apply(pipeline,a,d,launch):null;
        let accepted=false;
        try{
          const paid=pipeline.nodes.some(n=>!localTypes.has(n.type)||n.config?.providerId);
          const blocked=pipeline.nodes.some(n=>n.type==='recordInput'&&(!d.scopes.includes('capture')||
            !['microphone','webcam','webcamMic'].includes(n.config.mode)));
          const {analysis}=await execution.analyzeWithCurrentContext(pipeline);
          const ready=!!analysis.executable&&!blocked&&(!paid||d.scopes.includes('paid'));
          if(route==='validate')return {ready,paid,revision,blocked,fields:require('./inputs').fields(pipeline)};
          if(route==='prepare'){guard();return {ready,paid,blocked,prepared:ready?draft.prepare():null};}
          if(!ready||revision!==a.revision)throw Error();
          guard();
          if(running.has(device))throw Error();
          running.add(device);
          try{
            const run=await execution.runPipeline(pipeline,id=>{
              const finish=begin('pipeline',id,'Pipeline / '+jobLabel(pipeline.name,pipeline.nodes.length+' steps'));accepted=true;
              runOwner={device,id};
              return status=>{finish(status);draft?.release(true);};
            },draft?.stage);
            return {id:run.runId};
          }finally{running.delete(device);}
        }finally{if(launch&&!accepted)draft.release();}
      }
      case 'cancel':
        if(device!==runOwner?.device||runOwner.id!==a.id)throw Error();
        execution.cancelPipelineRun(a.id);
        return {requested:true};
      case 'runOutputs':
        if(!d.journal?.items.some(j=>j.kind==='pipeline'&&j.id===a.id&&j.status==='completed'))throw Error();
        return media.list('outputs',a.offset,device,a.id);
      case 'outputs':case 'recordings':return media.list(route,a.offset,device);
      case 'modelPreview':case 'files':case 'download':case 'preview':return media.open(route,a,guard,device);
      case 'tools':{
        const rows=await tools();
        const desktop=(registry?.getToolCatalog()||[]).filter(t=>!rows.some(r=>r.id===t.id)).map(t=>{
          const instructions=registry.getToolManifest(t.id)?.installInstructions;
          const reason=instructions?.kind==='installer-exe'?'Use the Windows installer and review prompts on the PC.':
            instructions?.runtime==='python'?'Configure the runtime and dependencies in the desktop Store.':
            'Review installation options in the desktop Store.';
          return {id:t.id,name:label(t.name),status:'Not installed. '+reason,sources:[]};
        });
        return {managed:await managed.list(d.scopes),items:rows.map(t=>({id:t.id,name:label(t.name),status:label(t.status),
          sources:models.supportsModelManager(t)?(models.getModelManagerConfig(t).sources||[{id:'huggingface'}]).map(s=>s.id):[]})).concat(desktop)};
      }
      case 'toolCheck':case 'toolInstall':{
        const tool=catalog.find(t=>t.id===a.toolId);if(!tool||!d.scopes.includes(tool.scope))throw Error();
        const offer=offers.get(device);
        if(route==='toolInstall'&&(!offer||offer.tool!==tool||offer.revision!==a.revision||offer.until<Date.now()||offer.owner!==d))throw Error();
        offers.delete(device);
        const check=await managed.check(tool.id);
        guard();
        if(route==='toolCheck'){
          if(check.reason)return {reason:check.reason};
          const revision=random();
          offers.set(device,{tool,owner:d,revision,root:check.root,low:check.low,until:Date.now()+120000});
          return {revision,bytes:check.bytes,free:check.free,low:check.low};
        }
        if(check.reason||check.root!==offer.root||check.low!==offer.low||busy)throw Error();
        const id=randomUUID(),finish=begin('tool',id,tool.name);
        busy=true;
        execution.withIdlePipelineForToolAction(()=>managed.install(check.root,tool.id,finish.progress))
          .then(version=>finish('completed',version),()=>finish('failed')).finally(()=>busy=false);
        return {id};
      }
      case 'models':return page((await models.listDownloadedModels(await manager.target(a.toolId))).map(m=>({name:label(m.name),bytes:number(m.sizeBytes)})),a.offset);
      case 'search':{
        const {items}=await manager.search(a);
        guard();
        return {items:items.map(m=>{
          if(selections.size>=256)selections.delete(selections.keys().next().value);
          selections.set(m.selectionId,{device,title:jobLabel(m.name,''),license:label(m.license)});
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
        const jobId=randomUUID(),finish=begin('model',jobId,'Model / '+(sel.title||jobLabel(resolved.tool.id,'Download')));
        busy=true;
        const task=job={device,jobId,toolId:resolved.tool.id,status:'downloading'};
        let progress;
        Object.defineProperty(task,'progress',{get:()=>progress,set:value=>{progress=value;finish.progress(value);}});
        execution.withIdlePipelineForToolAction(()=>manager.install(resolved,{lowDiskConfirmed:a.lowDiskConfirmed},task))
          .then(()=>finish(task.status='completed'),error=>{
            const canceled=error?.code==='MODEL_DOWNLOAD_CANCELLED'||['AbortError','ModelDownloadCancelledError'].includes(error?.name);
            finish(task.status=canceled?'canceled':error?.code==='MODEL_IMPORT_PENDING'?'interrupted':'failed');
          }).finally(()=>busy=false);
        return {id:task.jobId};
      }
      case 'stopDownload':
        if(job?.device!==device||job.jobId!==a.id||job.status!=='downloading')throw Error();
        job.status='canceling';
        try{await manager.cancel(job);}catch{if(job.status==='canceling')job.status='downloading';throw Error();}
        return {requested:true};
      default:throw Error();
    }
  }
  return {call,dropInputs:inputs.sweep,close(){media.close();offers.clear();selections.clear();},clear(device){
    inputs.sweep(device);
    offers.delete(device);
    if(runOwner?.device===device)runOwner=null;
    if(job?.device===device)job=null;
    for(const [id,s] of selections)if(s.device===device)selections.delete(id);}};
}

function live(changed){
  const config=require('../services/configService');
  const execution=require('../services/pipelineExecutionService');
  const models=require('../services/modelService');
  const tools=()=>require('../services/toolStateService').buildMergedToolStateList({resolveStatuses:true,includeSnapshots:false});
  const hardware=async()=> (await config.readConfig()).hardware||{};
  const manager=require('../agent/modelManager.cjs').createModelManager({models,listTools:tools,hardware,
    storage:()=>require('../services/hardwareService').detectStorageSnapshot(),changed:async(...args)=>{try{await changed(...args);}catch{/* UI refresh cannot undo a completed download. */}},withIdlePipeline:execution.withIdlePipelineForToolAction});
  const media=createMedia({paths:config.getAppPaths,outputs:require('../services/pipelineOutputStoreService').listPipelineOutputs,
    recordings:require('../services/recordingService').listRecentRecordings});
  const capture=require('./capture').createCapture({paths:config.getAppPaths,execution,recorder:require('../services/recordingService')});
  const managed=require('./toolInstall').managedTools({hardware,paths:config.getAppPaths,
    installer:require('../services/installerService'),blender:require('../services/blenderService'),godot:require('../services/godotService'),
    disk:require('../services/storageMaintenanceService').getDiskPreflight});
  return createDashboard({registry:require('../services/toolRegistry'),paths:config.getAppPaths,managed,execution,capture,store:require('../services/pipelineStoreService'),hardware,tools,models,manager,media});
}
module.exports={createDashboard,live};
