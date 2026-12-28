const path = require('path');
const { app } = require('electron');
const config = require('./configService');
const { createBridge } = require('../agent/bridge.cjs');
const { createOperations } = require('../agent/operations.cjs');
let bridge;
let operations;
let transition = Promise.resolve();
let notifyModelChange, notifyStoreChange;
function listModelTools() {
  return require('./toolStateService').buildMergedToolStateList({ resolveStatuses: true, includeSnapshots: false });
}
let mediaInspector;
let mediaDelivery;
function deliverMedia(output, args) {
  if (!mediaDelivery) mediaDelivery = require('./agentMediaDeliveryService').createMediaDelivery({ runsRoot: () => path.join(config.getAppPaths().runtimesRoot, 'pipeline-runs') });
  return mediaDelivery.deliver(output, args);
}
function inspectMedia(output, args) {
  if (!mediaInspector) {
    const { resolveFfmpegPath, resolveFfprobePath } = require('./mediaCompositionService');
    mediaInspector = require('./agentMediaService').createMediaInspector({ runsRoot: () => path.join(config.getAppPaths().runtimesRoot, 'pipeline-runs'), ffmpegPath: resolveFfmpegPath, ffprobePath: resolveFfprobePath });
  }
  return mediaInspector(output, args);
}
function getOperations() {
  if (!operations) operations = createOperations({
    version: app.getVersion(),
    humanizeError: config.humanizeError,
    modelManager: require('../agent/modelManager.cjs').createModelManager({
      models: require('./modelService'),
      listTools: listModelTools,
      hardware: async () => (await config.readConfig()).hardware || require('./hardwareService').detectHardwareSnapshot(),
      storage: () => require('./hardwareService').detectStorageSnapshot(),
      changed: (tool, reason) => notifyModelChange?.(tool, reason),
      withIdlePipeline: operation => require('./pipelineExecutionService').withIdlePipelineForToolAction(operation),
    }),
    importHyperFramesProject: args => require('./hyperFramesProjectService').importHyperFramesProject(args),
    studio: require('./studioService').studio,
    blender: require('./studioActions').blender,
    editorDiagnostics: require('./agentEditorTools').diagnose,
    editorInventory: require('./agentEditorTools').editorInventory,
    editorProjects: require('./editorProjectService'),
    async previewEditor(run, review, args) {
      if (review.reviewContext.projectId) {
        const project = await require('./editorProjectService').open(review.reviewContext.projectId);
        review = {...review, artifact:project.asset, reviewContext:{...review.reviewContext, recipe:project.recipe}};
      }
      return require('./mediaEditorService').previewEditor(run, review, args, inspectMedia);
    },
    inspectMedia,
    deliverMedia,
    toolCapabilities: id => require('../shared/pipelineCapabilities.cjs').getToolPipelineCapabilities(id),
    discover: (section,args) => require('./agentCapabilityService').discover(section,args),
    diagnostics: (...args) => require('./agentCapabilityService').diagnostics(...args),
    async catalog() {
      const registry = require('./toolRegistry');
      await registry.initializeToolRegistry();
      const {catalog} = require('../shared/darktableCatalog.cjs');
      return catalog([], registry.getToolCatalog()).store;
    },
    maintainTool: (args, job) => require('./agentCapabilityService').maintainTool(args, job, notifyStoreChange),
    changeToolState: (tool, action) => require('./agentCapabilityService').changeToolState(tool, action),
    readConfig: config.readConfig,
    schema: require('../shared/pipelineSchema.cjs'),
    store: require('./pipelineStoreService'),
    execution: require('./pipelineExecutionService'),
    listTools: listModelTools,
    listModels: tool => require('./modelService').listDownloadedModels(tool),
    recordings: require('./recordingService'),
    listOutputFolders: () => require('./pipelineOutputFolders').listOutputFolders(),
    createOutputFolder: name => require('./pipelineOutputFolders').createOutputFolder(name),
    moveOutput: (file, folder) => require('./pipelineExecutionService').withIdlePipelineForToolAction(() =>
      require('./pipelineOutputStoreService').moveOutputToFolder(file, folder)),
    listOutputs: (runId,outputId) => require('./pipelineOutputStoreService').listPipelineOutputs({runId,outputId}),
    runsRoot: () => path.join(config.getAppPaths().runtimesRoot, 'pipeline-runs'),
  });
  return operations;
}
function getBridge() {
  if (!bridge) bridge = createBridge({
    descriptorPath: path.join(config.getAppPaths().configRoot, 'agent-connection.json'),
    sanitizeError: config.humanizeError,
    dispatch: async (method, params) => {
      if (!(await config.readConfig()).agentAccessEnabled) throw new Error('Agent access is disabled in Settings.');
      return getOperations().dispatch(method, params);
    },
  });
  return bridge;
}
function clientDirectory() { return app.isPackaged ? path.join(process.resourcesPath, 'agent') : path.join(__dirname, '..', 'agent'); }
async function getAgentAccess() {
  return { enabled: Boolean((await config.readConfig()).agentAccessEnabled), running: Boolean(bridge?.isRunning()),
    serverPath: path.join(clientDirectory(), 'server.cjs'), cliPath: path.join(clientDirectory(), 'cli.cjs'),
    extensionPath: app.isPackaged ? path.join(process.resourcesPath, 'LocalAIHub.mcpb') : path.join(__dirname, '..', '..', 'release', 'LocalAIHub.mcpb'),
    descriptorPath: path.join(config.getAppPaths().configRoot, 'agent-connection.json') };
}
let retentionTimer;
function scheduleRetention(enabled){
  clearInterval(retentionTimer);
  if(!enabled)return;
  const cleanup=()=>require('./managedRemoval').sweep().catch(()=>{});
  retentionTimer=setInterval(cleanup,86400000);
  retentionTimer.unref();
  cleanup();
}
function setAgentAccess(enabled) {
  if (typeof enabled !== 'boolean') return Promise.reject(new Error('Choose whether agent access is enabled.'));
  const task = transition.then(async () => {
    if (enabled) {
      await getBridge().start();
      try { await config.updateConfig(current => ({ ...current, agentAccessEnabled: true })); }
      catch (error) { await getBridge().stop(); throw error; }
    } else {
      await config.updateConfig(current => ({ ...current, agentAccessEnabled: false }));
      await getBridge().stop();
      operations?.clearSession();
      if (mediaDelivery) await mediaDelivery.stop();
    }
    scheduleRetention(enabled);
    return getAgentAccess();
  });
  transition = task.catch(() => {});
  return task;
}
async function startAgentAccess(onModelChange, onStoreChange) { notifyStoreChange = onStoreChange; notifyModelChange = onModelChange; return setAgentAccess(Boolean((await config.readConfig()).agentAccessEnabled)); }
async function stopAgentAccess() { await transition; scheduleRetention(false); if (bridge) await bridge.stop(); if (mediaDelivery) await mediaDelivery.stop(); }
function rememberAgentRun(run) { getOperations().remember(run); }
module.exports = { getAgentAccess, setAgentAccess, startAgentAccess, stopAgentAccess, rememberAgentRun };
