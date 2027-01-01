const catalog = require('./catalogPages.cjs');
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { validateArguments, TOOLS } = require('./contracts.cjs');
const { checkNodeConfig, describeNode, getConfiguredPorts } = require('./nodeConfiguration.cjs');
const { removalId } = require('./modelManager.cjs');
const { fault } = require('./bridge.cjs');

function getDraftEdgeExample(schema, pipeline) {
  const graph = schema.buildPipelineGraph(pipeline);
  const nodes = pipeline.nodes;
  const ports = nodes.map(node => getConfiguredPorts(schema, node));
  for (let target = 1; target < nodes.length; target++) {
    for (let source = target - 1; source >= 0; source--) {
      const context = { graph, sourceNode: nodes[source], targetNode: nodes[target] };
      for (const output of ports[source].outputs) {
        const input = ports[target].inputs.find(port => schema.arePortsCompatible(output, port, context));
        if (input) return schema.createEdge(nodes[source].id, output.id, nodes[target].id, input.id);
      }
    }
  }
  return null;
}

function createOperations(deps) {
  const editorTools = async () => deps.editorInventory
    ? deps.editorInventory() : [await deps.blenderTool?.()].filter(Boolean);
  const lifecycle=require('../services/managedRemoval').create(deps);
  const pages=require('./responses.cjs'),responses=pages.create(deps);
  const runs = new Map();
  const requests = new Map();
  const jobs = new Map();
  const jobRequests = new Map();
  let mutation = Promise.resolve();
  function remember(run) {
    if (!run?.runId) return;
    runs.set(run.runId, JSON.parse(JSON.stringify(run)));
    while (runs.size > 100) runs.delete(runs.keys().next().value);
  }
  function assertDefinition(value) {
    if (!Array.isArray(value.nodes) || !Array.isArray(value.edges) || value.nodes.length > 100 || value.edges.length > 500) throw fault('INVALID_PIPELINE', 'Supply nodes and edges arrays with at most 100 nodes and 500 edges.');
    const ids = new Set();
    for (const node of value.nodes) {
      if (!node || !deps.schema.getNodeTypeDefinition(node.type) || typeof node.id !== 'string' || !node.id || ids.has(node.id)) throw fault('INVALID_PIPELINE', 'Each node needs a unique ID and a supported type.');
      if (node.config !== undefined) checkNodeConfig(node.type, node.config, node.id + '.config');
      ids.add(node.id);
    }
    const edgeIds = new Set();
    for (const edge of value.edges) {
      if (!edge || typeof edge.id !== 'string' || !edge.id || edgeIds.has(edge.id) || !ids.has(edge.source?.nodeId) || !ids.has(edge.target?.nodeId) || typeof edge.source?.portId !== 'string' || typeof edge.target?.portId !== 'string') throw fault('INVALID_PIPELINE', 'Each edge needs a unique ID and source/target objects with existing nodeId and portId values.');
      edgeIds.add(edge.id);
    }
  }
  async function execute(name,args){
    const {detail,thumbnailIndex,...input}=args;
    const value=await invoke(name,name.startsWith('hub_performance_')?args:input);
    return responses.format(name,args,value);
  }
  async function invoke(name, args) {
    switch (name) {
      case 'hub_lifecycle':
        if([...jobs.values()].some(j=>j.status==='running'))throw Error('Wait for active jobs to finish.');
        return lifecycle.run(args);
      case 'hub_result':return responses.result(args);
      case 'hub_studio_generation': return require('../services/studioGeneration').action(args);
      case 'hub_secondary_motion': return require('../services/secondaryMotion').action(args);
      case 'hub_hand_animation': return require('../services/handAnimation').action(args);
      case 'hub_capture_setup': return require('../services/captureRuntime').setup(args);
      case 'hub_facial_animation': return require('../services/facialAnimation').action(args);
      case 'hub_performance_edit':
      case 'hub_performance_view': return responses.performance(args);
      case 'hub_worker_jobs': return require('../services/studioActions').workerJobs(args);
      case 'hub_blender': return deps.blender(args);
      case 'hub_studio_action':
        if(args.action==='openPortable')return require('../services/studioMedia').portable(args.folderPath,{mode:'open'},deps.studio);
        return require('../services/studioActions').action(args);
      case 'hub_studio_read': {
        if(!args.frames){
          const data=await deps.studio({action:args.projectId?'open':'list',projectId:args.projectId});
          if(!args.projectId)return pages.list(data,args,'projects');
          if(!args.objectId)return data;
          const obj=data.objects.find(o=>o.id===args.objectId);
          if(!obj)throw fault('INVALID_ARGUMENT','Choose a scene object.');
          const offset=args.offset??0;
          if(args.channel){
            const root=args.channel==='pose'?obj.rig:obj;
            const track=args.layerId?root?.layers?.find(l=>l.id===args.layerId):root;
            if(!track)throw fault('INVALID_ARGUMENT','Choose a configured track or layer.');
            const keys=(args.channel==='pose'?track.keys:track.tracks[args.channel])||[];
            const page=keys.slice(offset,offset+(args.limit??100));
            return {revision:data.revision,total:keys.length,keys:page,nextOffset:offset+page.length<keys.length?offset+page.length:null};
          }
          const json=JSON.stringify(obj),chunk=json.slice(offset,offset+120000);
          return {revision:data.revision,objectId:obj.id,json:chunk,nextOffset:offset+chunk.length<json.length?offset+chunk.length:null};
        }
        if(!args.projectId||!args.objectId||!args.frames.length||args.frames.length>(args.joints?5:180))
          throw fault('INVALID_ARGUMENT','Choose a project and object with up to 180 samples or five skeleton frames.');
        const scene=await deps.studio({action:'open',projectId:args.projectId});
        const o=scene.objects.find(item=>item.id===args.objectId);
        if(!o)throw fault('INVALID_ARGUMENT','Select an existing scene object.');
        const {world,inspectFrames}=require('../services/characterService');
        if(args.joints&&o.clip>=0)throw fault('INVALID_ARGUMENT','Switch from the embedded clip to pose mode to sample joints.');
        const poses=args.joints?await inspectFrames(scene,o.id,args.frames):null;
        const {evaluate}=require('../shared/studio.cjs');
        const samples=[];
        for(const frame of args.frames){
          const {position,rotation,scale}=evaluate(o,frame);
          const sample={frame,position,rotation,scale,worldPosition:world(scene,o,frame).elements.slice(12,15)};
          if(poses)sample.joints=poses[samples.length].transforms;
          samples.push(sample);
        }
        return {objectId:o.id,revision:scene.revision,samples};
      }
      case 'hub_studio_edit': return deps.studio(args);
      case 'hub_import_hyperframes_project': return deps.importHyperFramesProject(args);
      case 'hub_discovery': return deps.discover(args.section,args);
      case 'hub_deliver_media': {
        const output = (await deps.listOutputs()).find(o => o.id === args.outputId);
        if (!output) throw fault('OUTPUT_NOT_FOUND', 'That saved output could not be found.');
        return deps.deliverMedia(output, args);
      }
      case 'hub_inspect_media': {
        const output = (await deps.listOutputs()).find(o => o.id === args.outputId);
        if (!output) throw fault('OUTPUT_NOT_FOUND', 'That saved output could not be found.');
        return deps.inspectMedia(output, args);
      }
      case 'hub_diagnostics': {
        if(require('../shared/darktableCatalog.cjs').isEditorTool(args.toolId)){
          if(deps.editorDiagnostics)return deps.editorDiagnostics(args.toolId);
          const editor=(await editorTools()).find(t=>t.id===args.toolId);
          const {id=args.toolId,status='unavailable',installed=false,address,problem}=editor||{};
          return {toolId:id,status,installed,address,ready:installed&&!problem&&status!=='setup required',
            message:problem||(!installed?'Install or relink this editor in Library.':status==='setup required'?'Finish official setup in Library.':'Local editor '+status+'.')};
        }
        const tool = (await deps.listTools()).find(t => t.id === args.toolId);
        if (!tool) throw fault('TOOL_NOT_FOUND', 'That tool is not installed.');
        return deps.diagnostics(tool, args.maxChars, args.referenceOffset);
      }
      case 'hub_editor_interview': return deps.editorProjects.interview(args);
      case 'hub_editor_grading': return deps.editorProjects.grading(args);
      case 'hub_editor_audition': return deps.editorProjects.audition(args);
      case 'hub_editor_sample_color': return deps.editorProjects.sampleColor(args);
      case 'hub_editor_import_captions': {
        if(Boolean(args.filePath)===Boolean(args.outputId))throw Error('Choose one subtitle file or Whisper output.');
        const artifact=args.outputId?(await deps.listOutputs()).find(o=>o.id===args.outputId)?.artifact:{kind:'file',filePath:args.filePath};
        if(!artifact)throw Error('Choose an existing caption source.');
        return require('../services/editorCaptionImport').readTrack(artifact);
      }
      case 'hub_editor_glyphs': return deps.editorProjects.glyphs(args);
      case 'hub_editor_presets': return deps.editorProjects.presets(args);
      case 'hub_editor_photo_analysis': return deps.editorProjects.analyze(args);
      case 'hub_editor_clip_info': return deps.editorProjects.clipInfo(args);
      case 'hub_editor_projects': return pages.list(await deps.editorProjects.list(),args,'projects');
      case 'hub_editor_open': return deps.editorProjects.open(args.projectId);
      case 'hub_editor_create': return deps.editorProjects.create(args);
      case 'hub_editor_update': return deps.editorProjects.change({...args,preserveDeliveryRange:true});
      case 'hub_editor_preview': return deps.editorProjects.preview(args);
      case 'hub_job_status': {
        const job = jobs.get(args.jobId);
        if (!job) throw fault('JOB_NOT_FOUND', 'That job is not available in this app session.');
        return { ...job };
      }
      case 'hub_model_manager': return deps.modelManager.discover();
      case 'hub_model_search': return deps.modelManager.search(args);
      case 'hub_model_preflight': return deps.modelManager.preflight(args);
      case 'hub_model_cancel_download': {
        const job = jobs.get(args.jobId);
        if (job?.action !== 'install' || job.kind !== 'model') throw fault('JOB_NOT_FOUND', 'Choose an agent model install job.');
        return deps.modelManager.cancel(job);
      }
      case 'hub_editor_export':
      case 'hub_tool_action':
      case 'hub_model_install':
      case 'hub_model_uninstall': {
        const key = JSON.stringify([name, args.toolId, args.action, args.selectionId, args.choiceIndex, Boolean(args.lowDiskConfirmed), args.removalId, args.projectId, args.revision, args.variant, args.capability, args.confirmUninstall]);
        const previous = jobRequests.get(args.requestId);
        if (previous) {
          if (previous.key !== key) throw fault('REQUEST_CONFLICT', 'That request ID was used for another tool action or model operation.');
          return { ...jobs.get(previous.jobId) };
        }
        if (jobs.size >= 1000) throw fault('SESSION_LIMIT', 'Restart the Hub before starting more agent jobs.');
        let tool, action, perform;
        if (name === 'hub_editor_export') {
          tool = {id:'editor'};
          action = 'export';
          perform = () => deps.editorProjects.export(args);
        } else if (name === 'hub_model_install') {
          const selection = await deps.modelManager.resolveSelection(args);
          tool = selection.tool;
          action = 'install';
          perform = job => deps.modelManager.install(selection, args, job);
        } else if (name === 'hub_model_uninstall') {
          tool = await deps.modelManager.target(args.toolId);
          action = 'uninstall';
          perform = () => deps.modelManager.uninstall(tool, args.removalId);
        } else if(args.toolId==='humanoit'&&!args.capability&&['launch','stop'].includes(args.action)){
          tool=(await deps.editorInventory()).find(t=>t.id==='humanoit');
          if(!tool)throw fault('TOOL_NOT_FOUND','Install or link Humanoit first.');
          action=args.action;
          perform=()=>deps.changeToolState(tool,action);
        } else if (require('../shared/darktableCatalog.cjs').isEditorTool(args.toolId) &&
                   (args.action !== 'install' || args.capability)) {
          throw fault('UNSUPPORTED_ACTION', 'Editor integrations support install only. Manage linked editors in Library.');
        } else if (['install','repair','uninstall'].includes(args.action)) {
          action = args.action;
          tool = (await deps.catalog()).find(t => t.id === args.toolId);
          if (!tool) throw fault('TOOL_NOT_FOUND','Choose a tool from the Store.');
          if (action === 'uninstall' && args.confirmUninstall !== tool.id)
            throw fault('CONFIRM_REMOVAL','Confirm removal with the exact tool ID after obtaining approval.');
          perform = job => deps.maintainTool(args, job);
        } else {
          tool = (await deps.listTools()).find(t => t.id === args.toolId);
          if (!tool) throw fault('TOOL_NOT_FOUND', 'That tool is not installed.');
          action = args.action;
          perform = () => deps.changeToolState(tool, action);
        }
        const job = { jobId: 'job-' + crypto.randomUUID(), toolId: tool.id, action, status: 'running', startedAt: new Date().toISOString() };
        if(name==='hub_model_install')job.kind='model';
        jobs.set(job.jobId, job);
        jobRequests.set(args.requestId, { key, jobId: job.jobId });
        Promise.resolve().then(() => perform(job)).then(result => {
          job.status = 'completed'; job.result = result;
        }, error => {
          job.status = error.code === 'MODEL_DOWNLOAD_CANCELLED' ? 'cancelled' : 'failed';
          job.error = { code: error.code || 'TOOL_ACTION_FAILED', message: deps.humanizeError(error) };
        }).finally(() => { job.finishedAt = new Date().toISOString(); });
        return { ...job };
      }
      case 'hub_status': return { version: deps.version, hardware: deps.modelManager ? await deps.modelManager.hardwareSnapshot() : (await deps.readConfig()).hardware, run: deps.execution.getActiveRunSnapshot(), operations: TOOLS.map(t => t.name) };
      case 'hub_tools': {
        const rows=(await deps.listTools()).map(t=>({id:t.id,name:t.name,status:t.status,installed:true,availableModels:t.availableModels,capabilities:deps.toolCapabilities?.(t.id)}));
        if(args.catalog) {
          const installed = new Set(rows.map(t=>t.id));
          for(const {id,name} of await deps.catalog())if(!installed.has(id))rows.push({id,name,installed:false,status:'available'});
        }
        const editors = await editorTools();
        const inventory = new Map(rows.map(row => [row.id,row]));
        for (const editor of editors) inventory.set(editor.id,editor);
        for (const row of inventory.values()) {
          if (require('../shared/darktableCatalog.cjs').isEditorTool(row.id)) {
            row.lifecycleActions = row.installed ? (row.id==='humanoit'?['launch','stop']:[]) : ['install'];
          }
        }
        return [...inventory.values()].sort((a,b)=>a.name.localeCompare(b.name));
      }
      case 'hub_models': {
        const tool = (await deps.listTools()).find(t => t.id === args.toolId);
        if (!tool || require('../shared/darktableCatalog.cjs').isEditorTool(args.toolId)) {
          const editor = (await editorTools()).find(t => t.id === args.toolId);
          if (editor?.installed) return []; // Editor tools have no managed model inventory.
          if (editor || !tool) throw fault('TOOL_NOT_FOUND', 'That tool is not installed.');
        }
        const inventory = await deps.listModels(tool);
        return inventory.slice(args.offset || 0, args.limit ? (args.offset || 0) + args.limit : undefined)
          .map(model => ({ ...model, removalId: removalId(tool, model) }));
      }
      case 'hub_node_types': {
        if (args.config && !args.type) throw fault('UNKNOWN_NODE', 'Choose a node type to preview its configuration.');
        if (!args.type) return Object.values(deps.schema.PIPELINE_NODE_TYPES).map(({ type, label, description }) => ({ type, label, description }));
        const entry = deps.schema.getNodeTypeDefinition(args.type);
        if (!entry) throw fault('UNKNOWN_NODE', 'That pipeline node type is not supported.');
        return describeNode(deps.schema, entry, args.config || {});
      }
      case 'hub_create_draft': {
        for (const type of args.types) if (!deps.schema.getNodeTypeDefinition(type)) throw fault('UNKNOWN_NODE', `Unsupported pipeline node type: ${type}.`);
        const pipeline = deps.schema.createEmptyPipeline();
        pipeline.id = `agent-${crypto.randomUUID()}`;
        pipeline.name = args.name;
        pipeline.nodes = args.types.map((type, index) => deps.schema.createNode(type, { position: { x: 100 + index * 260, y: 100 } }));
        return {
          pipeline,
          edgeExample: getDraftEdgeExample(deps.schema, pipeline),
          message: 'Configure nodes, then use hub_node_types with each configuration to check its ports before connecting, validating and saving.',
        };
      }
      case 'hub_pipelines': return pages.list(await deps.store.listPipelines(),args,'pipelines');
      case 'hub_get_pipeline': return deps.store.getPipeline(args.pipelineId);
      case 'hub_validate_pipeline': assertDefinition(args.definition); return (await deps.execution.analyzeWithCurrentContext(args.definition)).analysis;
      case 'hub_save_pipeline': {
        assertDefinition(args.definition);
        const id = args.definition.id;
        if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,99}$/.test(id)) throw fault('INVALID_PIPELINE', 'Use a lowercase pipeline ID with letters, digits, underscores or hyphens (up to 100 characters).');
        if (!args.overwrite && (await deps.store.listPipelines()).some(p => p.id === id)) throw fault('ALREADY_EXISTS', 'This pipeline already exists. Set overwrite=true only if you intend to replace it.');
        return deps.store.savePipeline(args.definition);
      }
      case 'hub_run_pipeline': {
        const prior = requests.get(args.requestId);
        if (prior) {
          if (prior.pipelineId !== args.pipelineId) throw fault('REQUEST_CONFLICT', 'That request ID was used for another pipeline.');
          return runs.get(prior.runId) || { runId: prior.runId, message: 'Run history expired. Inspect saved outputs; this request will not start another run.' };
        }
        if (requests.size >= 1000) throw fault('SESSION_LIMIT', 'The agent request history is full. Restart Local AI Hub before starting more agent runs.');
        const run = await deps.execution.runPipeline(await deps.store.getPipeline(args.pipelineId));
        remember(run);
        requests.set(args.requestId, { pipelineId: args.pipelineId, runId: run.runId });
        return run;
      }
      case 'hub_run_status': {
        const active = deps.execution.getActiveRunSnapshot(); remember(active);
        if (!args.runId) return active;
        const run = runs.get(args.runId);
        if (!run) throw fault('RUN_NOT_FOUND', 'That run is not available in this app session. Check saved outputs for older runs.');
        return run;
      }
      case 'hub_review_preview':
      case 'hub_review_decision': {
        const run = deps.execution.getActiveRunSnapshot();
        const review = run?.pendingValidation;
        if (!Array.from(requests.values()).some(entry => entry.runId === args.runId) ||
            run?.runId !== args.runId || run.status !== 'paused' || !review || review.requestId !== args.requestId) {
          throw fault('REVIEW_EXPIRED', 'Read the current pending validation on an agent-started run.');
        }
        if (name === 'hub_review_decision') return deps.execution.resumePipelineValidation(run.runId, args);
        if (review.reviewContext?.editorType) return deps.previewEditor(run, review, args);
        if (review.artifact?.kind !== 'image') throw fault('NO_REVIEW_IMAGE', 'This validation is not reviewing an image.');
        return deps.inspectMedia({ id: review.requestId, outputPath: review.artifact.filePath, kind: 'image' }, { preview: true });
      }
      case 'hub_cancel_run': return deps.execution.cancelPipelineRun(args.runId);
      case 'hub_recordings': {
        if (args.unfiled && args.folder) throw fault('INVALID_ARGUMENT', 'Choose either a named folder or Unfiled.');
        const rows = await deps.recordings.listRecentRecordings({...args, folder: args.unfiled ? '' : args.folder});
        return rows.map(({id, fileName, startedAt, mode, status, outputFolder = '', outputPath, sizeBytes, durationSeconds, recoverable, errorSummary}) =>
          ({id, fileName, startedAt, mode, status, outputFolder, outputPath, sizeBytes, durationSeconds, recoverable, errorSummary}));
      }
      case 'hub_recording_folders': return deps.recordings.listRecordingFolders();
      case 'hub_create_recording_folder': return { folder: await deps.recordings.createRecordingFolder(args.folder) };
      case 'hub_move_recording': return deps.recordings.moveRecording(args.recordingId, args.folder ?? '');
      case 'hub_output_folders': return deps.listOutputFolders();
      case 'hub_create_output_folder': return { folder: await deps.createOutputFolder(args.folder) };
      case 'hub_move_output': {
        const output = (await deps.listOutputs()).find(o => o.id === args.outputId);
        if (!output) throw fault('OUTPUT_NOT_FOUND', 'That saved output could not be found.');
        return deps.moveOutput(output.outputPath, args.folder || '');
      }
      case 'hub_outputs': return catalog.outputs((await deps.listOutputs(args.runId,args.outputId)).filter(r=>pages.match(r,args.query)),args);
      case 'hub_read_output': {
        const record = (await deps.listOutputs(undefined,args.outputId)).find(o => o.id === args.outputId);
        if (!record) throw fault('OUTPUT_NOT_FOUND', 'That saved output could not be found.');
        const output = catalog.boundedOutput(record);
        const extension = path.extname(output.outputPath).toLowerCase();
        if (output.isDirectory || !['.txt', '.md', '.json', '.srt', '.vtt', '.csv'].includes(extension)) return { output, message: 'This output is available at its local path.' };
        const root = await fs.realpath(deps.runsRoot());
        const target = await fs.realpath(output.outputPath);
        const relative = path.relative(root, target);
        if (relative.startsWith('..') || path.isAbsolute(relative)) throw fault('OUTPUT_OUTSIDE_STORAGE', 'This output resolves outside managed pipeline storage.');
        const handle = await fs.open(target, 'r');
        try {
          const buffer = Buffer.alloc(65536);
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
          return { output, text: buffer.subarray(0, bytesRead).toString('utf8'), truncated: (await handle.stat()).size > bytesRead };
        } finally { await handle.close(); }
      }
      default: throw fault('UNKNOWN_OPERATION', 'That agent operation is not supported.');
    }
  }
  async function dispatch(name, args) {
    validateArguments(name, args);
    // The scan holds the mutation queue. Its abort signal must reach it before it finishes.
    if (name === 'hub_editor_update' && args.action === 'footage' && args.footage?.mode === 'cancel') {
      return execute(name, args);
    }
    if (TOOLS.find(t => t.name === name).annotations.readOnlyHint) return execute(name, args);
    const task = mutation.then(() => execute(name, args));
    mutation = task.catch(() => {});
    return task;
  }
  return { dispatch, remember, clearSession(){responses.clear();lifecycle.clear();} };
}
module.exports = { createOperations };
