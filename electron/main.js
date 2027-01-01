const path = require('path');
const fs = require('fs');
const agentAccess = require('./services/agentAccessService');
let phone;
const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  desktopCapturer,
  ipcMain,
  Menu,
  Notification,
  protocol,
  screen,
  session,
  Tray,
  nativeImage,
  shell,
} = require('electron');

const {
  deleteGraphWorkflowPreset,
  deletePromptStyle,
  ensureStorage,
  getAppPaths,
  humanizeError,
  listGraphWorkflowPresets,
  markFirstLaunchComplete,
  readConfig,
  saveHardwareDetection,
  updateConfig,
  upsertGraphWorkflowPreset,
  upsertPromptStyle,
  upsertTool,
} = require('./services/configService');
const {
  browseRemoteModels,
  cancelModelDownload,
  countDownloadedModels,
  deleteModel,
  downloadModel,
  getModelDownloadPreflight,
  invalidateModelInventoryCache,
  listDownloadedModels,
  listToolAssets,
  readModelSettings,
  saveModelManagerSettings,
  sanitizeModelSourceUrl,
  supportsModelManager,
} = require('./services/modelService');
const {
  buildKoboldCppLaunchConfiguration,
  getKoboldCppSetup,
  saveKoboldCppLaunchSelection,
} = require('./services/koboldCppService');
const { invalidateDiscoveryCache, syncDiscoveredTools } = require('./services/toolDiscoveryService');
const { detectHardwareSnapshot, getLiveResourceUsage } = require('./services/hardwareService');
const {
  getToolInstallPreflight,
  inspectToolRepair,
  installTool,
  repairToolInstallation,
  uninstallTool,
  updateToolInstallation,
} = require('./services/installerService');
const { buildOllamaUnavailableMessage, listOllamaModels, chatWithOllama, finishOllamaSession, prepareOllamaSession, refreshOwnedOllamaSessionProcesses, waitForOllamaReady } = require('./services/ollamaService');
const { buildAiderLaunchConfiguration, inspectAiderProject, listAiderLaunchModels } = require('./services/aiderService');
const {
  disposeAllRuntimes,
  getRuntimeOutputSnapshot,
  isToolActive,
  isToolRuntimeSettling,
  launchToolFromUserAction,
  prepareToolForMaintenance,
  sendInputToTool,
  setRuntimeEventSink,
  stopTool,
} = require('./services/processService');
const { listSnapshots, restoreSnapshot, saveSnapshot } = require('./services/snapshotService');
const {
  LIBRARY_TYPES,
  PREVIEW_URL_SCHEME,
  createAssetLibrary,
  deleteAssetLibrary,
  getAssetLibraryItemPreview,
  importAssetLibraryItems,
  listAssetLibraries,
  removeAssetLibraryItem,
  renameAssetLibrary,
  resolveAssetLibraryPreviewRequest,
  updateColorPaletteItem,
} = require('./services/assetLibraryService');
const {
  ASSET_FILE_EXTENSIONS,
  buildHyperFramesProjectPipelineDraft,
  createHyperFramesProject,
  importHyperFramesProject,
  createHyperFramesProjectTextFile,
  deleteHyperFramesProject,
  deleteHyperFramesProjectAsset,
  deleteHyperFramesProjectFile,
  duplicateHyperFramesProject,
  duplicateHyperFramesProjectAsset,
  duplicateHyperFramesProjectFile,
  ensureHyperFramesProjectAuthoringRuntime,
  getHyperFramesProjectAssetReference,
  getHyperFramesProjectEditorState,
  getHyperFramesProjectHealth,
  importHyperFramesProjectAssets,
  inspectHyperFramesProject,
  listHyperFramesProjectAssets,
  listHyperFramesProjectFiles,
  listHyperFramesProjectTemplates,
  listHyperFramesProjects,
  openHyperFramesProjectFolder,
  readHyperFramesProjectTextFile,
  renameHyperFramesProject,
  renameHyperFramesProjectAsset,
  renameHyperFramesProjectFile,
  saveHyperFramesProjectTextFile,
} = require('./services/hyperFramesProjectService');
const { createHyperFramesStudioService } = require('./services/hyperFramesStudioService');
const { inspectCleanupTargets, runCleanup } = require('./services/storageCleanupService');
const { dismissManagedDataMigration, getStorageOverview, setManagedDataRoot } = require('./services/storageLocationService');
const { getToolCatalog, getToolManifest, initializeToolRegistry } = require('./services/toolRegistry');
const { getManifestStatus } = require('./services/manifestService');
const { getProviderManifestStatus, initializeProviderRegistry } = require('./services/providerRegistry');
const {
  chatWithProvider,
  disconnectProvider,
  listProviderConnections,
  listProviderModels,
  saveProviderConnection,
  setProviderStateChangeSink,
  testProviderConnection,
} = require('./services/providerService');
const { getStatisticsCoreSnapshot, getStatisticsSnapshot, getStatisticsStorageSnapshot, invalidateStatisticsIndexSections, recordToolLaunch, recordVramSample } = require('./services/statisticsService');
const { getToolUpdateSnapshot, refreshInstalledToolUpdates } = require('./services/toolUpdateService');
const { transcribeWithWhisper } = require('./services/whisperService');
require('./services/facialAnimation').setWhisper(async()=>toolLookup('whisper',(await buildAppState()).tools));
const { buildMergedToolStateList, getResolvedToolState } = require('./services/toolStateService');
const { createUpdateService } = require('./services/updateService');
const { disposeBackgroundTasks } = require('./services/backgroundTaskService');
const {
  cancelPipelineRecordInput,
  cancelPipelineRun,
  getActiveRunSnapshot,
  handlePipelineRecordingStatus,
  resumePipelineValidation,
  runPipeline,
  setPipelineEventSink,
  setPipelineRecordingController,
  startPipelineRecordInput,
  stopPipelineRecordInput,
} = require('./services/pipelineExecutionService');
const { deletePipeline, getPipeline, listPipelines, savePipeline } = require('./services/pipelineStoreService');
const { buildPipelineOutputDeletionPreview, deletePipelineOutput, listPipelineOutputs } = require('./services/pipelineOutputStoreService');
const { redactSensitiveText } = require('./services/redactionService');
const { appendLog } = require('./services/logService');
const { appendSupportGuidance, recordSupportEvent } = require('./services/supportEventService');
const {
  buildSystemInfoText,
  collectSupportData,
  createDiagnosticsBundle,
  getDiagnosticsRoot,
} = require('./services/diagnosticsService');

const appUpdateService = createUpdateService({
  openExternalImpl: (url) => shell.openExternal(url),
});
const {
  cancelRecording: cancelFfmpegRecording,
  deleteRecording: deleteStoredRecording,
  listRecordingFolders, createRecordingFolder, moveRecording, deleteRecordingFolder, withRecordingOrganization, setOtherActiveRecording,
  disposeRecording: disposeFfmpegRecording,
  getActiveRecording: getActiveFfmpegRecording,
  listRecordingDevices,
  listRecentRecordings,
  openRecording,
  openRecordingsFolder,
  revealRecording,
  setRecordingEventSink: setFfmpegRecordingEventSink,
  startRecording: startFfmpegRecording,
  stopRecording: stopFfmpegRecording,
} = require('./services/recordingService');
const { createSystemAudioRecordingService } = require('./services/systemAudioRecordingService');
const { createSystemAudioCaptureAdapter } = require('./services/systemAudioCaptureAdapter');
const { normalizeOverlaySelection } = require('./services/regionSelectionService');
const { buildTrayMenuTemplate, getTrayTooltip } = require('./services/trayMenuService');
const {
  getScreenMode,
  normalizeScreenMode,
  setScreenMode,
  toggleFullscreen,
} = require('./services/windowModeService');

const systemAudioCaptureAdapter = createSystemAudioCaptureAdapter({
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  session,
});
const systemAudioRecordingService = createSystemAudioRecordingService({ captureAdapter: systemAudioCaptureAdapter });
setOtherActiveRecording(() => systemAudioRecordingService.getActiveRecording());
let recordingStartInProgress = null;
const storageOperations = require('./services/storageOperations');
storageOperations.watch(() => recordingStartInProgress || getActiveRecording());

function isSystemAudioRecordingRequest(payload = {}) {
  return payload?.systemAudio === true || payload?.mode === 'systemAudio';
}

function getActiveRecording() {
  return systemAudioRecordingService.getActiveRecording() || getActiveFfmpegRecording();
}

function setRecordingEventSink(sink) {
  setFfmpegRecordingEventSink(sink);
  systemAudioRecordingService.setRecordingEventSink(sink);
}

async function startRecording(payload = {}, context = {}) {
  if (isQuitting) throw new Error('Local AI Hub is closing.');
  storageOperations.assertWritable();
  if (recordingStartInProgress || getActiveRecording()) {
    throw new Error('A recording is already active. Stop or cancel it before starting another one.');
  }
  recordingStartInProgress = withRecordingOrganization(() => isSystemAudioRecordingRequest(payload)
    ? systemAudioRecordingService.startRecording(payload, context)
    : startFfmpegRecording(payload, context));
  try {
    return await recordingStartInProgress;
  } finally {
    recordingStartInProgress = null;
  }
}

async function stopRecording() {
  if (systemAudioRecordingService.getActiveRecording()) return systemAudioRecordingService.stopRecording();
  return stopFfmpegRecording();
}

async function cancelRecording() {
  if (systemAudioRecordingService.getActiveRecording()) return systemAudioRecordingService.cancelRecording();
  return cancelFfmpegRecording();
}

async function disposeRecording() {
  if (systemAudioRecordingService.getActiveRecording()) return systemAudioRecordingService.disposeRecording();
  return disposeFfmpegRecording();
}

async function deleteRecording(id, options) {
  if (getActiveRecording()?.id === String(id || '').trim()) {
    throw new Error('Stop or cancel the active recording before deleting it.');
  }
  return deleteStoredRecording(id, options);
}

setPipelineRecordingController({
  async start({ config, nodeId, runId }) {
    return startRecording(config, {
      displays: listRecordingDisplays(),
      recordingContext: {
        nodeId,
        runId,
        type: 'pipelineRun',
      },
    });
  },
  cancel: () => cancelRecording(),
  stop: () => stopRecording(),
});

const APP_USER_MODEL_ID = 'com.localaihub.desktop';
const TOOL_HEALTH_CHECK_INTERVAL_MS = 5000;
const TOOL_UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LIVE_RESOURCE_CACHE_TTL_MS = 5000;
try {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PREVIEW_URL_SCHEME,
      privileges: {
        secure: true,
        standard: true,
        stream: true,
        supportFetchAPI: true,
      },
    },
  ]);
} catch {
  // Electron only allows scheme registration before app readiness; ignore duplicate registration in test-like reloads.
}

const hyperFramesStudioService = createHyperFramesStudioService({ BrowserWindow, session });
storageOperations.protect(hyperFramesStudioService, ['start', 'stop']);
storageOperations.watch(() => ['starting', 'running'].includes(hyperFramesStudioService.getStatus().status));
storageOperations.protect(systemAudioRecordingService, ['stopRecording', 'cancelRecording']);

let mainWindow = null;
let tray = null;
let cachedTrayToolItems = [];
let trayToolRefreshPromise = null;
let trayRecordingStopPromise = null;
let regionSelectionWindow = null;
let regionSelectionDisplay = null;
let regionSelectionPromise = null;
let regionSelectionResolve = null;
let regionSelectionReject = null;
let isQuitting = false;
let closeBehaviorPreference = 'exit';
let screenModePreference = 'windowed';
let shutdownComplete = false;
let shutdownPromise = null;
let backgroundHealthInterval = null;
let toolUpdateInterval = null;
let healthCheckBusy = false;
let toolUpdateCheckPromise = null;
let lastWindowActivity = { focused: true, visible: true };
let liveResourceCache = {
  key: '',
  timestamp: 0,
  value: null,
};
const tabOwnedRequestControllers = {
  modelCatalog: new Map(),
  statistics: new Map(),
};
let fatalAppErrorHandled = false;
let appStartupComplete = false;

function toError(value) {
  if (value instanceof Error) {
    return value;
  }

  return new Error(typeof value === 'string' ? value : 'Unknown startup error');
}

function getDiagnosticLogPath() {
  try {
    return path.join(app.getPath('temp'), 'LocalAIHub-startup.log');
  } catch {
    return path.join(process.cwd(), 'LocalAIHub-startup.log');
  }
}

function normalizeDiagnosticValue(value) {
  if (value instanceof Error) {
    return {
      message: redactSensitiveText(value.message || ''),
      stack: redactSensitiveText(value.stack || ''),
      code: value.code,
      stdout: redactSensitiveText(value.stdout || ''),
      stderr: redactSensitiveText(value.stderr || ''),
    };
  }

  if (Array.isArray(value)) {
    return value.map((entry) => normalizeDiagnosticValue(entry));
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeDiagnosticValue(entry)]));
  }

  return typeof value === 'string' ? redactSensitiveText(value) : value;
}

function writeDiagnosticLog(label, error, context = {}) {
  const diagnosticPath = getDiagnosticLogPath();
  const payload = {
    appVersion: app.getVersion(),
    context: normalizeDiagnosticValue(context),
    isPackaged: app.isPackaged,
    message: redactSensitiveText(error?.message || String(error)),
    stack: redactSensitiveText(error?.stack || ''),
    timestamp: new Date().toISOString(),
  };

  try {
    fs.appendFileSync(diagnosticPath, `[${payload.timestamp}] [${label}] ${JSON.stringify(payload)}\n`, 'utf8');
    return diagnosticPath;
  } catch {
    return null;
  }
}

function reportFatalAppError(error, context = {}) {
  if (fatalAppErrorHandled) {
    return;
  }

  fatalAppErrorHandled = true;
  const normalizedError = toError(error);
  const diagnosticPath = writeDiagnosticLog('fatal-startup-error', normalizedError, context);
  const message = humanizeError(normalizedError, 'Local AI Hub could not start correctly on this PC.');

  dialog.showErrorBox(
    'Local AI Hub could not start',
    diagnosticPath
      ? `${message}\n\nA startup diagnostic log was saved to:\n${diagnosticPath}`
      : `${message}\n\nLocal AI Hub could not save a startup diagnostic log.`,
  );

  isQuitting = true;
  app.exit(1);
}

function reportPostStartupUnhandledRejection(reason, context = {}) {
  const normalizedError = toError(reason);
  const diagnosticPath = writeDiagnosticLog('main-process-unhandled-rejection', normalizedError, context);
  try {
    console.error('[Local AI Hub] Main-process promise rejection after startup:', normalizedError, diagnosticPath || '');
  } catch {
    return;
  }
}

function normalizeCloseBehavior(value) {
  return String(value || '').trim().toLowerCase() === 'tray' ? 'tray' : 'exit';
}

function setCloseBehaviorPreference(value) {
  closeBehaviorPreference = normalizeCloseBehavior(value);
}

function setScreenModePreference(value) {
  screenModePreference = normalizeScreenMode(value);
}

function shouldMinimizeToTrayOnClose() {
  return closeBehaviorPreference !== 'exit';
}

async function shutdownOwnedResources() {
  if (backgroundHealthInterval) {
    clearInterval(backgroundHealthInterval);
    backgroundHealthInterval = null;
  }
  if (toolUpdateInterval) {
    clearInterval(toolUpdateInterval);
    toolUpdateInterval = null;
  }

  cancelRecordingRegionSelection();
  await recordingStartInProgress?.catch(() => null);
  if (getActiveRecording()?.recordingContext === 'pipelineRun') {
    await cancelRecording().catch(() => null);
  } else {
    await disposeRecording().catch(() => null);
  }
  await hyperFramesStudioService.dispose().catch(() => null);
  await disposeAllRuntimes().catch(() => null);
  await disposeBackgroundTasks().catch(() => null);
  appUpdateService.dispose();
}

const blenderJobs = require('./services/renderWorkers').attach({
  paths:getAppPaths,
  worker:path.join(app.isPackaged ? process.resourcesPath : __dirname,'helpers','blender_scene.py'),
  ffmpeg:()=>require('./services/mediaCompositionService').resolveFfmpegPath(),
});

require('./services/studioActions').setJobs(blenderJobs);

async function requestAppQuit() {
  if (!shutdownPromise) {
    shutdownPromise = (async () => {
      isQuitting = true;
      phone?.stop();
      await blenderJobs.shutdown();
      await agentAccess.stopAgentAccess();
      await shutdownOwnedResources();
      shutdownComplete = true;

      if (tray && !tray.isDestroyed()) {
        tray.destroy();
        tray = null;
      }

      app.quit();
      return true;
    })().catch((error) => {
      shutdownPromise = null;
      shutdownComplete = false;
      isQuitting = false;
      throw error;
    });
  }

  return shutdownPromise;
}

function reportShutdownError(error, context = {}) {
  const diagnosticPath = writeDiagnosticLog('shutdown-error', toError(error), context);
  dialog.showErrorBox(
    'Local AI Hub could not close cleanly',
    diagnosticPath
      ? `Local AI Hub hit a shutdown problem and saved a diagnostic log to:\n${diagnosticPath}`
      : humanizeError(error, 'Local AI Hub hit a shutdown problem while closing.'),
  );
}

function getRendererUrl() {
  if (process.env.VITE_DEV_SERVER_URL) {
    return process.env.VITE_DEV_SERVER_URL;
  }

  return `file://${path.join(__dirname, '..', 'dist', 'index.html')}`;
}

function getAppIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', 'icon.ico');
}

function createTrayIcon() {
  const trayImage = nativeImage.createFromPath(getAppIconPath());
  return trayImage.isEmpty() ? nativeImage.createEmpty() : trayImage.resize({ width: 16, height: 16 });
}

function getStopMessage(tool) {
  if (tool?.interfaceMode === 'external-browser' && tool?.launchUrl) {
    return `${tool.name} stopped. You can close the browser tab.`;
  }

  return `${tool?.name || 'The tool'} was stopped.`;
}

async function notify(title, body, options = {}) {
  if (!Notification.isSupported()) {
    return null;
  }

  const notification = new Notification({
    title,
    body,
    icon: getAppIconPath(),
    ...options,
  });
  notification.show();
  return notification;
}

function openInternalToolInterface(tool) {
  if (!tool || !String(tool.interfaceMode || '').startsWith('embedded-') || !mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  showWindow();
  mainWindow.webContents.send('app:open-tool-ui', {
    toolId: tool.id,
    interfaceMode: tool.interfaceMode,
  });
}

async function maybeNotifyStoppedTool(tool) {
  if (tool?.interfaceMode === 'external-browser' && tool?.launchUrl) {
    await notify('Local AI Hub', getStopMessage(tool));
  }
}

async function launchToolFromExplicitUserAction(tool, options = {}) {
  const launchedTool = await launchToolFromUserAction(tool, options);
  await recordToolLaunch(tool).catch(() => null);
  const nextState = await buildAppState();
  const nextTool = toolLookup(tool.id, nextState.tools);
  openInternalToolInterface({
    ...nextTool,
    interfaceMode: launchedTool?.interfaceMode || nextTool?.interfaceMode,
  });
  return {
    nextState,
    nextTool: {
      ...nextTool,
      interfaceMode: launchedTool?.interfaceMode || nextTool?.interfaceMode,
      lastLaunchWarning: launchedTool?.lastLaunchWarning || nextTool?.lastLaunchWarning,
    },
  };
}

async function hasConfiguredRunningTools() {
  const config = await readConfig();
  return Object.values(config.tools || {}).some((tool) => tool.status === 'running');
}

function getWindowActivityPayload() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return {
      focused: false,
      visible: false,
    };
  }

  return {
    focused: mainWindow.isFocused(),
    visible: mainWindow.isVisible() && !mainWindow.isMinimized(),
  };
}

function broadcastWindowActivity(force = false) {
  const nextActivity = getWindowActivityPayload();
  if (
    !force &&
    nextActivity.focused === lastWindowActivity.focused &&
    nextActivity.visible === lastWindowActivity.visible
  ) {
    return nextActivity;
  }

  lastWindowActivity = nextActivity;
  mainWindow?.webContents.send('app:window-activity', nextActivity);
  return nextActivity;
}

function getScreenModePayload(screenMode = getScreenMode(mainWindow)) {
  return {
    isFullscreen: screenMode === 'fullscreen',
    screenMode,
  };
}

function broadcastScreenMode(screenMode = getScreenMode(mainWindow)) {
  const payload = getScreenModePayload(screenMode);
  mainWindow?.webContents.send('window:screen-mode-changed', payload);
  return payload;
}

function focusMainWindowFromRenderer(reason = 'renderer-focus-request') {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return getWindowActivityPayload();
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }

  mainWindow.focus();
  mainWindow.webContents.focus();
  const activity = broadcastWindowActivity(true);
  appendLog('renderer', 'info', 'Renderer requested app window focus.', {
    focused: activity.focused,
    reason: String(reason || 'renderer-focus-request').slice(0, 120),
    visible: activity.visible,
  }).catch(() => null);
  return activity;
}
function showConfirmDialogFromRenderer(payload = {}) {
  const message = String(payload?.message || '').trim() || 'Continue?';
  const result = dialog.showMessageBoxSync(mainWindow || undefined, {
    buttons: ['Cancel', 'OK'],
    cancelId: 0,
    defaultId: 1,
    message,
    noLink: true,
    title: 'Local AI Hub',
    type: 'question',
  });
  const confirmed = result === 1;
  focusMainWindowFromRenderer('main-process-confirm');
  appendLog('renderer', 'info', 'Main-process confirm closed.', {
    confirmed,
    messageLength: message.length,
  }).catch(() => null);
  return confirmed;
}
async function updateHealthMonitor(options = {}) {
  const hasRunningTools =
    typeof options.hasRunningTools === 'boolean' ? options.hasRunningTools : await hasConfiguredRunningTools();

  if (!hasRunningTools) {
    if (backgroundHealthInterval) {
      clearInterval(backgroundHealthInterval);
      backgroundHealthInterval = null;
    }
    return;
  }

  if (backgroundHealthInterval || isQuitting) {
    return;
  }

  backgroundHealthInterval = setInterval(() => {
    checkRunningToolsHealth().catch(() => null);
  }, TOOL_HEALTH_CHECK_INTERVAL_MS);
}

function buildLiveResourceCacheKey(targetPath, options = {}) {
  return JSON.stringify({
    includeDisk: options.includeDisk !== false,
    targetPath: String(targetPath || ''),
  });
}

async function getCachedLiveResources(targetPath, options = {}) {
  const cacheKey = buildLiveResourceCacheKey(targetPath, options);
  if (
    liveResourceCache.value &&
    liveResourceCache.key === cacheKey &&
    Date.now() - liveResourceCache.timestamp < LIVE_RESOURCE_CACHE_TTL_MS
  ) {
    return liveResourceCache.value;
  }

  const resources = await getLiveResourceUsage(targetPath, options);
  liveResourceCache = {
    key: cacheKey,
    timestamp: Date.now(),
    value: resources,
  };
  return resources;
}

async function getDownloadedModelCountSnapshot() {
  const config = await readConfig();
  const tools = Object.values(config.tools || {}).filter((tool) => supportsModelManager(tool));
  const counts = await Promise.all(tools.map((tool) => countDownloadedModels(tool).catch(() => 0)));
  return counts.reduce((total, count) => total + count, 0);
}

function sendAppStateUpdate(payload) {
  if (!payload) {
    return;
  }

  mainWindow?.webContents.send('app:state-updated', payload);
}

async function refreshOpenAppState(options = {}) {
  const state = await buildAppState(options);
  sendAppStateUpdate(state);
  await updateHealthMonitor({ hasRunningTools: state.tools.some((tool) => tool.status === 'running') }).catch(() => null);
  await updateTrayMenu().catch(() => null);
  return state;
}

async function buildAppState(options = {}) {
  await initializeToolRegistry({ refreshRemote: Boolean(options.refreshManifest) });
  await initializeProviderRegistry();
  await syncDiscoveredTools({ force: Boolean(options.forceDiscovery) });

  const config = await readConfig();
  let hardware = config.hardware;

  if (!hardware || !Array.isArray(hardware.disks) || hardware.disks.length === 0) {
    hardware = await detectHardwareSnapshot();
    await saveHardwareDetection(hardware);
  }

  const latestConfig = await readConfig();
  const paths = getAppPaths();
  const storage = await getStorageOverview();
  const manifests = getToolCatalog();
  const tools = await buildMergedToolStateList({
    config: latestConfig,
    includeSnapshots: false,
    resolveStatuses: true,
    syncDiscovered: false,
  });
  const downloadedModelCount = (
    await Promise.all(
      tools
        .filter((tool) => supportsModelManager(tool))
        .map((tool) => countDownloadedModels(tool).catch(() => 0)),
    )
  ).reduce((total, count) => total + count, 0);

  return {
    appDataPath: paths.configRoot,
    appInstallPath: paths.appInstallDir,
    downloadedModelCount,
    executablePath: paths.executablePath,
    firstLaunch: !latestConfig.firstLaunchCompleted,
    graphWorkflowPresets: latestConfig.graphWorkflowPresets || [],
    promptStyles: latestConfig.promptStyles || [],
    hardware,
    logsPath: paths.logsRoot,
    managedDataPath: paths.managedRoot,
    manifests,
    manifestStatus: getManifestStatus(),
    providerManifestStatus: getProviderManifestStatus(),
    providers: await listProviderConnections(),
    resources: await getCachedLiveResources(paths.managedRoot, { includeDisk: true }),
    settings: {
      checkForUpdatesOnLaunch: Boolean(latestConfig.checkForUpdatesOnLaunch),
      closeBehavior: normalizeCloseBehavior(latestConfig.closeBehavior),
      screenMode: normalizeScreenMode(latestConfig.screenMode),
      homeChecklistDismissed: Boolean(latestConfig.homeChecklistDismissed),
      liveResourcePolling: Boolean(latestConfig.liveResourcePolling),
      moveDeletedPipelineOutputsToRecycleBin: latestConfig.moveDeletedPipelineOutputsToRecycleBin !== false,
    },
    appUpdate: await appUpdateService.getSnapshot(),
    storage,
    toolUpdates: await getToolUpdateSnapshot(tools),
    tools,
  };
}

function showWindow() {
  if (!mainWindow) {
    return;
  }

  mainWindow.show();
  mainWindow.focus();
}

function serializeRecordingDisplay(display, index, primaryId) {
  const bounds = {
    x: Math.trunc(Number(display.bounds?.x) || 0),
    y: Math.trunc(Number(display.bounds?.y) || 0),
    width: Math.trunc(Number(display.bounds?.width) || 0),
    height: Math.trunc(Number(display.bounds?.height) || 0),
  };
  const captureRect = screen.dipToScreenRect(null, bounds);
  return {
    id: String(display.id),
    name: String(display.label || '').trim() || (String(display.id) === primaryId ? 'Primary display' : `Display ${index + 1}`),
    primary: String(display.id) === primaryId,
    bounds,
    captureBounds: {
      x: Math.trunc(Number(captureRect?.x) || 0),
      y: Math.trunc(Number(captureRect?.y) || 0),
      width: Math.trunc(Number(captureRect?.width) || 0),
      height: Math.trunc(Number(captureRect?.height) || 0),
    },
    scaleFactor: Number(display.scaleFactor) || 1,
  };
}

function listRecordingDisplays() {
  const primaryId = String(screen.getPrimaryDisplay()?.id ?? '');
  return screen.getAllDisplays().map((display, index) => serializeRecordingDisplay(display, index, primaryId));
}

function settleRecordingRegionSelection(result, error = null) {
  const selectionWindow = regionSelectionWindow;
  const resolve = regionSelectionResolve;
  const reject = regionSelectionReject;
  regionSelectionWindow = null;
  regionSelectionDisplay = null;
  regionSelectionPromise = null;
  regionSelectionResolve = null;
  regionSelectionReject = null;

  if (selectionWindow && !selectionWindow.isDestroyed()) {
    selectionWindow.destroy();
  }
  if (error) {
    reject?.(error);
  } else {
    resolve?.(result);
  }
  if (!isQuitting && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
}

function cancelRecordingRegionSelection() {
  if (!regionSelectionPromise) {
    return false;
  }
  settleRecordingRegionSelection({ canceled: true, region: null });
  return true;
}

async function selectRecordingRegion(displayId) {
  if (regionSelectionPromise) {
    regionSelectionWindow?.focus();
    throw new Error('A region selection is already open. Finish or cancel it first.');
  }

  const rawDisplays = screen.getAllDisplays();
  const rawDisplay = rawDisplays.find((display) => String(display.id) === String(displayId || ''));
  if (!rawDisplay) {
    throw new Error('Choose an available display before selecting a region.');
  }
  const primaryId = String(screen.getPrimaryDisplay()?.id ?? '');
  const displayIndex = rawDisplays.indexOf(rawDisplay);
  regionSelectionDisplay = serializeRecordingDisplay(rawDisplay, displayIndex, primaryId);
  regionSelectionWindow = new BrowserWindow({
    x: regionSelectionDisplay.bounds.x,
    y: regionSelectionDisplay.bounds.y,
    width: regionSelectionDisplay.bounds.width,
    height: regionSelectionDisplay.bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'regionSelectionPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  regionSelectionWindow.setAlwaysOnTop(true, 'screen-saver');
  try {
    regionSelectionWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // The selector remains always-on-top when this workspace hint is unavailable.
  }
  regionSelectionWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  regionSelectionWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  regionSelectionWindow.once('closed', () => {
    if (regionSelectionPromise) {
      settleRecordingRegionSelection({ canceled: true, region: null });
    }
  });

  regionSelectionPromise = new Promise((resolve, reject) => {
    regionSelectionResolve = resolve;
    regionSelectionReject = reject;
  });
  const selectionPromise = regionSelectionPromise;
  try {
    await regionSelectionWindow.loadFile(path.join(__dirname, 'region-selection.html'));
    if (!regionSelectionWindow || regionSelectionWindow.isDestroyed()) {
      throw new Error('The region selector closed before it was ready.');
    }
    regionSelectionWindow.show();
    regionSelectionWindow.focus();
  } catch (error) {
    settleRecordingRegionSelection(null, error);
  }
  return selectionPromise;
}

function submitRecordingRegionSelection(event, selection) {
  if (!regionSelectionWindow || event.sender !== regionSelectionWindow.webContents || !regionSelectionDisplay) {
    throw new Error('Local AI Hub refused a region selection from an unexpected window.');
  }
  const region = normalizeOverlaySelection(
    selection,
    regionSelectionDisplay,
    (dipRect) => screen.dipToScreenRect(regionSelectionWindow, dipRect),
  );
  settleRecordingRegionSelection({ canceled: false, region });
  return { accepted: true };
}

function buildTrayToolItems(tools = []) {
  return tools.length > 0
    ? tools.map((tool) => ({
        label: tool.status === 'running' ? `Stop ${tool.name}` : `Launch ${tool.name}`,
        click: async () => {
          try {
            if (tool.status === 'running') {
              await stopTool(tool);
              await maybeNotifyStoppedTool(tool);
            } else if (tool.launchSupported === false) {
              await shell.openPath(tool.installDir);
            } else {
              await launchToolFromExplicitUserAction(tool, {
                launchContext: 'tray-menu',
              });
            }
            await updateTrayMenu();
          } catch {
            return null;
          }
        },
      }))
    : [{ label: 'No tools installed yet', enabled: false }];
}

async function refreshTrayToolItems() {
  if (!trayToolRefreshPromise) {
    trayToolRefreshPromise = (async () => {
      await initializeToolRegistry();
      const tools = await buildMergedToolStateList({
        includeSnapshots: false,
        resolveStatuses: false,
      });
      cachedTrayToolItems = buildTrayToolItems(tools);
    })().finally(() => {
      trayToolRefreshPromise = null;
    });
  }

  await trayToolRefreshPromise;
}

function stopActiveRecordingFromTray() {
  if (trayRecordingStopPromise || !getActiveRecording()) {
    return trayRecordingStopPromise;
  }

  trayRecordingStopPromise = stopRecording()
    .then(() => invalidateStatisticsIndexSections(['storage'], 'recording-stopped').catch(() => null))
    .catch(() => null)
    .finally(() => {
      trayRecordingStopPromise = null;
      updateTrayMenu({ refreshTools: false }).catch(() => null);
    });
  return trayRecordingStopPromise;
}

function applyTrayMenu() {
  if (!tray) {
    return;
  }

  const activeRecording = getActiveRecording();
  const template = buildTrayMenuTemplate({
    activeRecording,
    quit: () => {
      requestAppQuit().catch((error) => reportShutdownError(error, { phase: 'tray-quit' }));
    },
    showWindow,
    stopRecording: stopActiveRecordingFromTray,
    toolItems: cachedTrayToolItems,
  });
  tray.setToolTip(getTrayTooltip(activeRecording));
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

async function updateTrayMenu(options = {}) {
  applyTrayMenu();
  if (options.refreshTools === false) {
    return;
  }

  await refreshTrayToolItems();
  applyTrayMenu();
}

function handleTrayClick() {
  if (getActiveRecording()) {
    tray?.popUpContextMenu();
    return;
  }

  showWindow();
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1160,
    minHeight: 760,
    backgroundColor: '#0a111d',
    autoHideMenuBar: true,
    icon: getAppIconPath(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const rendererUrl = getRendererUrl();
  if (rendererUrl.startsWith('file://')) {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  } else {
    mainWindow.loadURL(rendererUrl);
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    broadcastWindowActivity(true);
    if (screenModePreference !== 'fullscreen') {
      broadcastScreenMode('windowed');
      return;
    }

    setImmediate(() => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return;
      }

      try {
        broadcastScreenMode(setScreenMode(mainWindow, screenModePreference));
      } catch (error) {
        appendLog('window', 'warn', 'Saved fullscreen mode could not be applied on launch.', {
          message: error?.message || String(error),
        }).catch(() => null);
        broadcastScreenMode();
      }
    });
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.alt && !input.control && !input.isAutoRepeat && !input.meta && !input.shift) {
      event.preventDefault();
      broadcastScreenMode(toggleFullscreen(mainWindow));
    }
  });

  mainWindow.on('enter-full-screen', () => {
    broadcastScreenMode('fullscreen');
  });

  mainWindow.on('leave-full-screen', () => {
    broadcastScreenMode('windowed');
  });

  mainWindow.on('focus', () => {
    broadcastWindowActivity(true);
  });

  mainWindow.on('blur', () => {
    broadcastWindowActivity(true);
  });

  mainWindow.on('show', () => {
    broadcastWindowActivity(true);
  });

  mainWindow.on('hide', () => {
    broadcastWindowActivity(true);
  });

  mainWindow.on('restore', () => {
    broadcastWindowActivity(true);
  });

  mainWindow.on('minimize', () => {
    broadcastWindowActivity(true);
  });

  mainWindow.on('close', (event) => {
    if (shutdownComplete) {
      return;
    }

    if (shouldMinimizeToTrayOnClose()) {
      event.preventDefault();
      mainWindow.hide();
      broadcastWindowActivity(true);
      return;
    }

    event.preventDefault();
    requestAppQuit().catch((error) => reportShutdownError(error, { phase: 'window-close' }));
  });
}

function sendInstallProgress(payload) {
  mainWindow?.webContents.send('tools:install-progress', payload);
}

function sendUpdateProgress(payload) {
  mainWindow?.webContents.send('tools:update-progress', payload);
}

function sendModelProgress(payload) {
  mainWindow?.webContents.send('models:download-progress', payload);
}

function sendToolState(payload) {
  mainWindow?.webContents.send('tools:tool-state', payload);
}

function sendUnexpectedStop(payload) {
  mainWindow?.webContents.send('tools:unexpected-stop', payload);
}

function sendToolUpdateSummary(payload) {
  mainWindow?.webContents.send('tools:update-summary', payload);
}

function toolLookup(toolId, tools) {
  const tool = tools.find((item) => item.id === toolId);
  if (!tool) {
    throw new Error('Local AI Hub could not find that installed tool.');
  }
  return tool;
}

async function notifyModelChange(tool, reason) {
  await invalidateStatisticsIndexSections(['storage'], reason, { toolId: tool.id }).catch(() => null);
  sendAppStateUpdate({ downloadedModelCount: await getDownloadedModelCountSnapshot() });
}

function modelToolLookup(toolId, tools) {
  const tool = toolLookup(toolId, tools);
  if (!supportsModelManager(tool)) {
    throw new Error(`${tool.name} does not support the Model Manager yet.`);
  }
  return tool;
}

async function relaunchToolInBackground(toolId) {
  const state = await buildAppState();
  const tool = toolLookup(toolId, state.tools);
  await launchToolFromExplicitUserAction(tool, {
    skipOpenInterface: true,
    launchContext: 'notification-relaunch',
  });
  await notify('Local AI Hub', `${tool.name} is relaunching in the background.`).catch(() => null);
}

async function showUnexpectedStopNotification(payload) {
  if (!Notification.isSupported() || !payload?.toolId) {
    return;
  }

  const notification = new Notification({
    title: `${payload.toolName || 'A tool'} stopped`,
    body: payload.canRelaunch ? `${payload.message} Click Relaunch to start it again.` : payload.message,
    icon: getAppIconPath(),
    actions: payload.canRelaunch ? [{ type: 'button', text: 'Relaunch' }] : [],
    closeButtonText: 'Dismiss',
  });

  if (payload.canRelaunch) {
    notification.on('action', (_event, index) => {
      if (index === 0) {
        relaunchToolInBackground(payload.toolId).catch(() => null);
      }
    });

    notification.on('click', () => {
      relaunchToolInBackground(payload.toolId).catch(() => null);
    });
  } else {
    notification.on('click', showWindow);
  }

  notification.show();
}

async function checkRunningToolsHealth() {
  if (healthCheckBusy || isQuitting) {
    return;
  }

  healthCheckBusy = true;
  try {
    await initializeToolRegistry();
    const config = await readConfig();
    const activeRunningTools = [];
    const mergedTools = await buildMergedToolStateList({
      config,
      includeSnapshots: false,
      resolveStatuses: false,
      skipRegistryInit: true,
      syncDiscovered: false,
    });

    for (const mergedTool of mergedTools) {
      if (mergedTool.status !== 'running') {
        continue;
      }

      if (isToolRuntimeSettling(mergedTool.id)) {
        continue;
      }

      const active = await isToolActive(mergedTool).catch(() => false);
      if (active) {
        activeRunningTools.push(mergedTool);
        continue;
      }

      const message = `${mergedTool.name} stopped unexpectedly while it was running.`;
      await upsertTool({
        id: mergedTool.id,
        status: 'error',
        lastError: message,
      });
      const eventPayload = {
        toolId: mergedTool.id,
        toolName: mergedTool.name,
        status: 'error',
        lastError: message,
        message,
        canRelaunch: mergedTool.launchSupported !== false,
      };
      sendToolState(eventPayload);
      sendUnexpectedStop(eventPayload);
      await showUnexpectedStopNotification(eventPayload).catch(() => null);
    }

    if (activeRunningTools.length > 0) {
      await recordVramSample(activeRunningTools).catch(() => null);
    }

    await updateHealthMonitor({ hasRunningTools: activeRunningTools.length > 0 }).catch(() => null);
    await updateTrayMenu().catch(() => null);
  } finally {
    healthCheckBusy = false;
  }
}

async function runSilentToolUpdateCheck(tools = null) {
  if (toolUpdateCheckPromise) {
    return toolUpdateCheckPromise;
  }

  toolUpdateCheckPromise = (async () => {
    const toolList = tools || (await buildMergedToolStateList({ includeSnapshots: false, resolveStatuses: false }));
    await refreshInstalledToolUpdates(toolList).catch(() => null);
    const summary = await getToolUpdateSnapshot(toolList);
    sendToolUpdateSummary(summary);
    return summary;
  })();

  try {
    return await toolUpdateCheckPromise;
  } finally {
    toolUpdateCheckPromise = null;
  }
}

async function registerAssetLibraryPreviewProtocol() {
  if (registerAssetLibraryPreviewProtocol.registered) {
    return;
  }

  protocol.handle(PREVIEW_URL_SCHEME, async (request) => {
    try {
      const preview = await resolveAssetLibraryPreviewRequest(request.url);
      const buffer = await fs.promises.readFile(preview.filePath);
      return new Response(buffer, {
        headers: {
          'cache-control': 'no-store',
          'content-type': preview.mimeType,
        },
      });
    } catch (error) {
      return new Response(humanizeError(error, 'Local AI Hub could not load that asset preview.'), {
        status: 404,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
        },
      });
    }
  });

  registerAssetLibraryPreviewProtocol.registered = true;
}
registerAssetLibraryPreviewProtocol.registered = false;
function isCancellationError(error) {
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR';
}

function getTabOwnedRequestKey(event, requestId) {
  const normalizedRequestId = String(requestId || '').trim().slice(0, 180);
  if (!normalizedRequestId) {
    return '';
  }
  return `${event.sender.id}:${normalizedRequestId}`;
}

async function runTabOwnedRequest(event, payload, scope, handler) {
  const requestKey = getTabOwnedRequestKey(event, payload?.requestId);
  if (!requestKey) {
    return handler(null);
  }

  const controllers = tabOwnedRequestControllers[scope];
  const previousController = controllers.get(requestKey);
  previousController?.abort();
  const controller = new AbortController();
  controllers.set(requestKey, controller);
  const abortOnDestroyed = () => controller.abort();
  event.sender.once('destroyed', abortOnDestroyed);

  try {
    return await handler(controller.signal);
  } finally {
    event.sender.removeListener('destroyed', abortOnDestroyed);
    if (controllers.get(requestKey) === controller) {
      controllers.delete(requestKey);
    }
  }
}

function cancelTabOwnedRequest(event, payload, scope) {
  const requestKey = getTabOwnedRequestKey(event, payload?.requestId);
  const controllers = tabOwnedRequestControllers[scope];
  const controller = requestKey ? controllers.get(requestKey) : null;
  if (!controller) {
    return { canceled: false };
  }
  controller.abort();
  controllers.delete(requestKey);
  return { canceled: true };
}
async function withPlainEnglishErrors(handler, fallbackMessage, options = {}) {
  try {
    const data = await handler();
    if (options.refreshMode === 'deferred') {
      updateHealthMonitor().catch(() => null);
      updateTrayMenu({ refreshTools: false }).catch(() => null);
    } else if (options.refreshMode !== 'none') {
      await updateHealthMonitor().catch(() => null);
      await updateTrayMenu();
    }
    return { ok: true, data };
  } catch (error) {
    if (options.allowCancellation && isCancellationError(error)) {
      return {
        canceled: true,
        ok: false,
      };
    }
    return {
      ok: false,
      message: humanizeError(error, fallbackMessage),
      ...(error?.diagnosticCategory ? { diagnosticCategory: error.diagnosticCategory } : {}),
      ...(error?.providerDiagnostics ? { providerDiagnostics: error.providerDiagnostics } : {}),
    };
  }
}

function normalizeSettingsFolder(requestedPath) {
  const root = path.parse(requestedPath).root;
  if (!path.isAbsolute(requestedPath) || !root.replace(/[\\/]/g, '')) {
    throw new Error('Enter a full folder path including its drive or network share.');
  }
  const normalized = path.resolve(requestedPath);
  return normalized === path.parse(normalized).root ? path.join(normalized, 'LocalAIHub') : normalized;
}

function registerIpcHandlers() {
  ipcMain.handle('phone:control', (_event, action, args) => withPlainEnglishErrors(async () => {
    phone ||= require('./companion/server').create({api:require('./companion/dashboard').live(notifyModelChange)});
    const state = await phone.control(action,args);
    if (state.invite) {
      const QR = require('./companion/qr');
      const qr = new QR(-1, 1);
      qr.addData(state.invite);
      qr.make();
      state.matrix = qr.modules;
    }
    return state;
  }, 'Could not update phone access.', {refreshMode:'none'}));
  ipcMain.handle('agent:get-access', () => withPlainEnglishErrors(() => agentAccess.getAgentAccess(), 'Could not read agent access settings.', { refreshMode: 'none' }));
  ipcMain.handle('agent:set-access', (_event, enabled) => withPlainEnglishErrors(() => agentAccess.setAgentAccess(enabled), 'Could not change agent access settings.'));
  ipcMain.handle('agent:show-extension', () => withPlainEnglishErrors(async () => {
    const access = await agentAccess.getAgentAccess();
    if (!fs.existsSync(access.extensionPath)) throw new Error('Build the agent extension before opening it.');
    shell.showItemInFolder(access.extensionPath);
    return { message: 'Select LocalAIHub.mcpb in Claude Desktop extension settings.' };
  }, 'Could not locate the Claude Desktop extension.'));
  ipcMain.handle('app:bootstrap', () =>
    withPlainEnglishErrors(() => buildAppState({ forceDiscovery: true }), 'Local AI Hub could not load the app state.'),
  );

  ipcMain.handle('app:refresh', () =>
    withPlainEnglishErrors(buildAppState, 'Local AI Hub could not refresh the dashboard.'),
  );


  ipcMain.on('app:confirm-sync', (event, payload) => {
    try {
      event.returnValue = { ok: true, data: showConfirmDialogFromRenderer(payload) };
    } catch (error) {
      event.returnValue = {
        ok: false,
        message: humanizeError(error, 'Local AI Hub could not show that confirmation dialog.'),
      };
    }
  });
  ipcMain.handle('app:log-renderer-event', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const level = String(payload?.level || 'error').trim().toLowerCase();
      const message = String(payload?.message || 'Renderer event').trim() || 'Renderer event';
      const normalizedLevel = ['info', 'warn', 'error'].includes(level) ? level : 'error';
      const logPath = await appendLog('renderer', normalizedLevel, message, {
        context: payload?.context || {},
        source: String(payload?.source || 'renderer').trim() || 'renderer',
      });
      return { ok: true, logPath };
    }, 'Local AI Hub could not record the renderer diagnostic.'),
  );

  ipcMain.handle('app:get-live-resources', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const { managedRoot } = getAppPaths();
      return getLiveResourceUsage(managedRoot, {
        includeDisk: Boolean(payload?.includeDisk),
      });
    }, 'Local AI Hub could not refresh live system usage right now.'),
  );

  ipcMain.handle('diagnostics:copy-system-info', () =>
    withPlainEnglishErrors(async () => {
      const data = await collectSupportData({
        activePipelineRun: getActiveRunSnapshot(),
        appVersion: app.getVersion(),
        versions: process.versions,
      });
      const text = buildSystemInfoText(data);
      clipboard.writeText(text);
      return {
        message: 'System information copied. Review it before sharing.',
      };
    }, 'Local AI Hub could not copy the system information.', { refreshMode: 'none' }),
  );

  ipcMain.handle('diagnostics:create-bundle', () =>
    withPlainEnglishErrors(() => createDiagnosticsBundle({
      activePipelineRun: getActiveRunSnapshot(),
      appVersion: app.getVersion(),
      versions: process.versions,
    }), 'Local AI Hub could not create the diagnostics bundle.', { refreshMode: 'none' }),
  );

  ipcMain.handle('diagnostics:open-folder', () =>
    withPlainEnglishErrors(async () => {
      const diagnosticsRoot = getDiagnosticsRoot(await ensureStorage());
      await fs.promises.mkdir(diagnosticsRoot, { recursive: true });
      const result = await shell.openPath(diagnosticsRoot);
      if (result) throw new Error(result);
      return {
        diagnosticsRoot,
        message: 'Diagnostics folder opened.',
      };
    }, 'Local AI Hub could not open the diagnostics folder.', { refreshMode: 'none' }),
  );

  ipcMain.handle('app:get-window-activity', () =>
    withPlainEnglishErrors(async () => getWindowActivityPayload(), 'Local AI Hub could not read the current window activity.'),
  );
  ipcMain.handle('app:focus-window', (_event, payload) =>
    withPlainEnglishErrors(async () => focusMainWindowFromRenderer(payload?.reason), 'Local AI Hub could not restore app focus.'),
  );
  ipcMain.handle('window:get-screen-mode', () =>
    withPlainEnglishErrors(async () => getScreenModePayload(), 'Local AI Hub could not read the current screen mode.', { refreshMode: 'none' }),
  );
  ipcMain.handle('window:set-screen-mode', (_event, screenMode) =>
    withPlainEnglishErrors(async () => {
      const nextMode = setScreenMode(mainWindow, screenMode);
      return {
        ...broadcastScreenMode(nextMode),
        message: nextMode === 'fullscreen' ? 'Fullscreen mode is on.' : 'Windowed mode is on.',
      };
    }, 'Local AI Hub could not change the screen mode.', { refreshMode: 'none' }),
  );
  ipcMain.handle('window:toggle-fullscreen', () =>
    withPlainEnglishErrors(async () => {
      const nextMode = toggleFullscreen(mainWindow);
      return broadcastScreenMode(nextMode);
    }, 'Local AI Hub could not toggle fullscreen mode.', { refreshMode: 'none' }),
  );
  ipcMain.on('window:request-close', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    }
  });

  ipcMain.handle('app:complete-first-launch', () =>
    withPlainEnglishErrors(async () => {
      await markFirstLaunchComplete();
      return buildAppState();
    }, 'Local AI Hub could not save the first-launch state.'),
  );

  ipcMain.handle('app:open-logs-folder', () =>
    withPlainEnglishErrors(async () => {
      const { logsRoot } = await ensureStorage();
      await shell.openPath(logsRoot);
      return {
        message: 'Local AI Hub logs folder is open.',
      };
    }, 'Local AI Hub could not open the logs folder.'),
  );

  ipcMain.handle('app:open-path', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const targetPath = path.resolve(String(payload?.path || '').trim());
      if (!String(payload?.path || '').trim()) {
        throw new Error('Choose a file or folder first.');
      }

      if (!fs.existsSync(targetPath)) {
        throw new Error('Local AI Hub could not find that file or folder anymore.');
      }

      if (payload?.reveal) {
        shell.showItemInFolder(targetPath);
        return {
          message: 'Local AI Hub opened that location in File Explorer.',
        };
      }

      const result = await shell.openPath(targetPath);
      if (result) {
        throw new Error(result);
      }

      return {
        message: 'Local AI Hub opened that file or folder.',
      };
    }, 'Local AI Hub could not open that file or folder.'),
  );

  ipcMain.handle('recordings:select-region', (_event, payload) =>
    withPlainEnglishErrors(() => selectRecordingRegion(payload?.displayId), 'Local AI Hub could not open the region selector.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:region-selection-submit', (event, payload) =>
    withPlainEnglishErrors(async () => submitRecordingRegionSelection(event, payload), 'Local AI Hub could not use that selected region.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:region-selection-cancel', (event) =>
    withPlainEnglishErrors(async () => {
      if (!regionSelectionWindow || event.sender !== regionSelectionWindow.webContents) {
        throw new Error('Local AI Hub refused a region cancellation from an unexpected window.');
      }
      cancelRecordingRegionSelection();
      return { canceled: true };
    }, 'Local AI Hub could not close the region selector.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:list-displays', () =>
    withPlainEnglishErrors(async () => ({ displays: listRecordingDisplays() }), 'Local AI Hub could not read the available displays.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:list-devices', (_event, payload) =>
    withPlainEnglishErrors(() => listRecordingDevices({ forceRefresh: Boolean(payload?.forceRefresh) }), 'Local AI Hub could not refresh recording devices.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:get-active', () =>
    withPlainEnglishErrors(async () => ({ recording: getActiveRecording() }), 'Local AI Hub could not read the active recording.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:list', (_event, options) =>
    withPlainEnglishErrors(async () => ({ recordings: await listRecentRecordings(options || {}) }), 'Local AI Hub could not load recent recordings.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:folders', () =>
    withPlainEnglishErrors(listRecordingFolders, 'Could not list recording folders.', { refreshMode: 'none' }));
  ipcMain.handle('recordings:create-folder', (_event, name) =>
    withPlainEnglishErrors(() => createRecordingFolder(name), 'Could not create recording folder.', { refreshMode: 'none' }));
  ipcMain.handle('recordings:move', (_event, payload) =>
    withPlainEnglishErrors(() => moveRecording(payload.id, payload.folder), 'Could not move the recording.', { refreshMode: 'none' }));
  ipcMain.handle('recordings:delete-folder', (_event, name) =>
    withPlainEnglishErrors(async () => {
      const config = await readConfig();
      try {
        return await deleteRecordingFolder(name, {
          deleteMode: config.moveDeletedPipelineOutputsToRecycleBin === false ? 'permanent' : 'trash',
          trashItem: file => shell.trashItem(file),
        });
      } finally { await invalidateStatisticsIndexSections(['storage'], 'recording-deleted').catch(() => null); }
    }, 'Could not delete the recording folder.'));
  ipcMain.handle('recordings:start', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const recording = await startRecording(payload || {}, { displays: listRecordingDisplays() });
      return { recording, message: 'Recording started.' };
    }, 'Local AI Hub could not start that recording.', { refreshMode: 'deferred' }),
  );
  ipcMain.handle('recordings:stop', () =>
    withPlainEnglishErrors(async () => {
      const recording = await stopRecording();
      invalidateStatisticsIndexSections(['storage'], 'recording-stopped').catch(() => null);
      return { recording, message: recording?.status === 'completed' ? 'Recording saved.' : 'Recording stopped before clean finalization.' };
    }, 'Local AI Hub could not stop that recording cleanly.', { refreshMode: 'deferred' }),
  );
  ipcMain.handle('recordings:cancel', () =>
    withPlainEnglishErrors(async () => {
      const recording = await cancelRecording();
      invalidateStatisticsIndexSections(['storage'], 'recording-canceled').catch(() => null);
      return { recording, message: recording?.status === 'canceled' ? 'Recording canceled.' : 'Recording was interrupted while canceling.' };
    }, 'Local AI Hub could not cancel that recording.', { refreshMode: 'deferred' }),
  );
  ipcMain.handle('recordings:open', (_event, payload) =>
    withPlainEnglishErrors(() => openRecording(payload?.id, (targetPath) => shell.openPath(targetPath)), 'Local AI Hub could not open that recording.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:reveal', (_event, payload) =>
    withPlainEnglishErrors(() => revealRecording(payload?.id, (targetPath) => shell.showItemInFolder(targetPath)), 'Local AI Hub could not reveal that recording.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:open-folder', () =>
    withPlainEnglishErrors(() => openRecordingsFolder((targetPath) => shell.openPath(targetPath)), 'Local AI Hub could not open the recordings folder.', { refreshMode: 'none' }),
  );
  ipcMain.handle('recordings:delete', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const config = await readConfig();
      const result = await deleteRecording(payload?.id, {
        deleteMode: config.moveDeletedPipelineOutputsToRecycleBin !== false ? 'trash' : 'permanent',
        trashItem: (targetPath) => shell.trashItem(targetPath),
      });
      await invalidateStatisticsIndexSections(['storage'], 'recording-deleted').catch(() => null);
      return result;
    }, 'Local AI Hub could not delete that recording.'),
  );

  ipcMain.handle('asset-libraries:list', (_event, payload) =>
    withPlainEnglishErrors(async () => ({
      libraries: await listAssetLibraries(typeof payload === 'string' ? payload : payload?.type),
    }), 'Local AI Hub could not load asset libraries.'),
  );

  ipcMain.handle('asset-libraries:create', (_event, payload) =>
    withPlainEnglishErrors(async () => createAssetLibrary(payload?.type, payload?.name), 'Local AI Hub could not create that asset library.'),
  );

  ipcMain.handle('asset-libraries:rename', (_event, payload) =>
    withPlainEnglishErrors(async () => renameAssetLibrary(payload?.type, payload?.libraryId, payload?.name), 'Local AI Hub could not rename that asset library.'),
  );

  ipcMain.handle('asset-libraries:delete', (_event, payload) =>
    withPlainEnglishErrors(async () => deleteAssetLibrary(payload?.type, payload?.libraryId), 'Local AI Hub could not delete that asset library.'),
  );

  ipcMain.handle('asset-libraries:pick-files', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const type = String(payload?.type || '').trim();
      const pickerConfig = {
        soundEffects: {
          title: 'Import sound effect files',
          filters: [
            { name: 'Audio files', extensions: ['wav', 'mp3', 'flac', 'ogg', 'm4a'] },
            { name: 'All files', extensions: ['*'] },
          ],
        },
        fonts: {
          title: 'Import font files',
          filters: [
            { name: 'Font files', extensions: ['ttf', 'otf'] },
            { name: 'All files', extensions: ['*'] },
          ],
        },
      };
      if (!pickerConfig[type] || !LIBRARY_TYPES[type]) {
        throw new Error('Choose Sound Effects or Fonts before importing files.');
      }
      const result = await dialog.showOpenDialog(mainWindow, {
        title: pickerConfig[type].title,
        properties: ['openFile', 'multiSelections'],
        filters: pickerConfig[type].filters,
      });
      return {
        canceled: Boolean(result.canceled),
        filePaths: result.filePaths || [],
      };
    }, 'Local AI Hub could not open the asset import picker.'),
  );

  ipcMain.handle('asset-libraries:get-preview', (_event, payload) =>
    withPlainEnglishErrors(async () => getAssetLibraryItemPreview(payload?.type, payload?.libraryId, payload?.itemId), 'Local AI Hub could not prepare that asset preview.'),
  );
  ipcMain.handle('asset-libraries:import-items', (_event, payload) =>
    withPlainEnglishErrors(async () => importAssetLibraryItems(payload?.type, payload?.libraryId, payload?.files), 'Local AI Hub could not import those asset files.'),
  );

  ipcMain.handle('asset-libraries:remove-item', (_event, payload) =>
    withPlainEnglishErrors(async () => removeAssetLibraryItem(payload?.type, payload?.libraryId, payload?.itemId), 'Local AI Hub could not remove that asset library item.'),
  );

  ipcMain.handle('asset-libraries:update-color', (_event, payload) =>
    withPlainEnglishErrors(async () => updateColorPaletteItem(payload?.libraryId, payload?.item), 'Local AI Hub could not save that color.'),
  );
  ipcMain.handle('hyperframes-projects:list', () =>
    withPlainEnglishErrors(async () => listHyperFramesProjects(), 'Local AI Hub could not load HyperFrames projects.'),
  );

  ipcMain.handle('hyperframes-projects:templates', () =>
    withPlainEnglishErrors(async () => listHyperFramesProjectTemplates(), 'Local AI Hub could not load HyperFrames project templates.'),
  );

  ipcMain.handle('hyperframes-projects:get', (_event, payload) =>
    withPlainEnglishErrors(async () => ({ project: await inspectHyperFramesProject(typeof payload === 'string' ? payload : payload?.projectId) }), 'Local AI Hub could not inspect that HyperFrames project.'),
  );

  ipcMain.handle('hyperframes-projects:editor-state', (_event, payload) =>
    withPlainEnglishErrors(async () => getHyperFramesProjectEditorState(payload?.projectId || payload), 'Local AI Hub could not load that HyperFrames project editor.'),
  );

  ipcMain.handle('hyperframes-projects:list-files', (_event, payload) =>
    withPlainEnglishErrors(async () => listHyperFramesProjectFiles(payload?.projectId || payload), 'Local AI Hub could not list that HyperFrames project.'),
  );

  ipcMain.handle('hyperframes-projects:read-file', (_event, payload) =>
    withPlainEnglishErrors(async () => readHyperFramesProjectTextFile(payload?.projectId, payload?.relativePath), 'Local AI Hub could not open that HyperFrames project file.'),
  );

  ipcMain.handle('hyperframes-projects:save-file', (_event, payload) =>
    withPlainEnglishErrors(async () => saveHyperFramesProjectTextFile(payload?.projectId, payload?.relativePath, payload?.content), 'Local AI Hub could not save that HyperFrames project file.'),
  );

  ipcMain.handle('hyperframes-projects:create-file', (_event, payload) =>
    withPlainEnglishErrors(async () => createHyperFramesProjectTextFile(payload?.projectId, payload?.relativePath, payload?.content || ''), 'Local AI Hub could not create that HyperFrames project file.'),
  );

  ipcMain.handle('hyperframes-projects:ensure-authoring-runtime', (_event, payload) =>
    withPlainEnglishErrors(async () => ensureHyperFramesProjectAuthoringRuntime(payload?.projectId || payload), 'Local AI Hub could not add the HyperFrames authoring runtime to that project.'),
  );

  ipcMain.handle('hyperframes-projects:rename-file', (_event, payload) =>
    withPlainEnglishErrors(async () => renameHyperFramesProjectFile(payload?.projectId, payload?.relativePath, payload?.newName), 'Local AI Hub could not rename that HyperFrames project file.'),
  );

  ipcMain.handle('hyperframes-projects:duplicate-file', (_event, payload) =>
    withPlainEnglishErrors(async () => duplicateHyperFramesProjectFile(payload?.projectId, payload?.relativePath, payload?.newName || ''), 'Local AI Hub could not duplicate that HyperFrames project file.'),
  );

  ipcMain.handle('hyperframes-projects:delete-file', (_event, payload) =>
    withPlainEnglishErrors(async () => deleteHyperFramesProjectFile(payload?.projectId, payload?.relativePath), 'Local AI Hub could not delete that HyperFrames project file.'),
  );

  ipcMain.handle('hyperframes-projects:list-assets', (_event, payload) =>
    withPlainEnglishErrors(async () => listHyperFramesProjectAssets(payload?.projectId || payload), 'Local AI Hub could not list that HyperFrames project assets folder.'),
  );

  ipcMain.handle('hyperframes-projects:pick-assets', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const projectId = payload?.projectId;
      if (!projectId) throw new Error('Choose a managed HyperFrames project before importing assets.');
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Copy local assets into this HyperFrames project',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'Supported HyperFrames assets', extensions: ASSET_FILE_EXTENSIONS.map((extension) => extension.replace(/^\./, '')) },
          { name: 'All files', extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePaths?.length) {
        return { canceled: true, assets: [] };
      }
      return importHyperFramesProjectAssets(projectId, { sourceFiles: result.filePaths, targetSubfolder: payload?.targetSubfolder || 'assets' });
    }, 'Local AI Hub could not copy those local assets into the HyperFrames project.'),
  );

  ipcMain.handle('hyperframes-projects:rename-asset', (_event, payload) =>
    withPlainEnglishErrors(async () => renameHyperFramesProjectAsset(payload?.projectId, payload?.relativePath, payload?.newName), 'Local AI Hub could not rename that HyperFrames project asset.'),
  );

  ipcMain.handle('hyperframes-projects:duplicate-asset', (_event, payload) =>
    withPlainEnglishErrors(async () => duplicateHyperFramesProjectAsset(payload?.projectId, payload?.relativePath, payload?.newName || ''), 'Local AI Hub could not duplicate that HyperFrames project asset.'),
  );

  ipcMain.handle('hyperframes-projects:delete-asset', (_event, payload) =>
    withPlainEnglishErrors(async () => deleteHyperFramesProjectAsset(payload?.projectId, payload?.relativePath), 'Local AI Hub could not delete that HyperFrames project asset.'),
  );

  ipcMain.handle('hyperframes-projects:asset-reference', (_event, payload) =>
    withPlainEnglishErrors(async () => getHyperFramesProjectAssetReference(payload?.relativePath), 'Local AI Hub could not copy that HyperFrames asset reference.'),
  );

  ipcMain.handle('hyperframes-projects:health', (_event, payload) =>
    withPlainEnglishErrors(async () => getHyperFramesProjectHealth(payload?.projectId || payload), 'Local AI Hub could not check that HyperFrames project health.'),
  );
  ipcMain.handle('hyperframes-projects:import', (_event,outputId) =>
    withPlainEnglishErrors(async () => {
      if (outputId) {
        const [output] = await listPipelineOutputs({outputId});
        if (!output?.artifact?.hyperFramesProject) throw new Error('Choose a saved HyperFrames project.');
        return importHyperFramesProject({folderPath:output.outputPath});
      }
      const selection = await dialog.showOpenDialog({ title: 'Import HyperFrames project folder', properties: ['openDirectory'] });
      if (selection.canceled || !selection.filePaths.length) return { canceled: true };
      return importHyperFramesProject({ folderPath: selection.filePaths[0] });
    }, 'Local AI Hub could not import that HyperFrames project folder.'),
  );

  ipcMain.handle('hyperframes-projects:create', (_event, payload) =>
    withPlainEnglishErrors(async () => createHyperFramesProject(payload || {}), 'Local AI Hub could not create that HyperFrames project.'),
  );

  ipcMain.handle('hyperframes-projects:rename', (_event, payload) =>
    withPlainEnglishErrors(async () => renameHyperFramesProject(payload?.projectId, payload?.displayName), 'Local AI Hub could not rename that HyperFrames project.'),
  );

  ipcMain.handle('hyperframes-projects:duplicate', (_event, payload) =>
    withPlainEnglishErrors(async () => duplicateHyperFramesProject(payload?.projectId, payload?.displayName), 'Local AI Hub could not duplicate that HyperFrames project.'),
  );

  ipcMain.handle('hyperframes-projects:delete', (_event, payload) =>
    withPlainEnglishErrors(async () => deleteHyperFramesProject(typeof payload === 'string' ? payload : payload?.projectId), 'Local AI Hub could not delete that HyperFrames project.'),
  );

  ipcMain.handle('hyperframes-projects:open-folder', (_event, payload) =>
    withPlainEnglishErrors(async () => openHyperFramesProjectFolder(typeof payload === 'string' ? payload : payload?.projectId, (targetPath) => shell.openPath(targetPath)), 'Local AI Hub could not open that HyperFrames project folder.'),
  );

  ipcMain.handle('hyperframes-projects:prepare-pipeline', (_event, payload) =>
    withPlainEnglishErrors(async () => buildHyperFramesProjectPipelineDraft(typeof payload === 'string' ? payload : payload?.projectId), 'Local AI Hub could not prepare a HyperFrames project pipeline.'),
  );
  ipcMain.handle('hyperframes-studio:status', () =>
    withPlainEnglishErrors(async () => hyperFramesStudioService.getStatus(), 'Local AI Hub could not read HyperFrames Studio status.'),
  );
  ipcMain.handle('hyperframes-studio:open', (_event, payload) =>
    withPlainEnglishErrors(async () => hyperFramesStudioService.start(payload), 'Local AI Hub could not start the restricted HyperFrames Studio session.'),
  );
  ipcMain.handle('hyperframes-studio:stop', (_event, payload) =>
    withPlainEnglishErrors(async () => hyperFramesStudioService.stop(payload), 'Local AI Hub could not stop HyperFrames Studio.'),
  );
  ipcMain.handle('tools:install', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const toolId = typeof payload === 'string' ? payload : payload?.toolId;
      const tool = await installTool(toolId, {
        capability: payload?.capability || payload?.installCapability || null,
        installRoot: payload?.installRoot || null,
        lowDiskConfirmed: Boolean(payload?.lowDiskConfirmed),
        onGuidedInstallerComplete: async () => {
          invalidateDiscoveryCache();
          await refreshOpenAppState({ forceDiscovery: true });
        },
        onProgress: (progressPayload) => sendInstallProgress(progressPayload),
      });
      invalidateDiscoveryCache();
      invalidateModelInventoryCache();
      await invalidateStatisticsIndexSections(['storage'], 'tool-installed', { toolId }).catch(() => null);
      return {
        message:
          tool.installActionMessage ||
          (tool.reusedExistingInstall ? `${tool.name} is already ready to use.` : `${tool.name} was installed successfully.`),
        state: await buildAppState({ forceDiscovery: true }),
      };
    }, 'Local AI Hub could not install that tool.'),
  );

  ipcMain.handle('tools:get-install-preflight', (_event, payload) =>
    withPlainEnglishErrors(async () => getToolInstallPreflight(payload), 'Local AI Hub could not check disk space for that install.'),
  );

  ipcMain.handle('tools:launch', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      let releaseLaunchSupportRuntime = null;
      try {
        const toolId = typeof payload === 'string' ? payload : payload?.toolId;
        const state = await buildAppState();
        const tool = toolLookup(toolId, state.tools);
        if (tool.launchSupported === false) {
          await shell.openPath(tool.installDir);
          return {
            message: `${tool.name}'s folder is open.`,
            state,
          };
        }

        const requestedLaunchMode = typeof payload === 'object' && payload
          ? String(payload.launchMode || payload.launchModeId || '').trim().toLowerCase()
          : '';
        const launchOptions = requestedLaunchMode
          ? { launchMode: requestedLaunchMode }
          : {};
        if (tool.id === 'aider') {
          const projectDir = String(payload?.projectDir || tool.lastProjectDir || '').trim();
          const aiderSession = payload?.aiderSession || {};
          const aiderLaunch = await buildAiderLaunchConfiguration({
            tool,
            ollamaTool: toolLookup('ollama', state.tools),
            providers: state.providers || [],
            projectDir,
            providerId: aiderSession.providerId || tool.aiderProviderId || '',
            modelId: aiderSession.modelId || tool.aiderModelId || '',
            initializeGit: aiderSession.initializeGit !== undefined ? aiderSession.initializeGit : tool.aiderInitializeGit !== false,
          });
          if (aiderLaunch.selection.modelEntry.aiderModel.startsWith('ollama_chat/')) {
            const ollamaTool = toolLookup('ollama', state.tools);
            if (!ollamaTool) {
              throw new Error('Install or detect Ollama before launching an Ollama-backed Aider session.');
            }
            const ollamaSession = await prepareOllamaSession(ollamaTool, {
              autoStart: true,
              launchContext: 'aider-session',
            });
            let ollamaSessionReleased = false;
            releaseLaunchSupportRuntime = async () => {
              if (ollamaSessionReleased) {
                return;
              }
              ollamaSessionReleased = true;
              await finishOllamaSession(ollamaSession);
            };
            await waitForOllamaReady(ollamaSession.tool || ollamaTool, {
              actionLabel: 'start Aider with the selected Ollama model',
              alreadyActive: Boolean(ollamaSession.alreadyActive),
              autoStartAttempted: Boolean(ollamaSession.autoStarted || ollamaSession.launchAttempted),
            });
            if (ollamaSession.startedByLocalAIHub) {
              await refreshOwnedOllamaSessionProcesses(ollamaSession).catch(() => []);
              launchOptions.onStopCleanup = releaseLaunchSupportRuntime;
            } else {
              releaseLaunchSupportRuntime = null;
            }
          }
          launchOptions.launchProfileOverride = aiderLaunch.launchProfileOverride;
          launchOptions.successMessage = aiderLaunch.launchMessage;
          await upsertTool({
            id: tool.id,
            ...aiderLaunch.persistedFields,
          });
        }
        if (tool.id === 'koboldcpp' && requestedLaunchMode !== 'desktop') {
          const koboldLaunch = await buildKoboldCppLaunchConfiguration(tool);
          launchOptions.launchProfileOverride = koboldLaunch.launchProfileOverride;
          launchOptions.successMessage = koboldLaunch.launchMessage;
        }

        const { nextState, nextTool } = await launchToolFromExplicitUserAction(tool, {
          ...launchOptions,
          launchContext: 'ipc-launch',
        });
        releaseLaunchSupportRuntime = null;
        let message = launchOptions.successMessage || `${nextTool.name} is starting.`;
        if (!launchOptions.successMessage && String(nextTool.interfaceMode || '').startsWith('embedded-')) {
          if (nextTool.interfaceMode === 'embedded-whisper') {
            message = `${nextTool.name} is ready. Local AI Hub opened its transcription view.`;
          } else if (nextTool.interfaceMode === 'embedded-chat') {
            message = `${nextTool.name} is starting. Local AI Hub opened its chat view.`;
          } else if (nextTool.interfaceMode === 'embedded-terminal') {
            message = `${nextTool.name} is ready. Local AI Hub opened its built-in console.`;
          }
        }
        if (nextTool?.lastLaunchWarning && !message.includes(nextTool.lastLaunchWarning)) {
          message += '\n\n' + nextTool.lastLaunchWarning;
        }
        return {
          message,
          state: nextState,
        };
      } catch (error) {
        if (typeof releaseLaunchSupportRuntime === 'function') {
          await releaseLaunchSupportRuntime().catch(() => null);
        }
        invalidateDiscoveryCache();
        await refreshOpenAppState({ forceDiscovery: true }).catch(() => null);
        throw error;
      }
    }, 'Local AI Hub could not start that tool.'),
  );

  ipcMain.handle('tools:stop', (_event, toolId) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = toolLookup(toolId, state.tools);
      await stopTool(tool);
      await maybeNotifyStoppedTool(tool);
      return {
        message: getStopMessage(tool),
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not stop that tool.'),
  );

  const activeUpdates = new Map();
  ipcMain.handle('tools:cancel-update', (_event, { toolId }) =>
    withPlainEnglishErrors(async () => {
      const update = activeUpdates.get(toolId);
      if (!update?.cancelable) return false;
      update.controller.abort();
      return true;
    }, 'Could not stop waiting for setup.', { refreshMode: 'none' }),
  );

  ipcMain.handle('tools:update', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const toolId = typeof payload === 'string' ? payload : payload?.toolId;
      const state = await buildAppState();
      const tool = toolLookup(toolId, state.tools);
      if (activeUpdates.has(tool.id)) throw new Error('An update is already in progress for this tool.');
      const update = { controller: new AbortController(), cancelable: false };
      activeUpdates.set(tool.id, update);
      let updatedTool;
      try {
        await prepareToolForMaintenance(tool);
        updatedTool = await updateToolInstallation(tool, {
          signal: update.controller.signal,
          onProgress: (progress) => {
            update.cancelable = Boolean(progress.cancelable);
            sendUpdateProgress(progress);
          },
        });
      } finally {
        activeUpdates.delete(tool.id);
      }
      invalidateDiscoveryCache();
      invalidateModelInventoryCache(tool.id);
      await invalidateStatisticsIndexSections(['storage'], 'tool-updated', { toolId }).catch(() => null);
      const nextState = await buildAppState({ forceDiscovery: true });
      await refreshInstalledToolUpdates(nextState.tools).catch(() => null);
      nextState.toolUpdates = await getToolUpdateSnapshot(nextState.tools);
      sendToolUpdateSummary(nextState.toolUpdates);
      return {
        message: updatedTool.lastUpdateMessage || 'Local AI Hub updated ' + tool.name + '.',
        state: nextState,
      };
    }, 'Local AI Hub could not update that tool.'),
  );

  ipcMain.handle('tools:repair', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const toolId = typeof payload === 'string' ? payload : payload?.toolId;
      const capability = typeof payload === 'string' ? null : payload?.capability || payload?.installCapability || null;
      const state = await buildAppState();
      const tool = toolLookup(toolId, state.tools);
      await prepareToolForMaintenance(tool);
      const repairedTool = await repairToolInstallation(tool, {
        capability,
        onProgress: (progressPayload) => sendInstallProgress(progressPayload),
        removeOrphanedToolFolders: Boolean(payload?.removeOrphanedToolFolders),
      });
      invalidateDiscoveryCache();
      invalidateModelInventoryCache(tool.id);
      await invalidateStatisticsIndexSections(['storage'], 'tool-repaired', { toolId }).catch(() => null);
      return {
        message: repairedTool.lastRepairMessage,
        state: await buildAppState({ forceDiscovery: true }),
      };
    }, 'Local AI Hub could not repair that tool.'),
  );

  ipcMain.handle('tools:get-repair-preview', (_event, toolId) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = toolLookup(toolId, state.tools);
      return inspectToolRepair(tool);
    }, 'Local AI Hub could not inspect that repair right now.'),
  );

  ipcMain.handle('tools:uninstall', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const toolId = typeof payload === 'string' ? payload : payload?.toolId;
      const capability = typeof payload === 'string' ? null : payload?.capability || payload?.installCapability || null;
      const state = await buildAppState();
      const tool = toolLookup(toolId, state.tools);
      if (tool.source === 'managed') {
        await prepareToolForMaintenance(tool);
      }
      const removedTool = await uninstallTool(tool, { capability });
      invalidateDiscoveryCache();
      invalidateModelInventoryCache(tool.id);
      await invalidateStatisticsIndexSections(['storage'], 'tool-uninstalled', { toolId: tool.id }).catch(() => null);
      return {
        message: removedTool.uninstallMessage || `${tool.name} was removed from Local AI Hub.`,
        state: await buildAppState({ forceDiscovery: true }),
      };
    }, 'Local AI Hub could not uninstall that tool.'),
  );

  ipcMain.handle('settings:pick-storage-folder', () =>
    withPlainEnglishErrors(async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose a storage folder for Local AI Hub',
        properties: ['openDirectory', 'createDirectory'],
      });

      return {
        canceled: Boolean(result.canceled),
        folderPath: result.filePaths?.[0] || '',
      };
    }, 'Local AI Hub could not open the storage folder picker.'),
  );

  ipcMain.handle('settings:set-storage-location', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const requestedPath = String(payload?.targetPath || '').trim();
      if (!requestedPath) {
        throw new Error('Choose a storage folder before saving the new location.');
      }

      const normalizedTargetPath = normalizeSettingsFolder(requestedPath);
      await setManagedDataRoot(normalizedTargetPath, {
        migrateExistingData: Boolean(payload?.migrateExistingData),
        migrationSourceRoot: payload?.migrationSourceRoot || null,
      });
      invalidateDiscoveryCache();
      invalidateModelInventoryCache();
      await invalidateStatisticsIndexSections(['storage'], 'storage-location-changed', { targetPath: normalizedTargetPath }).catch(() => null);
      return {
        message: `Large Local AI Hub data will now use ${normalizedTargetPath}. Direct Local AI Hub-managed tool folders can move there when you choose migration, but official-installer apps stay in their current Windows install location until you reinstall them.`,
        state: await buildAppState({ forceDiscovery: true }),
      };
    }, 'Local AI Hub could not save the new storage folder.'),
  );

  ipcMain.handle('settings:save-preferred-install-root', (_event, targetPath) =>
    withPlainEnglishErrors(async () => {
      const requestedPath = String(targetPath || '').trim();
      if (!requestedPath) {
        throw new Error('Choose a default install folder before saving it.');
      }

      const normalizedTargetPath = normalizeSettingsFolder(requestedPath);
      await updateConfig((config) => ({
        ...config,
        preferredInstallRoot: path.relative(getAppPaths().managedRoot, normalizedTargetPath) ? normalizedTargetPath : null,
      }));
      invalidateDiscoveryCache();
      invalidateModelInventoryCache();
      await invalidateStatisticsIndexSections(['storage'], 'preferred-install-root-changed', { targetPath: normalizedTargetPath }).catch(() => null);
      return {
        message: `New store installs will default to ${normalizedTargetPath}. Tools that use an external official installer may still ask you to confirm or change the final destination.`,
        state: await buildAppState({ forceDiscovery: true }),
      };
    }, 'Local AI Hub could not save the default install folder.'),
  );
  ipcMain.handle('settings:dismiss-legacy-migration', (_event, sourceRoot) =>
    withPlainEnglishErrors(async () => {
      await dismissManagedDataMigration(sourceRoot);
      return {
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not update the migration reminder.'),
  );

  ipcMain.handle('settings:save-window-settings', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const screenMode = normalizeScreenMode(payload?.screenMode);
      const closeBehavior = normalizeCloseBehavior(payload?.closeBehavior);
      const liveResourcePolling = Boolean(payload?.liveResourcePolling);
      const moveDeletedPipelineOutputsToRecycleBin = payload?.moveDeletedPipelineOutputsToRecycleBin !== false;
      await updateConfig((config) => ({
        ...config,
        screenMode,
        closeBehavior,
        liveResourcePolling,
        moveDeletedPipelineOutputsToRecycleBin,
      }));
      setScreenModePreference(screenMode);
      setCloseBehaviorPreference(closeBehavior);
      if (mainWindow && !mainWindow.isDestroyed()) {
        broadcastScreenMode(setScreenMode(mainWindow, screenMode));
      }
      return {
        message: 'Window settings saved. Local AI Hub will use this screen mode the next time it starts.',
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not save the window settings.'),
  );
  ipcMain.handle('settings:save-home-checklist-dismissed', (_event, dismissed) =>
    withPlainEnglishErrors(async () => {
      const homeChecklistDismissed = Boolean(dismissed);
      await updateConfig((config) => ({
        ...config,
        homeChecklistDismissed,
      }));
      sendAppStateUpdate({ settings: { homeChecklistDismissed } });
      return { homeChecklistDismissed };
    }, 'Local AI Hub could not save that Home checklist preference.', { refreshMode: 'none' }),
  );

  ipcMain.handle('updates:check', () =>
    withPlainEnglishErrors(async () => {
      const update = await appUpdateService.checkForUpdates();
      sendAppStateUpdate({ appUpdate: update });
      return update;
    }, 'Local AI Hub could not check for updates right now.', { refreshMode: 'none' }),
  );

  ipcMain.handle('updates:cancel-check', () =>
    withPlainEnglishErrors(async () => {
      appUpdateService.cancelUpdateCheck();
      return { message: 'Update check stopped.' };
    }, 'Local AI Hub could not stop that update check.', { refreshMode: 'none' }),
  );

  ipcMain.handle('updates:save-check-on-launch', (_event, enabled) =>
    withPlainEnglishErrors(async () => {
      const result = await appUpdateService.saveCheckOnLaunch(enabled);
      sendAppStateUpdate({
        appUpdate: result.update,
        settings: { checkForUpdatesOnLaunch: result.checkForUpdatesOnLaunch },
      });
      return result;
    }, 'Local AI Hub could not save that update-check setting.', { refreshMode: 'none' }),
  );

  ipcMain.handle('updates:open-target', (_event, target) =>
    withPlainEnglishErrors(
      () => appUpdateService.openUpdateTarget(target),
      'Local AI Hub could not open that trusted GitHub release link.',
      { refreshMode: 'none' },
    ),
  );

  ipcMain.handle('settings:get-cleanup-preview', () =>
    withPlainEnglishErrors(() => inspectCleanupTargets(), 'Local AI Hub could not scan the approved cleanup folders right now.', { refreshMode: 'none' }),
  );

  ipcMain.handle('settings:run-cleanup', (_event, paths) =>
    withPlainEnglishErrors(async () => {
      if (!Array.isArray(paths) || !paths.length || paths.some(item => !item?.path)) {
        throw new Error('Preview the cleanup items before deleting them.');
      }
      const cleanupSummary = await runCleanup(paths);
      invalidateModelInventoryCache();
      await invalidateStatisticsIndexSections(['storage'], 'storage-cleanup').catch(() => null);
      const removedCount = cleanupSummary.removedEntries?.length || 0;
      const failedCount = cleanupSummary.failedEntries?.length || 0;
      const message = failedCount
        ? removedCount
          ? `Cleanup removed ${removedCount} leftover item${removedCount === 1 ? '' : 's'}, but ${failedCount} item${failedCount === 1 ? ' is' : 's are'} still being used by Windows. Close any app or File Explorer window using those folders, then run Cleanup again.`
          : cleanupSummary.failedEntries[0]?.message || 'Cleanup could not remove those leftover files because Windows is still using them.'
        : cleanupSummary.message || (cleanupSummary.skippedEntries.length
          ? 'Cleanup skipped ' + cleanupSummary.skippedEntries.length + ' changed items. Preview again.'
          : 'Cleanup finished.');
      return {
        cleanupSummary,
        message,
        state: await buildAppState({ forceDiscovery: true }),
      };
    }, 'Local AI Hub could not remove those leftover files.'),
  );

  ipcMain.handle('settings:get-statistics-core', (event, payload = {}) =>
    withPlainEnglishErrors(() => runTabOwnedRequest(event, payload, 'statistics', async (signal) => {
      const startedAt = Date.now();
      const configStartedAt = Date.now();
      const config = await readConfig();
      const tools = Object.values(config.tools || {});
      const configMs = Date.now() - configStartedAt;
      const runningTools = tools.filter((tool) => tool.status === 'running');
      const vramStartedAt = Date.now();
      if (runningTools.length > 0) {
        await recordVramSample(runningTools).catch(() => null);
      }
      const vramSampleMs = Date.now() - vramStartedAt;
      const snapshotStartedAt = Date.now();
      const snapshot = await getStatisticsCoreSnapshot(tools, { signal });
      appendLog('statistics', 'info', 'Statistics core IPC request completed.', {
        totalMs: Date.now() - startedAt,
        configMs,
        vramSampleMs,
        snapshotMs: Date.now() - snapshotStartedAt,
        toolCount: tools.length,
        runningToolCount: runningTools.length,
      }).catch(() => null);
      return snapshot;
    }), 'Local AI Hub could not load the main statistics right now.', { allowCancellation: true, refreshMode: 'none' }),
  );

  ipcMain.handle('settings:get-statistics-storage', (event, payload = {}) =>
    withPlainEnglishErrors(() => runTabOwnedRequest(event, payload, 'statistics', async (signal) => {
      const startedAt = Date.now();
      const toolsStartedAt = Date.now();
      const tools = await buildMergedToolStateList({
        includeSnapshots: false,
        resolveStatuses: false,
      });
      const toolStateMs = Date.now() - toolsStartedAt;
      const snapshotStartedAt = Date.now();
      const snapshot = await getStatisticsStorageSnapshot(tools, {
        forceRefresh: Boolean(payload?.forceRefresh || payload?.refresh || payload?.rebuildIndex),
        signal,
      });
      appendLog('statistics', 'info', 'Statistics storage IPC request completed.', {
        totalMs: Date.now() - startedAt,
        toolStateMs,
        snapshotMs: Date.now() - snapshotStartedAt,
        toolCount: tools.length,
      }).catch(() => null);
      return snapshot;
    }), 'Local AI Hub could not load storage statistics right now.', { allowCancellation: true, refreshMode: 'none' }),
  );

  ipcMain.handle('settings:get-statistics', (event, payload = {}) =>
    withPlainEnglishErrors(() => runTabOwnedRequest(event, payload, 'statistics', async (signal) => {
      const startedAt = Date.now();
      const toolsStartedAt = Date.now();
      const tools = await buildMergedToolStateList({
        includeSnapshots: false,
        resolveStatuses: false,
      });
      const toolStateMs = Date.now() - toolsStartedAt;
      const runningTools = tools.filter((tool) => tool.status === 'running');
      const vramStartedAt = Date.now();
      if (runningTools.length > 0) {
        await recordVramSample(runningTools).catch(() => null);
      }
      const vramSampleMs = Date.now() - vramStartedAt;
      const snapshotStartedAt = Date.now();
      const snapshot = await getStatisticsSnapshot(tools, {
        forceRefresh: Boolean(payload?.forceRefresh || payload?.refresh || payload?.rebuildIndex),
        signal,
      });
      appendLog('statistics', 'info', 'Statistics full IPC request completed.', {
        totalMs: Date.now() - startedAt,
        toolStateMs,
        vramSampleMs,
        snapshotMs: Date.now() - snapshotStartedAt,
        toolCount: tools.length,
        runningToolCount: runningTools.length,
      }).catch(() => null);
      return snapshot;
    }), 'Local AI Hub could not load the statistics screen right now.', { allowCancellation: true, refreshMode: 'none' }),
  );

  ipcMain.handle('settings:cancel-statistics-request', (event, payload = {}) =>
    withPlainEnglishErrors(() => cancelTabOwnedRequest(event, payload, 'statistics'), 'Local AI Hub could not cancel that statistics request.', { refreshMode: 'none' }),
  );
  ipcMain.handle('providers:list', () =>
    withPlainEnglishErrors(async () => listProviderConnections(), 'Local AI Hub could not load the cloud provider list.'),
  );

  ipcMain.handle('providers:save-key', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const provider = await saveProviderConnection(payload?.providerId, payload?.apiKey);
      return {
        message: `${provider.name} credentials were saved in Windows Credential Manager.`,
        provider,
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not save that cloud provider key.'),
  );

  ipcMain.handle('providers:test', (_event, providerId) =>
    withPlainEnglishErrors(async () => {
      const result = await testProviderConnection(providerId);
      return {
        ...result,
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not test that cloud provider connection.'),
  );

  ipcMain.handle('providers:disconnect', (_event, providerId) =>
    withPlainEnglishErrors(async () => {
      const result = await disconnectProvider(providerId);
      return {
        message: `${result.providerName} was disconnected from this PC.`,
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not disconnect that cloud provider.'),
  );

  ipcMain.handle('providers:list-models', (_event, providerId) =>
    withPlainEnglishErrors(async () => listProviderModels(providerId), 'Local AI Hub could not load models for that cloud provider.'),
  );

  ipcMain.handle('providers:chat', (_event, payload) =>
    withPlainEnglishErrors(async () => chatWithProvider(payload?.providerId, payload), 'Local AI Hub could not send that cloud provider message.'),
  );

  ipcMain.handle('tools:open-folder', (_event, toolId) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = toolLookup(toolId, state.tools);
      await shell.openPath(tool.installDir);
      return {
        message: `${tool.name}'s folder is open.`,
      };
    }, 'Local AI Hub could not open that folder.'),
  );

  ipcMain.handle('aider:pick-project-folder', () =>
    withPlainEnglishErrors(async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose a project folder for Aider',
        properties: ['openDirectory', 'createDirectory'],
      });

      return {
        canceled: Boolean(result.canceled),
        folderPath: result.filePaths?.[0] || '',
      };
    }, 'Local AI Hub could not open the project folder picker.'),
  );

  ipcMain.handle('aider:inspect-project', (_event, projectDir) =>
    withPlainEnglishErrors(async () => inspectAiderProject(projectDir), 'Local AI Hub could not inspect that Aider project folder.'),
  );

  ipcMain.handle('aider:list-models', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      return listAiderLaunchModels({
        providerId: payload?.providerId,
        preferredModelId: payload?.preferredModelId,
        ollamaTool: toolLookup('ollama', state.tools),
        providers: state.providers || [],
      });
    }, 'Local AI Hub could not load models for that Aider provider.'),
  );

  ipcMain.handle('tools:get-runtime-output', (_event, toolId) =>
    withPlainEnglishErrors(async () => getRuntimeOutputSnapshot(toolId), 'Local AI Hub could not load that tool console.'),
  );

  ipcMain.handle('tools:send-input', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = toolLookup(payload.toolId, state.tools);
      sendInputToTool(tool.id, payload.input, {
        appendNewline: payload.appendNewline !== false,
      });
      return {
        message: `${tool.name} received your command.`,
      };
    }, 'Local AI Hub could not send that input to the tool.'),
  );

  ipcMain.handle('models:get-settings', () =>
    withPlainEnglishErrors(() => readModelSettings(), 'Local AI Hub could not load the Model Manager settings.'),
  );

  ipcMain.handle('models:save-settings', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const settings = await saveModelManagerSettings(payload || {});
      invalidateModelInventoryCache();
      return {
        message: 'Model Manager settings were saved on this PC. Sensitive keys are stored in Windows Credential Manager.',
        settings,
      };
    }, 'Local AI Hub could not save the Model Manager settings.'),
  );

  ipcMain.handle('models:browse', (event, payload = {}) =>
    withPlainEnglishErrors(() => runTabOwnedRequest(event, payload, 'modelCatalog', async (signal) => {
      const state = await buildAppState();
      const tool = modelToolLookup(payload.toolId, state.tools);
      return browseRemoteModels(tool, payload, {
        forceRefresh: Boolean(payload.forceRefresh || payload.refresh),
        signal,
      });
    }), 'Local AI Hub could not load remote models right now.', { allowCancellation: true }),
  );

  ipcMain.handle('models:cancel-browse', (event, payload = {}) =>
    withPlainEnglishErrors(() => cancelTabOwnedRequest(event, payload, 'modelCatalog'), 'Local AI Hub could not cancel that catalog request.', { refreshMode: 'none' }),
  );
  ipcMain.handle('models:open-source-link', (_event, payload = {}) =>
    withPlainEnglishErrors(async () => {
      const safeUrl = sanitizeModelSourceUrl(payload?.url);
      if (!safeUrl) {
        throw new Error('Local AI Hub refused to open that model link because it is not a trusted HTTPS provider URL.');
      }
      await shell.openExternal(safeUrl);
      return {
        message: 'Local AI Hub opened the model page in your browser.',
      };
    }, 'Local AI Hub could not open that model link.', { refreshMode: 'none' }),
  );

  ipcMain.handle('models:list-local', (event, payload = {}) =>
    withPlainEnglishErrors(() => runTabOwnedRequest(event, payload, 'modelCatalog', async (signal) => {
      const state = await buildAppState();
      const tool = modelToolLookup(payload.toolId, state.tools);
      return listDownloadedModels(tool, {
        forceRefresh: Boolean(payload.forceRefresh || payload.refresh),
        signal,
      });
    }), 'Local AI Hub could not load the downloaded models for that tool.', { allowCancellation: true }),
  );

  ipcMain.handle('models:list-tool-assets', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = modelToolLookup(payload.toolId, state.tools);
      return listToolAssets(tool, payload || {});
    }, 'Local AI Hub could not refresh the local tool assets for that pipeline step.'),
  );

  ipcMain.handle('models:get-download-preflight', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = modelToolLookup(payload.toolId, state.tools);
      try {
        return await getModelDownloadPreflight(tool, payload);
      } catch (error) {
        recordSupportEvent({
          area: 'model-manager',
          toolId: tool?.id || payload?.toolId,
          operation: 'preflight',
          error,
        });
        throw new Error(appendSupportGuidance(error?.message || 'Local AI Hub could not check disk space for that model download.'));
      }
    }, 'Local AI Hub could not check disk space for that model download.'),
  );

  ipcMain.handle('models:download', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = modelToolLookup(payload.toolId, state.tools);
      const result = await downloadModel(tool, payload, {
        onProgress: (progress) => sendModelProgress({
          toolId: payload.toolId,
          ...progress,
        }),
      });
      const localModels = await listDownloadedModels(tool);
      await notifyModelChange(tool, 'model-downloaded');
      return {
        message: result.message,
        localModels,
      };
    }, 'Local AI Hub could not download that model.'),
  );
  ipcMain.handle('models:cancel-download', (_event, payload = {}) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = modelToolLookup(payload.toolId, state.tools);
      return cancelModelDownload(tool, {
        downloadId: payload.downloadId,
      });
    }, 'Local AI Hub could not cancel that model download.', { refreshMode: 'none' }),
  );

  ipcMain.handle('models:delete', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = modelToolLookup(payload.toolId, state.tools);
      const result = await deleteModel(tool, payload);
      const localModels = await listDownloadedModels(tool);
      await notifyModelChange(tool, 'model-deleted');
      return {
        message: result.message,
        localModels,
      };
    }, 'Local AI Hub could not delete that model.'),
  );

  ipcMain.handle('koboldcpp:get-setup', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const toolId = typeof payload === 'string' ? payload : payload?.toolId || 'koboldcpp';
      const tool = toolLookup(toolId, state.tools);
      if (tool.id !== 'koboldcpp') {
        throw new Error('Only KoboldCpp uses this Local AI Hub model setup flow.');
      }

      return getKoboldCppSetup(tool);
    }, 'Local AI Hub could not load KoboldCpp setup.'),
  );

  ipcMain.handle('koboldcpp:pick-model', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const toolId = typeof payload === 'string' ? payload : payload?.toolId || 'koboldcpp';
      const tool = toolLookup(toolId, state.tools);
      if (tool.id !== 'koboldcpp') {
        throw new Error('Only KoboldCpp uses this Local AI Hub model picker.');
      }

      const requestedPath = String(payload?.currentPath || tool.launchSelection?.filePath || '').trim();
      const defaultPath = requestedPath
        ? path.extname(requestedPath)
          ? path.dirname(requestedPath)
          : requestedPath
        : getAppPaths().modelsRoot;
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose a GGUF model for KoboldCpp',
        defaultPath,
        properties: ['openFile'],
        filters: [
          { name: 'GGUF models', extensions: ['gguf'] },
          { name: 'All files', extensions: ['*'] },
        ],
      });

      return {
        canceled: Boolean(result.canceled),
        filePath: result.filePaths?.[0] || '',
      };
    }, 'Local AI Hub could not open the KoboldCpp model picker.'),
  );

  ipcMain.handle('koboldcpp:save-setup', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const toolId = typeof payload === 'string' ? payload : payload?.toolId || 'koboldcpp';
      const tool = toolLookup(toolId, state.tools);
      if (tool.id !== 'koboldcpp') {
        throw new Error('Only KoboldCpp uses this Local AI Hub model setup flow.');
      }

      const savedSetup = await saveKoboldCppLaunchSelection(tool, payload || {});
      const nextState = await buildAppState();
      const nextTool = toolLookup(tool.id, nextState.tools);
      return {
        message: savedSetup.message,
        setup: await getKoboldCppSetup(nextTool),
        state: nextState,
      };
    }, 'Local AI Hub could not save the KoboldCpp model selection.'),
  );

  ipcMain.handle('whisper:pick-audio-file', () =>
    withPlainEnglishErrors(async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose an audio file',
        properties: ['openFile'],
        filters: [
          { name: 'Audio files', extensions: ['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aac', 'wma', 'mp4', 'mkv', 'webm'] },
          { name: 'All files', extensions: ['*'] },
        ],
      });

      return {
        canceled: Boolean(result.canceled),
        filePath: result.filePaths?.[0] || '',
      };
    }, 'Local AI Hub could not open the audio picker.'),
  );

  const editorProjects = require('./services/editorProjectService');
  for (const method of ['create','list','open','change','export','proxy','interview','grading','audition','analyze','glyphs','presets','clipInfo','photoThumbnail','compositeView','captureFilterMask','repairSelection','inpaintStatus','installCutout','preview']) {
    ipcMain.handle('editor-projects:'+method, (_event, payload) =>
      withPlainEnglishErrors(() => editorProjects[method](payload), 'Could not '+method+' the editor project.', { refreshMode:'none' }));
  }
  ipcMain.handle('editor-projects:packageFolder',(_,mode)=>withPlainEnglishErrors(async()=>{
    const result=await dialog.showOpenDialog(mainWindow,{title:mode==='open'?'Choose the folder containing manifest.json':'Choose where to collect this project',
      properties:mode==='open'?['openDirectory']:['openDirectory','createDirectory']});
    return {folderPath:result.filePaths[0]};
  },'Could not choose a package folder.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:proofCmyk',(_,args)=>withPlainEnglishErrors(()=>editorProjects.proofCmyk(args),'Could not preview this printer profile.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:humanoit',(event,args)=>withPlainEnglishErrors(async()=>{
    const service=require('./services/humanoit');
    if(args.action==='install')return require('./services/installerService').installHumanoit(args.installRoot,sendInstallProgress);
    if(args.action==='link'){
      const parent=BrowserWindow.fromWebContents(event.sender);
      const selection=await dialog.showOpenDialog(parent,{title:'Choose trusted Humanoit 1.3.0 source. Hub will run code from this folder.',properties:['openDirectory']});
      if(selection.canceled)return {canceled:true};
      return service.action('link',selection.filePaths[0]);
    }
    if(args.action==='folder'){
      const info=await service.action('status');
      if(!info.bin||await shell.openPath(info.bin))throw Error('Could not open the Humanoit folder.');
      return info;
    }
    const info=await service.action(args.action);
    if(args.action==='launch')await shell.openExternal(service.address);
    return info;
  },'Could not access Humanoit. Check Library settings.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:godot',(event,args)=>withPlainEnglishErrors(async()=>{
    const service=require('./services/godotService'),paths=getAppPaths();
    const action=args.action;
    if(action==='status')return await service.discover(paths)||{};
    if(action==='disconnect'){await service.disconnect(paths);return {};}
    if(action==='install'||action==='update')
      return require('./services/installerService').installGodot(args.installRoot,sendInstallProgress,action==='update');
    if(action==='link'||action==='project'){
      const parent=BrowserWindow.fromWebContents(event.sender);
      const pick=await dialog.showOpenDialog(parent,{title:action==='link'?'Choose a trusted Godot 4 editor folder':'Choose a trusted folder containing project.godot',properties:['openDirectory']});
      if(pick.canceled)return {canceled:true};
      return action==='project'?{folder:pick.filePaths[0]}:service.link(paths,pick.filePaths[0]);
    }
    const app=await service.discover(paths);
    if(!app||app.missing)throw Error('Relink the Godot editor in Library.');
    if(action==='check')return {...app,...await service.check(app)};
    if(action==='launch')await service.launch(app);
    else if(action==='folder'){
      if(await shell.openPath(app.bin))throw Error('Could not open the Godot folder.');
    }else throw Error('Choose a supported Godot action.');
    return app;
  },'Could not access Godot. Check the linked editor.',{refreshMode:'none'}));
  ipcMain.handle('worker-jobs',(_event,args)=>withPlainEnglishErrors(
    ()=>args.action==='settings'?require('./services/workerResources').settings(args.policy):blenderJobs.action(args),
    'Check worker settings and local storage.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:blender',(event,args)=>withPlainEnglishErrors(async()=>{
    const service=require('./services/blenderService'),paths=getAppPaths();
    if(blenderJobs.inUse() && !(args.action==='render'&&args.queue) && ['disconnect','link','detect','install','inspect','render'].includes(args.action))
      throw Error('Finish or cancel the current Blender job first.');
    if(['clothBake','hairBake'].includes(args.action))return blenderJobs.bake(args);
    if(args.action==='motionReport')return blenderJobs.motionPage(args);
    if(['inspectGodot','convertGodot','readPlan'].includes(args.action))return blenderJobs.walk(args);
    if(args.action==='motionQA')return blenderJobs.motion(args);
    if(args.action==='job')return blenderJobs.status();
    if(args.action==='cancel'){
      blenderJobs.cancel(args.id);
      return blenderJobs.status();
    }
    if(args.action==='reveal'){
      const {folder}=blenderJobs.status();
      if(!folder||await shell.openPath(folder))throw Error('Could not open the render folder.');
      return blenderJobs.status();
    }
    if(args.action==='inspect'||args.action==='render'){
      if(isQuitting)throw Error('The application is closing.');
      const blender=await service.discover(paths);
      if(!blender)throw Error('Link Blender before opening a scene.');
      const parent=BrowserWindow.fromWebContents(event.sender);
      if(args.action==='inspect'){
        const pick=await dialog.showOpenDialog(parent,{title:'Inspect a trusted Blender file',
          properties:['openFile'],filters:[{name:'Blender scene',extensions:['blend']}]});
        if(pick.canceled)return blenderJobs.status();
        return blenderJobs.start(blender,{source:pick.filePaths[0]});
      }
      let destination;
      if(args.chooseFolder){
        const pick=await dialog.showOpenDialog(parent,{title:'Choose a destination for a new render folder',properties:['openDirectory','createDirectory']});
        if(pick.canceled)return blenderJobs.status();
        destination=pick.filePaths[0];
      }
      const {selectionId,scene,camera,start,end,draft,format}=args;
      return blenderJobs.start(blender,{selectionId,scene,camera,start,end,draft,format,queue:args.queue,destination});
    }
    if(args.action==='detect'){
      const found=await service.discover(paths,process.env,true);
      if(!found)throw Error('No Blender installation found. Link the folder containing blender.exe or install Blender.');
      await service.link(paths,found.bin);
      return {bin:found.bin};
    }
    if(args.action==='disconnect'){
      await service.disconnect(paths);
      return {bin:null};
    }
    if(args.action==='install'){
      const installed=await require('./services/installerService').installBlender(args.installRoot,sendInstallProgress);
      return {bin:installed.bin};
    }
    if(args.action==='link'){
      const selection=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
        title:'Choose a trusted folder containing blender.exe',properties:['openDirectory']});
      if(selection.canceled)return {canceled:true};
      const linked=await service.link(paths,selection.filePaths[0]);
      return {bin:linked.bin};
    }
    const app=await service.discover(paths);
    if(args.action==='status')return {bin:app?.bin};
    if(!app)throw Error('Blender is unavailable. Link the installation again in Store.');
    if(args.action==='check')return {bin:app.bin,info:await service.check(app)};
    if(args.action==='launch')await service.launch(app);
    else if(args.action==='folder'){
      if(await shell.openPath(app.bin))throw Error('Could not open the Blender folder.');
    }else throw Error('Choose a supported Blender action.');
    return {bin:app.bin};
  },'Could not access Blender. Check the installation in Store.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:audacity',(event,args)=>withPlainEnglishErrors(async()=>{
    const service=require('./services/audacity'),paths=getAppPaths();
    if(args.action==='install'){
      const app=await require('./services/installerService').installAudacity(args.installRoot,sendInstallProgress);
      return {bin:app.bin};
    }
    let folder;
    if(args.action==='link'){
      const selection=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
        title:'Choose a trusted folder containing Audacity.exe',properties:['openDirectory']});
      if(!selection.canceled)folder=selection.filePaths[0];
    }
    if(args.action==='disconnect')await service.disconnect(paths);
    if(args.action==='launch')await service.launch(paths);
    const app=await service.discover(paths,folder);
    if(args.action==='folder'&&(!app||await shell.openPath(app.bin)))throw Error('Could not open the Audacity folder.');
    return {bin:app?.bin};
  },'Could not access Audacity. Check the installation in Store.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:camera',(event,args)=>withPlainEnglishErrors(async()=>{
    const camera=require('./services/cameraPhoto'),paths=getAppPaths(),win=BrowserWindow.fromWebContents(event.sender);
    let folder;
    if(args.action==='install'){
      const installed=await require('./services/installerService').installDarktable(args.installRoot,sendInstallProgress);
      return {bin:installed.bin};
    }
    if(args.action==='link'){
      const selection=await dialog.showOpenDialog(win,{title:'Choose a trusted darktable installation or bin folder',properties:['openDirectory']});
      if(!selection.canceled)folder=selection.filePaths[0];
    }
    if(args.action==='disconnect')await camera.disconnect(paths);
    if(args.action==='folder'){
      const tools=await camera.discover(paths);
      if(!tools||await shell.openPath(tools.bin))throw Error('Could not open the darktable folder. Check the installation.');
    }
    if(args.action==='launch')await camera.launch(paths,args.filePath);
    if(['raw','xmp','profile'].includes(args.action)){
      const [name,extensions]={raw:['Camera RAW',camera.extensions],xmp:['darktable sidecar',['xmp']],profile:['CMYK printer profile',['icc','icm']]}[args.action];
      const selection=await dialog.showOpenDialog(win,{title:name,properties:['openFile'],filters:[{name,extensions}],
        ...(args.action==='profile'?{defaultPath:require('./services/photoProof').colorDir()}:{})});
      return {filePath:selection.filePaths[0]};
    }
    return {bin:(await camera.discover(paths,folder))?.bin};
  },'Could not access darktable. Check the installation in Store.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:studioPortable',async(_,args)=>withPlainEnglishErrors(async()=>{
    const open=args.mode==='open';
    const result=await dialog.showOpenDialog(mainWindow,{title:open?'Choose a portable Studio scene':'Collect scene and local assets',properties:open?['openDirectory']:['openDirectory','createDirectory']});
    if(!result.filePaths[0])return {};
    return require('./services/studioMedia').portable(result.filePaths[0],args,require('./services/studioService').studio);
  },'Could not transfer this scene. Check its files and permissions.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:performance',async(event,args)=>withPlainEnglishErrors(async()=>{
    if(args.action==='secondary')return require('./services/secondaryMotion').action({...args.options,projectId:args.projectId,revision:args.revision});
    if(args.action==='hand')return require('./services/handAnimation').action({...args.options,projectId:args.projectId,revision:args.revision});
    if(args.action==='generation')return require('./services/studioGeneration').action({...args.options,projectId:args.projectId,revision:args.revision});
    if(args.action==='studioExternal'){
      const tools=require('./services/studioExternal');
      if(args.unlink===true)return tools.link(args.kind,null);
      const pick=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
        title:'Link a trusted local installation for Studio',properties:['openDirectory']});
      return pick.canceled?{canceled:true}:tools.link(args.kind,pick.filePaths[0]);
    }
    if(args.action==='generationInput'){
      if(['views','video'].includes(args.kind)){
        const video=args.kind==='video';
        const pick=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{title:video?'Choose a turntable recording':'Choose ordered subject views',
          properties:video?['openFile']:['openFile','multiSelections'],filters:[{name:video?'Video':'Images',extensions:video?['mp4','mov','mkv','webm','avi','m4v']:['png','jpg','jpeg','webp']}]});
        return pick.canceled?{canceled:true}:video?{filePath:pick.filePaths[0]}:{files:pick.filePaths};
      }
      const model=args.model===true;
      const pick=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{title:model?'Choose a model or character package':'Choose a subject image',properties:['openFile'],filters:[{name:model?'Model':'Image',extensions:model?['glb','gltf']:['png','jpg','jpeg','webp']}]});
      return pick.canceled?{canceled:true}:{filePath:pick.filePaths[0]};
    }
    if(args.action==='samSetup'){
      const runtime=require('./services/samRuntime'),op=args.operation;
      if(['link','install','repair'].includes(op)){
        if(args.authorized!==true)throw Error('Confirm individual authorization before linking the runtime.');
        const pick=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{title:'Select a trusted local SAM installation containing env, models and third_party',properties:['openDirectory']});
        if(pick.canceled)return {canceled:true};
        return runtime.setup(op,pick.filePaths[0],true);
      }
      return runtime.setup(op);
    }
    if(args.action==='captureSetup')return require('./services/captureRuntime').setup(args.options);
    if(args.action==='facial')return require('./services/facialAnimation').action({...args.options,projectId:args.projectId,revision:args.revision});
    if(args.action==='voiceFile'){
      const pick=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{title:'Choose dialogue for lip sync',properties:['openFile'],filters:[{name:'Audio or video',extensions:['wav','mp3','flac','m4a','ogg','aac','mp4','mov','webm','mkv']}]});
      if(pick.canceled)return {canceled:true};
      return {filePath:pick.filePaths[0],url:require('url').pathToFileURL(pick.filePaths[0]).href};
    }
    if(args.action==='configureCapture'){
      const python=args.component==='python';
      if(!['python','face','body','hand'].includes(args.component))throw Error('Select a capture component.');
      const pick=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
        title:python?'Choose a trusted python.exe with MediaPipe installed':'Choose the '+args.component+' landmarker task',
        properties:['openFile'],filters:[{name:python?'Python interpreter':'MediaPipe model',extensions:[python?'exe':'task']}]});
      if(pick.canceled||!pick.filePaths[0])return {canceled:true};
      return require('./services/motionCapture').configure(args.component,pick.filePaths[0]);
    }
    if(args.action==='checkAudioSync'){
      const {link}=require('./services/performanceService');
      if(!Array.isArray(args.cameras)||args.cameras.length!==2)throw Error('Choose two recordings first.');
      const refs=[];
      for(const camera of args.cameras){
        if(!camera?.filePath||!Number.isFinite(camera.inSeconds??0)||(camera.inSeconds??0)<0)throw Error('Check both camera files and in-points.');
        refs.push({...await link(camera.filePath),inSeconds:camera.inSeconds??0});
      }
      return (await require('./services/captureGeometry').sync(refs,false,args.strict===true))[0].alignment;
    }
    if(args.action==='link'||args.action==='cameraFile'){
      const pick=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{title:'Choose a performance reference',properties:['openFile'],filters:[{name:'Local video',extensions:['mp4','mov','mkv','webm','avi','m4v']}]});
      if(pick.canceled)return {canceled:true};
      if(args.action==='cameraFile')return {filePath:pick.filePaths[0]};
      args={...args,filePath:pick.filePaths[0]};
    }
    return require('./services/performanceService').action(args);
  },'Could not open the reference or evaluate the performance.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:studioAction',(_,args)=>withPlainEnglishErrors(async()=>require('./services/studioActions').action(args),'Could not complete the studio action.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:studioMedia',(_,file)=>withPlainEnglishErrors(async()=>require('./services/studioMedia').media(file),'Could not load this local model or image.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:studio',(_,args)=>withPlainEnglishErrors(async()=>require('./services/studioService').studio(args),'Could not access the 3D project.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:studioFile',async (event,kind)=>withPlainEnglishErrors(async()=>{
    const selection=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{properties:['openFile'],filters:[kind==='image'?{name:'Layer or texture',extensions:['png','jpg','jpeg','webp']}:{name:'3D models',extensions:['glb','gltf']}]});
    return selection.filePaths[0]||'';
  },'Could not select a local 3D file.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:handoffStatus',(_,args)=>withPlainEnglishErrors(async()=>editorProjects.handoffStatus(args),'Could not read export progress.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:pickLut',(event)=>withPlainEnglishErrors(async()=>{
    const selection=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
      title:'Link a 3D LUT',properties:['openFile'],filters:[{name:'3D LUT',extensions:['cube']}]});
    if(selection.canceled)return {};
    const filePath=selection.filePaths[0];
    const {lut}=require('./shared/videoGrade.cjs').grade({lut:{filePath}},1);
    await require('./services/gradeTransform').readCube(lut);
    return {filePath};
  },'Could not load this LUT.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:saveVideo',(event,args)=>withPlainEnglishErrors(async()=>{
    const {formats,exchangeNote,masterNote}=require('./services/videoHandoff');
    if(!Object.hasOwn(formats,args.action))throw Error('Select a video handoff format.');
    const win=BrowserWindow.fromWebContents(event.sender),format=formats[args.action];
    const color=(await editorProjects.open(args.projectId)).recipe?.timeline?.color;
    const videoNote=color?.output==='pq'?(format==='png'?'This PNG sequence will be flattened and tone-mapped to SDR.':
      'This Rec.2020 PQ master flattens layers and effects. Use a sidecar for captions. No mastering display or content light metadata is written.'):masterNote;
    const answer=await dialog.showMessageBox(win,{type:'info',message:'Export to a new subfolder?',
      detail:format==='repair'?'Copy the selected audio to a floating-point WAV for external repair. Keep the original start and duration.':
        format==='poly'?'Interleave selected stereo buses as discrete float channels and include stems.':
        format==='portable'?'Copy referenced source media beside an editable OTIO file. Check available disk space.':
        format==='exr'?'Export normalized SDR display values in float EXR with separate PCM.':
        format==='mxf'?'Export an SDR DNxHR HQX MXF with stereo PCM.':
        format==='stems'?'Export the applied range as aligned stereo WAVs plus a reference after bus faders and ducking, before the master limiter.':
        format==='otio'?exchangeNote:videoNote+' Applied export settings control range, size, rate and caption sidecars. Allow extra disk space for large masters.',
      buttons:['Choose folder','Cancel'],defaultId:0,cancelId:1});
    if(answer.response!==0)return {canceled:true};
    const chosen=await dialog.showOpenDialog(win,{title:'Choose a parent folder for the export',properties:['openDirectory','createDirectory']});
    if(chosen.canceled||!chosen.filePaths.length)return {canceled:true};
    return editorProjects.exportVideo(args,chosen.filePaths[0]);
  },'Could not export this timeline.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:saveDocument',(event,args)=>withPlainEnglishErrors(async()=>{
    const {formats,layeredWarning,masterWarning}=require('./services/photoHandoff');
    if(!Object.hasOwn(formats,args.action))throw Error('Select a photo handoff format.');
    const ext=formats[args.action],win=BrowserWindow.fromWebContents(event.sender);
    const layered=ext==='psd'||ext==='psb';
    const answer=await dialog.showMessageBox(win,{type:'warning',message:'Export '+ext.toUpperCase()+' copy?',detail:layered?layeredWarning:masterWarning,
      buttons:layered?['Export pixel layers','Cancel']:['Require 16-bit processing','Cancel','Allow 8-bit fallback'],defaultId:0,cancelId:1});
    if(answer.response===1)return {canceled:true};
    const chosen=await dialog.showSaveDialog(win,{title:'Export a new photo copy',defaultPath:'Photo.'+ext,filters:[{name:ext.toUpperCase(),extensions:[ext]}]});
    if(chosen.canceled||!chosen.filePath)return {canceled:true};
    return editorProjects.exportDocument({...args,allow8Bit:answer.response===2},chosen.filePath.toLowerCase().endsWith('.'+ext)?chosen.filePath:chosen.filePath+'.'+ext);
  },'Could not export this photo.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:saveOra',(event,args)=>withPlainEnglishErrors(async()=>{
    const chosen=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender),{title:'Export layered source canvas',defaultPath:'Composite.ora',filters:[{name:'OpenRaster',extensions:['ora']}]});
    if(chosen.canceled||!chosen.filePath)return {canceled:true};
    return editorProjects.exportOra(args,/\.ora$/i.test(chosen.filePath)?chosen.filePath:chosen.filePath+'.ora');
  },'Could not export this layered document.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:pickOra',event=>withPlainEnglishErrors(async()=>{
    const chosen=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{title:'Open layered document',properties:['openFile'],filters:[{name:'Layered image',extensions:['ora','psd','psb']}]});
    return {filePath:chosen.filePaths[0]};
  },'Could not open the layered document picker.',{refreshMode:'none'}));
  ipcMain.handle('editor-projects:exportAlpha', (event, {projectId, revision, name}) =>
    withPlainEnglishErrors(async () => {
      const project=await editorProjects.open(projectId);
      if(project.revision!==revision)throw Error('The project changed. Reopen the latest revision before exporting a channel.');
      const channel=project.recipe.alphaChannels?.find(item=>item.name===name);
      if(!channel)throw Error('Choose a saved alpha channel.');
      const safeName=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_');
      const result=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender),{
        title:'Export grayscale alpha channel',defaultPath:safeName+'.png',filters:[{name:'Grayscale PNG',extensions:['png']}]});
      if(result.canceled||!result.filePath)return {canceled:true};
      const target=path.extname(result.filePath).toLowerCase()==='.png'?result.filePath:result.filePath+'.png';
      if(path.resolve(target).toLowerCase()!==path.resolve(channel.filePath).toLowerCase())await fs.promises.copyFile(channel.filePath,target);
      return {filePath:target};
    }, 'Could not export this alpha channel.', {refreshMode:'none'}));
  ipcMain.handle('pipelines:pick-file', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const kind = String(payload?.kind || 'file').trim().toLowerCase();
      const pickerMap = {
        audio: {
          title: 'Choose an audio file',
          filters: [
            { name: 'Audio files', extensions: ['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aac', 'wma'] },
            { name: 'All files', extensions: ['*'] },
          ],
        },
        file: {
          title: 'Choose a file',
          filters: [{ name: 'All files', extensions: ['*'] }],
        },
        image: {
          title: 'Choose an image file',
          filters: [
            { name: 'Image files', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
            { name: 'All files', extensions: ['*'] },
          ],
        },
        video: {
          title: 'Choose a video file',
          filters: [
            { name: 'Video files', extensions: ['mp4', 'mkv', 'mov', 'webm'] },
            { name: 'All files', extensions: ['*'] },
          ],
        },
      };
      const picker = pickerMap[kind] || pickerMap.file;
      const result = await dialog.showOpenDialog(mainWindow, {
        title: picker.title,
        properties: ['openFile'],
        filters: picker.filters,
      });

      return {
        canceled: Boolean(result.canceled),
        filePath: result.filePaths?.[0] || '',
      };
    }, 'Local AI Hub could not open that file picker.'),
  );

  ipcMain.handle('whisper:transcribe', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = toolLookup('whisper', state.tools);
      return transcribeWithWhisper(tool, payload);
    }, 'Local AI Hub could not transcribe that audio file.'),
  );

  ipcMain.handle('ollama:list-models', (_event, options) =>
    withPlainEnglishErrors(async () => {
      const requestOptions = options || {};
      const state = await buildAppState();
      const tool = toolLookup('ollama', state.tools);
      if (requestOptions.preferLocalLibrary && !requestOptions.autoStart && String(tool?.status || '').trim().toLowerCase() !== 'running') {
        const localModels = await listDownloadedModels(tool);
        return {
          baseUrl: '',
          fromLibraryState: true,
          models: localModels.map((model) => ({
            modifiedAt: model.modifiedAt || null,
            name: model.name,
            size: Number(model.sizeBytes || 0),
          })),
        };
      }

      let session = null;
      try {
        if (requestOptions.autoStart) {
          session = await prepareOllamaSession(tool, {
            autoStart: true,
            launchContext: requestOptions.launchContext || 'model-list-refresh',
          });
        }
        const activeTool = session?.tool || tool;
        if (requestOptions.autoStart) {
          await waitForOllamaReady(activeTool, {
            actionLabel: 'refresh local models',
            alreadyActive: Boolean(session?.alreadyActive),
            autoStartAttempted: Boolean(session?.autoStarted || session?.launchAttempted),
            timeoutMs: requestOptions.readinessTimeoutMs,
          });
        }
        const result = await listOllamaModels(activeTool, requestOptions);
        return {
          ...result,
          autoStarted: Boolean(session?.autoStarted),
          stoppedAfterUse: Boolean(session?.startedByLocalAIHub),
        };
      } catch (error) {
        throw error;
      } finally {
        await finishOllamaSession(session);
      }
    }, 'Local AI Hub could not load your local Ollama models.'),
  );

  ipcMain.handle('ollama:chat', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const state = await buildAppState();
      const tool = toolLookup('ollama', state.tools);
      let session = null;
      try {
        if (payload?.autoStart) {
          session = await prepareOllamaSession(tool, {
            autoStart: true,
            launchContext: payload.launchContext || 'ollama-chat',
          });
        }
        const activeTool = session?.tool || tool;
        if (payload?.autoStart) {
          await waitForOllamaReady(activeTool, {
            actionLabel: 'run the wizard model',
            alreadyActive: Boolean(session?.alreadyActive),
            autoStartAttempted: Boolean(session?.autoStarted || session?.launchAttempted),
            timeoutMs: payload.readinessTimeoutMs,
          });
        }
        return await chatWithOllama(activeTool, payload);
      } catch (error) {
        if (payload?.autoStart && !session) {
          throw new Error(buildOllamaUnavailableMessage(tool, {
            actionLabel: 'run the wizard model',
            autoStartAttempted: true,
          }));
        }
        throw error;
      } finally {
        await finishOllamaSession(session);
      }
    }, 'Local AI Hub could not send that message to Ollama.'),
  );

  ipcMain.handle('snapshots:list', (_event, toolId) =>
    withPlainEnglishErrors(async () => listSnapshots(toolId), 'Local AI Hub could not load snapshots.', { refreshMode: 'none' }),
  );

  ipcMain.handle('snapshots:save', (_event, toolId) =>
    withPlainEnglishErrors(async () => {
      const tool = await getResolvedToolState(toolId);
      if (tool?.lifecycleMode !== 'managed') {
        throw new Error('Local AI Hub snapshots are only available for tools it manages directly. Official-installer and detected installs can stay in Library, but Local AI Hub will not snapshot them.');
      }
      const snapshot = await saveSnapshot(tool);
      await notify('Local AI Hub snapshot saved', `${tool.name} snapshot ${snapshot.fileName} is ready.`);
      return {
        message: `${tool.name} snapshot saved to ${snapshot.fileName}.`,
      };
    }, 'Local AI Hub could not save that snapshot.', { refreshMode: 'none' }),
  );

  ipcMain.handle('snapshots:restore', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const tool = await getResolvedToolState(payload.toolId);
      if (tool?.lifecycleMode !== 'managed') {
        throw new Error('Local AI Hub can only restore snapshots for tools it manages directly.');
      }
      await restoreSnapshot(tool, payload.snapshotFileName);
      return {
        message: `${tool.name} was restored from ${payload.snapshotFileName}.`,
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not restore that snapshot.'),
  );
  ipcMain.handle('graph-workflow-presets:list', () =>
    withPlainEnglishErrors(async () => ({
      presets: await listGraphWorkflowPresets(),
    }), 'Local AI Hub could not load graph workflow presets.'),
  );

  ipcMain.handle('graph-workflow-presets:save', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const config = await upsertGraphWorkflowPreset(payload || {});
      return {
        message: 'Graph workflow preset saved.',
        presets: config.graphWorkflowPresets || [],
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not save that graph workflow preset.'),
  );

  ipcMain.handle('graph-workflow-presets:delete', (_event, presetId) =>
    withPlainEnglishErrors(async () => {
      const config = await deleteGraphWorkflowPreset(presetId);
      return {
        message: 'Graph workflow preset deleted.',
        presets: config.graphWorkflowPresets || [],
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not delete that graph workflow preset.'),
  );
  ipcMain.handle('prompt-styles:list', () =>
    withPlainEnglishErrors(async () => ({
      promptStyles: (await readConfig()).promptStyles || [],
    }), 'Local AI Hub could not load prompt styles.'),
  );

  ipcMain.handle('prompt-styles:save', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const config = await upsertPromptStyle(payload || {});
      return {
        message: 'Prompt style saved.',
        promptStyles: config.promptStyles || [],
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not save that prompt style.'),
  );

  ipcMain.handle('prompt-styles:delete', (_event, promptStyleId) =>
    withPlainEnglishErrors(async () => {
      const config = await deletePromptStyle(promptStyleId);
      return {
        message: 'Prompt style deleted.',
        promptStyles: config.promptStyles || [],
        state: await buildAppState(),
      };
    }, 'Local AI Hub could not delete that prompt style.'),
  );

  ipcMain.handle('pipelines:list', () =>
    withPlainEnglishErrors(async () => ({
      pipelines: await listPipelines(),
    }), 'Local AI Hub could not load the saved pipelines.'),
  );

  ipcMain.handle('pipelines:get', (_event, pipelineId) =>
    withPlainEnglishErrors(async () => ({
      pipeline: await getPipeline(pipelineId),
    }), 'Local AI Hub could not load that pipeline.'),
  );

  ipcMain.handle('pipelines:save', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const pipeline = await savePipeline(payload || {});
      return {
        message: `${pipeline.name} was saved.`,
        pipeline,
        pipelines: await listPipelines(),
      };
    }, 'Local AI Hub could not save that pipeline.'),
  );

  ipcMain.handle('pipelines:delete', (_event, pipelineId) =>
    withPlainEnglishErrors(async () => {
      const removedPipeline = await deletePipeline(pipelineId);
      return {
        message: `${removedPipeline.name} was deleted.`,
        pipelines: await listPipelines(),
      };
    }, 'Local AI Hub could not delete that pipeline.'),
  );

  ipcMain.handle('pipelines:get-active-run', () =>
    withPlainEnglishErrors(async () => ({
      run: getActiveRunSnapshot(),
    }), 'Local AI Hub could not read the current pipeline run.'),
  );

  ipcMain.handle('pipelines:run', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const run = await runPipeline(payload || {});
      return {
        message: run?.message || 'Local AI Hub started the pipeline run.',
        run,
      };
    }, 'Local AI Hub could not run that pipeline.'),
  );

  ipcMain.handle('pipelines:cancel-run', (_event, runId) =>
    withPlainEnglishErrors(async () => ({
      message: 'Local AI Hub is stopping the active pipeline and will shut down any tool it started for the run.',
      run: cancelPipelineRun(runId),
    }), 'Local AI Hub could not cancel that pipeline run.'),
  );

  ipcMain.handle('pipelines:start-record-input', (_event, payload) =>
    withPlainEnglishErrors(async () => ({
      message: 'Record Input started.',
      run: await startPipelineRecordInput(payload?.runId, payload || {}),
    }), 'Local AI Hub could not start that Record Input recording.', { refreshMode: 'none' }),
  );

  ipcMain.handle('pipelines:stop-record-input', (_event, payload) =>
    withPlainEnglishErrors(async () => ({
      message: 'Record Input is finalizing.',
      run: await stopPipelineRecordInput(payload?.runId, payload || {}),
    }), 'Local AI Hub could not stop that Record Input recording cleanly.', { refreshMode: 'none' }),
  );

  ipcMain.handle('pipelines:cancel-record-input', (_event, payload) =>
    withPlainEnglishErrors(async () => ({
      message: 'Record Input was canceled and this pipeline step will fail.',
      run: await cancelPipelineRecordInput(payload?.runId, payload || {}),
    }), 'Local AI Hub could not cancel that Record Input recording.', { refreshMode: 'none' }),
  );

  ipcMain.handle('pipelines:resume-validation', (_event, payload) =>
    withPlainEnglishErrors(async () => ({
      message: 'Local AI Hub recorded your validation decision.',
      run: resumePipelineValidation(payload?.runId, payload || {}),
    }), 'Local AI Hub could not continue that validation step.'),
  );

  ipcMain.handle('pipelines:list-output-folders', () =>
    withPlainEnglishErrors(() => require('./services/pipelineOutputFolders').listOutputFolders(), 'Could not list output folders.'));
  ipcMain.handle('pipelines:create-output-folder', (_event, name) =>
    withPlainEnglishErrors(() => require('./services/pipelineOutputFolders').createOutputFolder(name), 'Could not create that output folder.'));
  ipcMain.handle('pipelines:move-output', (_event, payload) =>
    withPlainEnglishErrors(() => require('./services/pipelineExecutionService').withIdlePipelineForToolAction(() =>
      require('./services/pipelineOutputStoreService').moveOutputToFolder(payload?.path, payload?.folder)), 'Could not move that saved output.'));
  ipcMain.handle('pipelines:delete-output-folder', (_event, name) =>
    withPlainEnglishErrors(() => require('./services/pipelineExecutionService').withIdlePipelineForToolAction(async () => {
      const config = await readConfig();
      const result = await require('./services/pipelineOutputStoreService').deleteOutputFolder(name, {
        deleteMode: config.moveDeletedPipelineOutputsToRecycleBin === false ? 'permanent' : 'trash',
        trashItem: file => shell.trashItem(file),
      });
      await invalidateStatisticsIndexSections(['storage'], 'pipeline-output-deleted').catch(() => null);
      return result;
    }), 'Could not delete that output folder.'));
  ipcMain.handle('pipelines:list-outputs', () =>
    withPlainEnglishErrors(async () => ({
      outputs: await listPipelineOutputs(),
    }), 'Local AI Hub could not load the saved pipeline outputs.'),
  );

  ipcMain.handle('pipelines:get-output-deletion-preview', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const config = await readConfig();
      const activeRun = getActiveRunSnapshot();
      const activeRunId = ['running', 'paused'].includes(activeRun?.status) ? activeRun.runId : '';
      return buildPipelineOutputDeletionPreview(payload?.path, {
        activeRunId,
        deleteMode: config.moveDeletedPipelineOutputsToRecycleBin !== false ? 'trash' : 'permanent',
      });
    }, 'Local AI Hub could not prepare that pipeline output cleanup preview.'),
  );

  ipcMain.handle('pipelines:delete-output', (_event, payload) =>
    withPlainEnglishErrors(async () => {
      const config = await readConfig();
      const useTrash = config.moveDeletedPipelineOutputsToRecycleBin !== false;
      const activeRun = getActiveRunSnapshot();
      const activeRunId = ['running', 'paused'].includes(activeRun?.status) ? activeRun.runId : '';
      const result = await deletePipelineOutput(payload?.path, {
        activeRunId,
        deleteMode: useTrash ? 'trash' : 'permanent',
        includeIntermediates: payload?.includeIntermediates === true,
        trashItem: (targetPath) => shell.trashItem(targetPath),
      });
      await invalidateStatisticsIndexSections(['storage'], 'pipeline-output-deleted').catch(() => null);
      return result;
    }, 'Local AI Hub could not delete that pipeline output.'),
  );
}

async function startApplication() {
  app.setAppUserModelId(APP_USER_MODEL_ID);
  await ensureStorage();
  require('./services/workerResources').configure(getAppPaths().configRoot);
  await registerAssetLibraryPreviewProtocol();
  const initialConfig = await readConfig();
  setCloseBehaviorPreference(initialConfig.closeBehavior);
  setScreenModePreference(initialConfig.screenMode);
  createWindow();
  setRecordingEventSink((payload) => {
    if (payload?.type === 'webcam-preview') {
      mainWindow?.webContents.send('recordings:webcam-preview', payload);
      return;
    }
    mainWindow?.webContents.send('recordings:status-update', payload);
    handlePipelineRecordingStatus(payload).catch(() => null);
    if (payload?.recording?.status && payload.recording.status !== 'recording') {
      invalidateStatisticsIndexSections(['storage'], `recording-${payload.recording.status}`).catch(() => null);
    }
    updateTrayMenu({ refreshTools: false }).catch(() => null);
  });
  setRuntimeEventSink((payload) => {
    if (payload?.type === 'launch-progress') {
      mainWindow?.webContents.send('tools:launch-progress', payload);
      return;
    }

    if (payload?.type === 'tool-state') {
      sendToolState(payload);
      updateHealthMonitor().catch(() => null);
      updateTrayMenu().catch(() => null);
      return;
    }

    if (payload?.type === 'unexpected-stop') {
      sendUnexpectedStop(payload);
      showUnexpectedStopNotification(payload).catch(() => null);
      updateHealthMonitor().catch(() => null);
      updateTrayMenu().catch(() => null);
      return;
    }

    mainWindow?.webContents.send('tools:runtime-output', payload);
  });
  const statisticsInvalidatedPipelineRuns = new Set();
  setPipelineEventSink((payload) => {
    mainWindow?.webContents.send('pipelines:run-update', payload);
    const run = payload?.run || {};
    agentAccess.rememberAgentRun(run);
    if (run.runId && ['completed', 'failed', 'cancelled'].includes(String(run.status || '').toLowerCase()) && !statisticsInvalidatedPipelineRuns.has(run.runId)) {
      statisticsInvalidatedPipelineRuns.add(run.runId);
      invalidateStatisticsIndexSections(['storage'], 'pipeline-run-finished', { runId: run.runId, status: run.status }).catch(() => null);
    }
  });
  setProviderStateChangeSink((payload) => {
    if (!Array.isArray(payload?.providers)) {
      return;
    }

    sendAppStateUpdate({
      providers: payload.providers,
    });
  });
  tray = new Tray(createTrayIcon());
  tray.on('click', handleTrayClick);
  registerIpcHandlers();
  await initializeToolRegistry();
  await initializeProviderRegistry();
  const initialState = await buildAppState({ forceDiscovery: true });
  await updateTrayMenu();
  await runSilentToolUpdateCheck(initialState.tools).catch(() => null);
  await updateHealthMonitor({ hasRunningTools: initialState.tools.some((tool) => tool.status === 'running') });
  appUpdateService.scheduleLaunchUpdateCheck({
    enabled: Boolean(initialConfig.checkForUpdatesOnLaunch),
    onResult: (update) => sendAppStateUpdate({ appUpdate: update }),
  });
  toolUpdateInterval = setInterval(() => {
    buildMergedToolStateList({ includeSnapshots: false, resolveStatuses: false })
      .then((tools) => runSilentToolUpdateCheck(tools))
      .catch(() => null);
  }, TOOL_UPDATE_CHECK_INTERVAL_MS);
  broadcastWindowActivity(true);
  await agentAccess.startAgentAccess(notifyModelChange, async (toolId, action) => {
    invalidateDiscoveryCache();
    invalidateModelInventoryCache(toolId);
    await invalidateStatisticsIndexSections(['storage'], 'agent-tool-' + action, { toolId });
    await refreshOpenAppState({ forceDiscovery: true });
  }).catch(error => {
    console.error('Agent access could not start:', humanizeError(error));
  });
  appStartupComplete = true;
  try {
    phone ||= require('./companion/server').create({api:require('./companion/dashboard').live(notifyModelChange)});
    void phone.restore().catch(() => phone.stop());
  } catch { /* Settings retries protected storage and reports the error. */ }
}

process.on('uncaughtException', (error) => {
  reportFatalAppError(error, {
    phase: 'uncaughtException',
  });
});

process.on('unhandledRejection', (reason) => {
  if (!appStartupComplete) {
    reportFatalAppError(toError(reason), {
      phase: 'unhandledRejection',
    });
    return;
  }

  reportPostStartupUnhandledRejection(reason, {
    phase: 'unhandledRejection',
  });
});

app.whenReady()
  .then(() => startApplication())
  .catch((error) => {
    reportFatalAppError(error, {
      phase: 'whenReady',
    });
  });

app.on('will-quit',()=>require('./services/humanoit').stop());
app.on('before-quit', (event) => {
  if (shutdownComplete) {
    isQuitting = true;
    return;
  }

  event.preventDefault();
  requestAppQuit().catch((error) => {
    reportShutdownError(error, { phase: 'before-quit' });
    shutdownComplete = true;
    app.exit(1);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    return;
  }
  app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
    return;
  }

  showWindow();
});

app.on('browser-window-focus', () => {
  broadcastWindowActivity(true);
});

app.on('browser-window-blur', () => {
  broadcastWindowActivity(true);
});
