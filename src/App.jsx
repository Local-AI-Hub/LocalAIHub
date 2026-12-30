import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AiderPanel from './components/AiderPanel';
import CloudChatPanel from './components/CloudChatPanel';
import ConnectionsPanel from './components/ConnectionsPanel';
import HardwareGate from './components/HardwareGate';
import HomePanel from './components/HomePanel';
import KoboldCppSetupDialog from './components/KoboldCppSetupDialog';
import LibraryCard from './components/LibraryCard';
import ModelManager from './components/ModelManager';
import OllamaChatPanel from './components/OllamaChatPanel';
import ProviderCard from './components/ProviderCard';
import ResourceStrip from './components/ResourceStrip';
import SettingsPanel from './components/SettingsPanel';
import Sidebar from './components/Sidebar';
import StatisticsPanel from './components/StatisticsPanel';
import darktableCatalog from '../electron/shared/darktableCatalog.cjs';
import StoreCard from './components/StoreCard';
import PaginationControls, { clampPaginationPage, getPaginatedItems } from './components/PaginationControls';
import ToolUpdatesPanel from './components/ToolUpdatesPanel';
import WhisperPanel from './components/WhisperPanel';
import { formatBytes, formatUsage } from './lib/formatters';
import { capabilityIsInstalled, evaluateCompatibility, getInstallCapabilities, toolSearchText } from './lib/tool-ui';

const PipelineBuilderPanel = lazy(() => import('./components/PipelineBuilderPanel'));
const EditorWorkspace = lazy(() => import('./components/EditorWorkspace'));
const RecorderPanel = lazy(() => import('./components/RecorderPanel'));

const EMPTY_STATE = {
  appUpdate: {
    checkedAt: null,
    currentVersion: '0.49.0',
    installerUrlAvailable: false,
    latestVersion: '',
    message: 'Check GitHub Releases to see whether a newer version is available.',
    releaseUrlAvailable: false,
    status: 'unknown',
    updateAvailable: false,
  },
  appDataPath: '',
  appInstallPath: '',
  downloadedModelCount: 0,
  executablePath: '',
  firstLaunch: false,
  graphWorkflowPresets: [],
  promptStyles: [],
  hardware: null,
  logsPath: '',
  managedDataPath: '',
  manifests: [],
  manifestStatus: null,
  providerManifestStatus: null,
  providers: [],
  resources: null,
  settings: {
    checkForUpdatesOnLaunch: false,
    closeBehavior: 'exit',
    screenMode: 'windowed',
    homeChecklistDismissed: false,
    liveResourcePolling: false,
    moveDeletedPipelineOutputsToRecycleBin: true,
  },
  storage: null,
  toolUpdates: {
    availableCount: 0,
    entries: [],
    lastCheckedAt: null,
  },
  tools: [],
};

const FOCUSED_RESOURCE_REFRESH_INTERVAL_MS = 10000;
const UNFOCUSED_RESOURCE_REFRESH_INTERVAL_MS = 30000;
const DISK_RESOURCE_REFRESH_INTERVAL_MS = 60000;
const STATISTICS_CACHE_MS = 60000;
const CONTAINED_CONTENT_MAX_WIDTH_CLASS = 'max-w-[1760px]';
const CONTAINED_SHELL_PADDING_CLASS = 'px-5 pt-5 pb-2 lg:px-6';
const CONTAINED_SHELL_HEIGHT_CLASS = 'xl:h-[calc(100dvh-8px)] xl:max-h-[calc(100dvh-8px)] xl:min-h-0 xl:overflow-hidden';
const LIBRARY_PAGE_SIZE = 6;
const STORE_PAGE_SIZE = 6;
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'local-ai-hub.sidebar-collapsed.v1';

function getInitialSidebarCollapsed() {
  if (typeof window === 'undefined') {
    return false;
  }

  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function pluralizeLabel(count, singular) {
  return count === 1 ? singular : `${singular}s`;
}

function buildBlockedDiskMessage(subject, preflight) {
  if (!preflight?.mount) {
    return `${subject} needs more free disk space before Local AI Hub can continue.`;
  }

  return `${subject} needs ${formatBytes(preflight.requiredBytes)}, but only ${formatBytes(preflight.availableBytes)} is free on ${preflight.mount}. Clear space and try again.`;
}

function buildLowDiskConfirmationMessage(subject, preflight) {
  if (!preflight?.mount) {
    return `${subject} may leave the target drive very low on free space. Continue?`;
  }

  if (preflight?.sizeKnown) {
    return `${subject} needs about ${formatBytes(preflight.requiredBytes)}. Only ${formatBytes(preflight.availableBytes)} is free on ${preflight.mount}, so this would leave less than 10% free. Continue?`;
  }

  return `${subject} may leave ${preflight.mount} very low on free space, and Local AI Hub could not confirm the file size first. Continue?`;
}

function allInstallCapabilitiesInstalled(manifest, tool) {
  if (!Array.isArray(manifest?.installCapabilities) || !manifest.installCapabilities.length) {
    return Boolean(tool);
  }

  return getInstallCapabilities(manifest).every((capability) => capabilityIsInstalled(tool, capability.id));
}

function Toast({ toast, onDismiss }) {
  const toneClass =
    toast.tone === 'error'
      ? 'border-danger/40 bg-danger/10 text-rose-100'
      : 'border-signal/40 bg-signal/10 text-emerald-100';

  return (
    <div className={`pointer-events-auto max-w-md rounded-2xl border px-4 py-3 text-sm shadow-soft ${toneClass}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-3">
          <p className="leading-6">{toast.message}</p>
          {toast.actionLabel ? (
            <button className="ghost-button px-3 py-1.5 text-xs" onClick={() => toast.onAction?.()} type="button">
              {toast.actionLabel}
            </button>
          ) : null}
        </div>
        <button
          className="rounded-full border border-white/15 px-2 py-1 text-xs font-semibold text-white/80 transition hover:bg-white/10"
          onClick={() => onDismiss(toast.id)}
          type="button"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [appState, setAppState] = useState(EMPTY_STATE);
  const [isLoading, setIsLoading] = useState(true);
  const [busyMap, setBusyMap] = useState({});
  const [progressMap, setProgressMap] = useState({});
  const [launchProgressMap, setLaunchProgressMap] = useState({});
  const [updateProgressMap, setUpdateProgressMap] = useState({});
  const [toasts, setToasts] = useState([]);
  const [activeTab, commitActiveTab] = useState('home');
  const editorLeave=useRef(null);
  const [editorEntry, setEditorEntry] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(getInitialSidebarCollapsed);
  const [visitedTabs, setVisitedTabs] = useState(() => new Set(['home']));
  const [visitedActions, setVisitedActions] = useState(() => new Set());
  const [pipelineEntryTarget, setPipelineEntryTarget] = useState('');
  const unsavedPipelineRef = useRef(null);
  const [pipelineEntryRevision, setPipelineEntryRevision] = useState(0);
  const [settingsEntryTarget, setSettingsEntryTarget] = useState('');
  const [activePipelineRun, setActivePipelineRun] = useState(null);
  const [activeRecording, setActiveRecording] = useState(null);
  const [editorBins,setEditorBins]=useState({});
  const [storeSearch, setStoreSearch] = useState('');
  const [storeCategory, setStoreCategory] = useState('All categories');
  const [libraryPage, setLibraryPage] = useState(1);
  const [storePage, setStorePage] = useState(1);
  const [settingsToolId, setSettingsToolId] = useState(null);
  const [cleanupPreview, setCleanupPreview] = useState(null);
  const [storageDraft, setStorageDraft] = useState('');
  const [preferredInstallRootDraft, setPreferredInstallRootDraft] = useState('');
  const pendingStoreInstalls = useRef(new Set());
  const storeInstallHandler = useRef(null);
  const onStoreInstall = useCallback((toolId, capability) => storeInstallHandler.current(toolId, capability), []);
  const [storeInstallRootDraft, setStoreInstallRootDraft] = useState('');
  const [closeBehaviorDraft, setCloseBehaviorDraft] = useState('exit');
  const [liveResourcePollingDraft, setLiveResourcePollingDraft] = useState(false);
  const [pipelineOutputTrashDraft, setPipelineOutputTrashDraft] = useState(true);
  const [ollamaChatOpen, setOllamaChatOpen] = useState(false);
  const [ollamaModels, setOllamaModels] = useState([]);
  const [ollamaSelectedModel, setOllamaSelectedModel] = useState('');
  const [ollamaMessages, setOllamaMessages] = useState([]);
  const [ollamaDraft, setOllamaDraft] = useState('');
  const [ollamaNotice, setOllamaNotice] = useState('');
  const [ollamaModelsLoading, setOllamaModelsLoading] = useState(false);
  const [ollamaChatBusy, setOllamaChatBusy] = useState(false);
  const [whisperPanelOpen, setWhisperPanelOpen] = useState(false);
  const [whisperBusy, setWhisperBusy] = useState(false);
  const [whisperFilePath, setWhisperFilePath] = useState('');
  const [whisperModelName, setWhisperModelName] = useState('base');
  const [whisperTranscript, setWhisperTranscript] = useState('');
  const [whisperSegments, setWhisperSegments] = useState([]);
  const [whisperResultInfo, setWhisperResultInfo] = useState(null);
  const [whisperNotice, setWhisperNotice] = useState('');
  const [aiderPanelOpen, setAiderPanelOpen] = useState(false);
  const [koboldSetupOpen, setKoboldSetupOpen] = useState(false);
  const [koboldSetupLoading, setKoboldSetupLoading] = useState(false);
  const [koboldSetupSaving, setKoboldSetupSaving] = useState(false);
  const [koboldSetupData, setKoboldSetupData] = useState({
    candidates: [],
    launchSelection: null,
    launchSelectionStatus: null,
  });
  const [koboldSelectedModelPath, setKoboldSelectedModelPath] = useState('');
  const [koboldSetupNotice, setKoboldSetupNotice] = useState('');
  const [koboldAutoLaunchAfterSave, setKoboldAutoLaunchAfterSave] = useState(false);
  const [statisticsData, setStatisticsData] = useState(null);
  const [statisticsSectionStatus, setStatisticsSectionStatus] = useState({
    core: 'idle',
    storage: 'idle',
  });
  const [statisticsSectionErrors, setStatisticsSectionErrors] = useState({
    core: '',
    storage: '',
  });
  const [statisticsManualBusy, setStatisticsManualBusy] = useState(false);
  const statisticsSectionInFlightRef = useRef({
    core: null,
    storage: null,
  });
  const statisticsSectionLoadedAtRef = useRef({
    core: 0,
    storage: 0,
  });
  const statisticsSectionRequestIdRef = useRef({
    core: 0,
    storage: 0,
  });
  const cloudSessionRef = useRef(null);
  const [cloudChatProviderId, setCloudChatProviderId] = useState('');
  const [cloudModels, setCloudModels] = useState([]);
  const [cloudSelectedModel, setCloudSelectedModel] = useState('');
  const [cloudMessages, setCloudMessages] = useState([]);
  const [cloudDraft, setCloudDraft] = useState('');
  const [cloudNotice, setCloudNotice] = useState('');
  const [cloudModelsLoading, setCloudModelsLoading] = useState(false);
  const [cloudChatBusy, setCloudChatBusy] = useState(false);
  const [providerKeyDrafts, setProviderKeyDrafts] = useState({});
  const [toolUpdateToastCount, setToolUpdateToastCount] = useState(0);
  const [liveResources, setLiveResources] = useState(null);
  const [screenMode, setScreenMode] = useState('windowed');
  const [windowActivity, setWindowActivity] = useState({
    focused: true,
    visible: true,
  });
  const liveResourcesRef = useRef(null);
  const lastDiskRefreshAtRef = useRef(0);
  const editorReturn = useRef({tab:'home',target:''});
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const applyLiveResources = useCallback((nextResources, options = {}) => {
    if (!nextResources) {
      liveResourcesRef.current = null;
      setLiveResources(null);
      if (!options.preserveDisk) {
        lastDiskRefreshAtRef.current = 0;
      }
      return;
    }

    setLiveResources((current) => {
      const previousResources = current || liveResourcesRef.current;
      const mergedResources =
        options.preserveDisk && previousResources
          ? {
              ...nextResources,
              diskFreeBytes: previousResources.diskFreeBytes ?? null,
              diskMount: previousResources.diskMount ?? null,
              diskTotalBytes: previousResources.diskTotalBytes ?? null,
              diskUsePercent: previousResources.diskUsePercent ?? null,
              diskUsedBytes: previousResources.diskUsedBytes ?? null,
            }
          : nextResources;

      liveResourcesRef.current = mergedResources;
      if (!options.preserveDisk) {
        lastDiskRefreshAtRef.current = Date.now();
      }
      return mergedResources;
    });
  }, []);

  const applyStatePayload = useCallback(
    (payload) => {
      if (!payload?.hardware && !Array.isArray(payload?.tools)) {
        return;
      }

      setAppState(payload);
      if (Object.prototype.hasOwnProperty.call(payload, 'resources')) {
        applyLiveResources(payload.resources || null);
      }
    },
    [applyLiveResources],
  );

  const manifestMap = useMemo(
    () => Object.fromEntries((appState.manifests || []).map((manifest) => [manifest.id, manifest])),
    [appState.manifests],
  );

  const tools = useMemo(
    () =>
      (appState.tools || []).map((tool) => {
        const mergedTool = {
          ...manifestMap[tool.id],
          ...tool,
        };

        if (mergedTool.id === 'koboldcpp' && mergedTool.launchSelectionStatus?.required) {
          const launchSummary = mergedTool.launchSelectionStatus.ready
            ? `Current launch model: ${mergedTool.launchSelectionStatus.fileName}.`
            : mergedTool.launchSelectionStatus.incomplete
              ? `Saved launch model incomplete: ${mergedTool.launchSelectionStatus.fileName}.`
              : mergedTool.launchSelectionStatus.missing
                ? `Saved launch model missing: ${mergedTool.launchSelectionStatus.fileName}.`
                : 'Choose a GGUF model in Local AI Hub before first launch.';
          return {
            ...mergedTool,
            description: `${manifestMap[tool.id]?.description || mergedTool.description || ''} ${launchSummary}`.trim(),
          };
        }

        return mergedTool;
      }),
    [appState.tools, manifestMap],
  );

  const toolMap = useMemo(() => Object.fromEntries(tools.map((tool) => [tool.id, tool])), [tools]);
  const ollamaTool = toolMap.ollama || null;
  const whisperTool = toolMap.whisper || null;
  const aiderTool = toolMap.aider || null;
  const koboldTool = toolMap.koboldcpp || null;
  const providers = useMemo(() => appState.providers || [], [appState.providers]);
  const providerMap = useMemo(() => Object.fromEntries(providers.map((provider) => [provider.id, provider])), [providers]);
  const connectedProviders = useMemo(() => providers.filter((provider) => provider.isConnected), [providers]);
  const toolUpdateSummary = useMemo(
    () =>
      appState.toolUpdates || {
        availableCount: 0,
        entries: [],
        lastCheckedAt: null,
      },
    [appState.toolUpdates],
  );
  const toolUpdateMap = useMemo(
    () => Object.fromEntries((toolUpdateSummary.entries || []).map((entry) => [entry.toolId, entry])),
    [toolUpdateSummary.entries],
  );
  const activeCloudProvider = cloudChatProviderId ? providerMap[cloudChatProviderId] || null : null;
  const currentResources = liveResources || appState.resources;
  const pipelineRunStatus = ['running', 'paused'].includes(activePipelineRun?.status) ? (activePipelineRun.status === 'paused' ? 'Paused' : 'Running') : '';
  const modelManagerCount = Number(appState.downloadedModelCount || 0);
  const catalog=useMemo(()=>darktableCatalog.catalog(tools,appState.manifests||[],editorBins.darktable,editorBins.audacity,editorBins.blender,editorBins.humanoit,editorBins.godot),
    [tools,appState.manifests,editorBins]);
  const libraryItems = useMemo(
    () => [
      ...connectedProviders.map((provider) => ({ id: `provider:${provider.id}`, provider, type: 'provider' })),
      ...catalog.library.map((tool) => ({ id: `tool:${tool.id}`, tool, type: 'tool' })),
    ].sort((a,b)=>darktableCatalog.byName(a.tool||a.provider,b.tool||b.provider)),
    [connectedProviders, catalog.library],
  );
  const libraryCount = libraryItems.length;
  const libraryTotalPages = Math.max(1, Math.ceil(libraryItems.length / LIBRARY_PAGE_SIZE));
  const currentLibraryPage = clampPaginationPage(libraryPage, libraryTotalPages);
  const pagedLibraryItems = useMemo(
    () => getPaginatedItems(libraryItems, currentLibraryPage, LIBRARY_PAGE_SIZE),
    [currentLibraryPage, libraryItems],
  );

  const availableStoreTools = useMemo(() => {
    return catalog.store.filter((manifest) => !allInstallCapabilitiesInstalled(manifest, toolMap[manifest.id]));
  }, [catalog.store, toolMap]);

  const storeCategories = useMemo(() => {
    const values = [...new Set(availableStoreTools.map((manifest) => manifest.category).filter(Boolean))];
    return ['All categories', ...values.sort((left, right) => left.localeCompare(right))];
  }, [availableStoreTools]);

  useEffect(() => {
    if (!storeCategories.includes(storeCategory)) {
      setStoreCategory('All categories');
    }
  }, [storeCategories, storeCategory]);

  const storeTools = useMemo(() => {
    return availableStoreTools.filter((manifest) => {
      if (storeCategory !== 'All categories' && manifest.category !== storeCategory) {
        return false;
      }

      if (storeSearch.trim() && !toolSearchText(manifest).includes(storeSearch.trim().toLowerCase())) {
        return false;
      }

      return true;
    });
  }, [availableStoreTools, storeCategory, storeSearch]);
  const storeTotalPages = Math.max(1, Math.ceil(storeTools.length / STORE_PAGE_SIZE));
  const currentStorePage = clampPaginationPage(storePage, storeTotalPages);
  const pagedStoreTools = useMemo(
    () => getPaginatedItems(storeTools, currentStorePage, STORE_PAGE_SIZE),
    [currentStorePage, storeTools],
  );

  const runningCount = useMemo(() => tools.filter((tool) => tool.status === 'running').length, [tools]);
  const runningUsageLabel = useMemo(
    () => formatUsage(currentResources?.vramUsedMb, currentResources?.vramTotalMb),
    [currentResources?.vramTotalMb, currentResources?.vramUsedMb],
  );
  const migratableToolIds = useMemo(() => {
    const migration = appState.storage?.legacyMigration;
    if (!migration?.available || migration.dismissed) {
      return new Set();
    }

    const toolEntries = migration.categories?.find((category) => category.id === 'tools')?.entries || [];
    return new Set(toolEntries.map((entry) => entry.toolId).filter(Boolean));
  }, [appState.storage?.legacyMigration]);
  const savedPreferredInstallRoot = appState.storage?.preferredInstallRoot || appState.storage?.managedRoot || '';
  const effectiveStoreInstallRoot = String(storeInstallRootDraft || savedPreferredInstallRoot || '').trim();

  useEffect(() => {
    setVisitedTabs((current) => new Set([...current, activeTab]));
  }, [activeTab]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(sidebarCollapsed));
    } catch {
      // Keep collapse available for this session when local storage is unavailable.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    setLibraryPage((page) => clampPaginationPage(page, libraryTotalPages));
  }, [libraryTotalPages]);

  useEffect(() => {
    setStorePage(1);
  }, [storeCategory, storeSearch]);

  useEffect(() => {
    setStorePage((page) => clampPaginationPage(page, storeTotalPages));
  }, [storeTotalPages]);

  function dismissToast(id) {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }

  function setActiveTab(tab){
    if(tab!=='editors'&&editorLeave.current){editorLeave.current(()=>commitActiveTab(tab));return;}
    commitActiveTab(tab);
  }

  function navigateToTab(tab, target = '') {
    if (tab === 'editors' && activeTab !== 'editors') {
      setEditorEntry(['photoEditor', 'sceneEditor', 'studio'].includes(target) ? { type: target } : null);
      editorReturn.current = { tab: activeTab, target: '' };
    }
    setPipelineEntryTarget(tab === 'pipelines' ? target : '');
    if (tab === 'pipelines') {
      setPipelineEntryRevision((current) => current + 1);
    }
    setSettingsEntryTarget(tab === 'settings' ? target : '');
    if (target) {
      setVisitedActions((current) => new Set([...current, target]));
    }
    setActiveTab(tab);
  }

  async function dismissHomeChecklist() {
    setAppState((current) => ({
      ...current,
      settings: { ...current.settings, homeChecklistDismissed: true },
    }));
    try {
      const result = await window.localAIHub.saveHomeChecklistDismissed(true);
      if (!result?.ok) {
        throw new Error(result?.message || 'Local AI Hub could not save that checklist preference.');
      }
    } catch (error) {
      setAppState((current) => ({
        ...current,
        settings: { ...current.settings, homeChecklistDismissed: false },
      }));
      pushToast(error?.message || 'Local AI Hub could not save that checklist preference.', 'error');
    }
  }

  function clearProgress(toolId, completedProgress = null) {
    if (!toolId) {
      return;
    }

    setProgressMap((current) => {
      if (completedProgress && current[toolId] !== completedProgress) return current;
      const next = { ...current };
      delete next[toolId];
      return next;
    });
  }

  function clearLaunchProgress(toolId) {
    if (!toolId) {
      return;
    }

    setLaunchProgressMap((current) => {
      const next = { ...current };
      delete next[toolId];
      return next;
    });
  }

  function clearUpdateProgress(toolId) {
    if (!toolId) {
      return;
    }

    setUpdateProgressMap((current) => {
      const next = { ...current };
      delete next[toolId];
      return next;
    });
  }

  function resetCloudChat() {
    cloudSessionRef.current = null;
    setCloudChatProviderId('');
    setCloudModels([]);
    setCloudSelectedModel('');
    setCloudMessages([]);
    setCloudDraft('');
    setCloudNotice('');
    setCloudModelsLoading(false);
    setCloudChatBusy(false);
  }

  function getPreferredKoboldCandidatePath(setup = {}) {
    if (setup.launchSelectionStatus?.ready && setup.launchSelection?.filePath) {
      return setup.launchSelection.filePath;
    }

    return setup.candidates?.find((candidate) => candidate.launchReady)?.filePath || '';
  }

  function applyKoboldSetupState(setup = {}) {
    setKoboldSetupData(setup);
    setKoboldSelectedModelPath(getPreferredKoboldCandidatePath(setup));
  }

  function getKoboldSetupNoticeFromStatus(status) {
    if (status?.incomplete) {
      return 'The saved GGUF is only part of a split model. Choose a complete GGUF or re-download the full split set before launching KoboldCpp.';
    }

    if (status?.missing) {
      return 'The saved GGUF file is missing. Choose another model to launch KoboldCpp.';
    }

    return 'Choose a GGUF model before launching KoboldCpp for the first time.';
  }

  async function loadKoboldSetupState(toolId = 'koboldcpp', options = {}) {
    if (options.setup && typeof options.setup === 'object') {
      applyKoboldSetupState(options.setup);
      return options.setup;
    }

    setKoboldSetupLoading(true);
    try {
      const result = await window.localAIHub.getKoboldCppSetup({ toolId }).catch(() => null);
      if (!result?.ok) {
        pushToast(result?.message || 'Local AI Hub could not load KoboldCpp setup.', 'error');
        return null;
      }

      const setup = result.data || {};
      applyKoboldSetupState(setup);
      return setup;
    } finally {
      setKoboldSetupLoading(false);
    }
  }

  async function openKoboldSetup(options = {}) {
    if (!koboldTool) {
      pushToast('Install or detect KoboldCpp before opening its model setup.', 'error');
      return;
    }

    setKoboldSetupNotice(options.notice || '');
    setKoboldAutoLaunchAfterSave(Boolean(options.autoLaunch));
    setKoboldSetupOpen(true);
    await loadKoboldSetupState(options.toolId || koboldTool.id, {
      setup: options.setup,
    });
  }

  function closeKoboldSetup() {
    if (koboldSetupSaving) {
      return;
    }

    setKoboldSetupOpen(false);
    setKoboldAutoLaunchAfterSave(false);
    setKoboldSetupNotice('');
  }

  async function pickKoboldModelFile() {
    const result = await window.localAIHub.pickKoboldCppModel({
      toolId: 'koboldcpp',
      currentPath: koboldSelectedModelPath || koboldSetupData.launchSelection?.filePath || '',
    });
    if (!result?.ok) {
      pushToast(result?.message || 'Local AI Hub could not open the KoboldCpp model picker.', 'error');
      return;
    }

    if (!result.data?.canceled && result.data?.filePath) {
      setKoboldSelectedModelPath(result.data.filePath);
      setKoboldSetupNotice('Local AI Hub will save this GGUF file and reuse it for future launches.');
    }
  }

  async function saveKoboldSetup() {
    if (!koboldSelectedModelPath) {
      pushToast('Choose a GGUF model file before saving KoboldCpp setup.', 'error');
      return;
    }

    setKoboldSetupSaving(true);
    try {
      const result = await window.localAIHub.saveKoboldCppSetup({
        toolId: 'koboldcpp',
        modelPath: koboldSelectedModelPath,
      });
      applyStateResponse(result);
      const setup = result.data?.setup || null;
      if (setup) {
        setKoboldSetupData(setup);
        setKoboldSelectedModelPath(getPreferredKoboldCandidatePath(setup) || koboldSelectedModelPath);
      }

      if (koboldAutoLaunchAfterSave) {
        setKoboldSetupOpen(false);
        setKoboldAutoLaunchAfterSave(false);
        setKoboldSetupNotice('');
        await launchLibraryTool('koboldcpp', { skipKoboldSetup: true });
      } else {
        setKoboldSetupNotice('KoboldCpp is ready to launch with this GGUF file.');
      }
    } catch (error) {
      pushToast(error.message || 'Local AI Hub could not save KoboldCpp setup.', 'error');
    } finally {
      setKoboldSetupSaving(false);
    }
  }

  async function launchLibraryTool(toolId, options = {}) {
    const tool = toolMap[toolId] || null;
    if (!tool) {
      pushToast('Local AI Hub could not find that installed tool.', 'error');
      return false;
    }

    if (toolId === 'koboldcpp' && options.launchMode !== 'desktop' && !options.skipKoboldSetup) {
      const liveSetupResult = await window.localAIHub.getKoboldCppSetup({ toolId }).catch(() => null);
      if (!liveSetupResult?.ok) {
        pushToast(liveSetupResult?.message || 'Local AI Hub could not load KoboldCpp setup.', 'error');
        return false;
      }

      const liveSetup = liveSetupResult.data || {};
      const launchStatus = liveSetup.launchSelectionStatus || null;
      if (!launchStatus?.ready) {
        await openKoboldSetup({
          autoLaunch: true,
          notice: getKoboldSetupNoticeFromStatus(launchStatus),
          setup: liveSetup,
        });
        return false;
      }
    }

    return runAction(`launch:${toolId}`, () =>
      window.localAIHub.launchTool(
        options.launchMode ? { toolId, launchMode: options.launchMode } : toolId,
      ),
    );
  }

  const launchLibraryToolRef = useRef(launchLibraryTool);
  launchLibraryToolRef.current = launchLibraryTool;

  function toggleLibraryToolSettings(toolId) {
    setSettingsToolId((current) => (current === toolId ? null : toolId));
  }

  function toolIdFromActionKey(key) {
    if (!key || !key.includes(':')) {
      return null;
    }

    return key.split(':')[1] || null;
  }

  function pushToast(message, tone = 'success', options = {}) {
    const id = options.id || `${Date.now()}-${Math.random()}`;
    setToasts((current) => {
      const nextToast = {
        id,
        message,
        tone,
        actionLabel: options.actionLabel,
        onAction: options.onAction,
        persistent: Boolean(options.persistent),
        tag: options.tag || null,
      };

      const filtered = options.tag ? current.filter((toast) => toast.tag !== options.tag) : current;
      return [...filtered, nextToast];
    });

    if (tone === 'error' || options.persistent || options.actionLabel) {
      return;
    }

    window.setTimeout(() => {
      dismissToast(id);
    }, 6000);
  }

  function openEmbeddedToolUi(toolId) {
    if (toolMap[toolId]?.interfaceMode === 'pipeline-only') {
      navigateToTab('pipelines', 'build');
      return;
    }
    setActiveTab('library');
    resetCloudChat();

    if (toolId === 'ollama') {
      setAiderPanelOpen(false);
      setWhisperPanelOpen(false);
      setOllamaChatOpen(true);
      setOllamaMessages((current) =>
        current.length
          ? current
          : [
              {
                role: 'assistant',
                content: 'Ollama is ready. Choose a local model and start chatting.',
              },
            ],
      );
      return;
    }

    if (toolId === 'whisper') {
      setAiderPanelOpen(false);
      setOllamaChatOpen(false);
      setWhisperPanelOpen(true);
      setWhisperNotice((current) => current || 'Choose an audio file and start transcription.');
      return;
    }

    if (toolId === 'aider') {
      setOllamaChatOpen(false);
      setWhisperPanelOpen(false);
      setAiderPanelOpen(true);
    }
  }

  async function loadOllamaModels(options = {}) {
    if (!ollamaTool) {
      return;
    }

    setOllamaModelsLoading(true);
    const result = await window.localAIHub.listOllamaModels().catch(() => null);

    if (!result?.ok) {
      const message = result?.message || 'Local AI Hub could not load your local Ollama models.';
      setOllamaNotice(message);
      setOllamaModels([]);
      setOllamaSelectedModel('');
      if (!options.silent) {
        pushToast(message, 'error');
      }
      setOllamaModelsLoading(false);
      return;
    }

    const models = result.data?.models || [];
    setOllamaModels(models);
    setOllamaSelectedModel((current) =>
      current && models.some((model) => model.name === current) ? current : models[0]?.name || '',
    );
    setOllamaNotice(
      models.length
        ? `Connected to ${result.data?.baseUrl || ollamaTool.launchUrl || 'http://127.0.0.1:11434'}.`
        : 'Ollama is running, but no local models are installed yet. Pull a model with "ollama pull <model>" and then refresh models.',
    );
    setOllamaModelsLoading(false);
  }

  async function sendOllamaMessage() {
    const trimmedDraft = ollamaDraft.trim();
    if (!trimmedDraft) {
      return;
    }

    if (!ollamaSelectedModel) {
      pushToast('Choose an Ollama model before sending a message.', 'error');
      return;
    }

    const userMessage = {
      role: 'user',
      content: trimmedDraft,
    };

    const nextMessages = [...ollamaMessages, userMessage];
    setOllamaMessages(nextMessages);
    setOllamaDraft('');
    setOllamaChatBusy(true);

    const result = await window.localAIHub.chatWithOllama({
      model: ollamaSelectedModel,
      messages: nextMessages,
    }).catch(() => null);

    if (!result?.ok) {
      const message = result?.message || 'Local AI Hub could not get a reply from Ollama.';
      pushToast(message, 'error');
      setOllamaMessages((current) => [...current, { role: 'assistant', content: message }]);
      setOllamaChatBusy(false);
      return;
    }

    setOllamaMessages((current) => [
      ...current,
      result.data?.message || { role: 'assistant', content: 'Ollama returned an empty reply.' },
    ]);
    setOllamaNotice(`Connected to ${ollamaTool?.launchUrl || 'http://127.0.0.1:11434'}.`);
    setOllamaChatBusy(false);
  }

  async function chooseWhisperAudioFile() {
    const result = await window.localAIHub.pickWhisperAudioFile().catch(() => null);
    if (!result?.ok) {
      pushToast(result?.message || 'Local AI Hub could not open the audio picker.', 'error');
      return;
    }

    if (!result.data?.canceled && result.data?.filePath) {
      setWhisperFilePath(result.data.filePath);
      setWhisperTranscript('');
      setWhisperSegments([]);
      setWhisperResultInfo(null);
      setWhisperNotice(`Ready to transcribe ${result.data.filePath.split(/[\\/]/).pop()}.`);
    }
  }

  async function transcribeWhisperAudio() {
    if (!whisperFilePath) {
      pushToast('Choose an audio file before starting transcription.', 'error');
      return;
    }

    setWhisperBusy(true);
    const result = await window.localAIHub.transcribeWithWhisper({
      audioPath: whisperFilePath,
      model: whisperModelName,
    }).catch(() => null);

    if (!result?.ok) {
      const message = result?.message || 'Local AI Hub could not transcribe that audio file.';
      setWhisperNotice(message);
      pushToast(message, 'error');
      setWhisperBusy(false);
      return;
    }

    setWhisperTranscript(result.data?.text || '');
    setWhisperSegments(result.data?.segments || []);
    setWhisperResultInfo({
      computeType: result.data?.computeType || '',
      device: result.data?.device || '',
      durationSeconds: result.data?.durationSeconds || 0,
      language: result.data?.language || '',
      model: result.data?.model || whisperModelName,
      segmentCount: Array.isArray(result.data?.segments) ? result.data.segments.length : 0,
    });
    const completionMessage = result.data?.language
      ? `Transcription finished. Detected language: ${result.data.language}.`
      : 'Transcription finished.';
    setWhisperNotice(
      result.data?.runtimeNote
        ? `${completionMessage} ${result.data.runtimeNote}`
        : completionMessage,
    );
    pushToast('Whisper finished transcribing the selected file.', 'success');
    setWhisperBusy(false);
  }
  function logStatisticsCacheEvent(message, context = {}) {
    window.localAIHub.logRendererEvent({
      level: 'info',
      message,
      source: 'statistics',
      context,
    }).catch(() => null);
  }
  function mergeStatisticsSection(payload) {
    setStatisticsData((current) => {
      const next = {
        ...(current || {}),
        ...(payload || {}),
        generatedAt: payload?.generatedAt || current?.generatedAt || new Date().toISOString(),
      };

      if (current?.totalDiskUsage || payload?.totalDiskUsage) {
        next.totalDiskUsage = {
          ...(current?.totalDiskUsage || {}),
          ...(payload?.totalDiskUsage || {}),
        };
        if (payload?.totalDiskUsage?.localAIHubBytes === null && typeof current?.totalDiskUsage?.localAIHubBytes === 'number') {
          next.totalDiskUsage.localAIHubBytes = current.totalDiskUsage.localAIHubBytes;
        }
      }

      if (current?.sectionFreshness || payload?.sectionFreshness) {
        next.sectionFreshness = {
          ...(current?.sectionFreshness || {}),
          ...(payload?.sectionFreshness || {}),
        };
      }

      return next;
    });
  }

  function cancelStatisticsSection(section) {
    statisticsSectionRequestIdRef.current = {
      ...statisticsSectionRequestIdRef.current,
      [section]: Number(statisticsSectionRequestIdRef.current[section] || 0) + 1,
    };
    const ipcRequestId = statisticsSectionInFlightRef.current[section];
    statisticsSectionInFlightRef.current = {
      ...statisticsSectionInFlightRef.current,
      [section]: null,
    };
    if (ipcRequestId) {
      window.localAIHub.cancelStatisticsRequest(ipcRequestId).catch(() => null);
    }
  }

  function cancelStatisticsLoads() {
    cancelStatisticsSection('core');
    cancelStatisticsSection('storage');
    setStatisticsSectionStatus((current) => ({
      ...current,
      core: current.core === 'loading' ? 'idle' : current.core,
      storage: current.storage === 'loading' ? 'idle' : current.storage,
    }));
    setStatisticsManualBusy(false);
  }

  async function loadStatisticsSection(section, options = {}) {
    const manual = Boolean(options.manual);
    const silent = Boolean(options.silent);
    const loadedAt = statisticsSectionLoadedAtRef.current[section] || 0;
    const hasFreshSection = section !== 'storage' && loadedAt && Date.now() - loadedAt < STATISTICS_CACHE_MS;

    if (!manual && hasFreshSection) {
      logStatisticsCacheEvent('Statistics section cache hit.', {
        section,
        ageMs: Date.now() - loadedAt,
        cacheMs: STATISTICS_CACHE_MS,
      });
      return true;
    }

    logStatisticsCacheEvent('Statistics section cache miss.', {
      section,
      manual,
      ageMs: loadedAt ? Date.now() - loadedAt : null,
      cacheMs: STATISTICS_CACHE_MS,
    });

    if (statisticsSectionInFlightRef.current[section]) {
      logStatisticsCacheEvent('Statistics section in-flight request reused.', { section, manual });
      return false;
    }

    statisticsSectionLoadedAtRef.current[section] = 0;
    const requestGeneration = Number(statisticsSectionRequestIdRef.current[section] || 0) + 1;
    statisticsSectionRequestIdRef.current = {
      ...statisticsSectionRequestIdRef.current,
      [section]: requestGeneration,
    };
    const ipcRequestId = `statistics-${section}-${Date.now()}-${requestGeneration}`;
    statisticsSectionInFlightRef.current = {
      ...statisticsSectionInFlightRef.current,
      [section]: ipcRequestId,
    };
    setStatisticsSectionStatus((current) => ({
      ...current,
      [section]: 'loading',
    }));
    setStatisticsSectionErrors((current) => ({
      ...current,
      [section]: '',
    }));

    const requestIsCurrent = () => (
      activeTabRef.current === 'statistics'
      && statisticsSectionRequestIdRef.current[section] === requestGeneration
      && statisticsSectionInFlightRef.current[section] === ipcRequestId
    );

    try {
      const request = section === 'storage' ? window.localAIHub.getStatisticsStorage : window.localAIHub.getStatisticsCore;
      const requestPayload = {
        requestId: ipcRequestId,
        ...(section === 'storage' ? { forceRefresh: manual } : {}),
      };
      const result = await request(requestPayload);
      if (!requestIsCurrent()) {
        return false;
      }
      if (result?.canceled) {
        setStatisticsSectionStatus((current) => ({
          ...current,
          [section]: 'idle',
        }));
        return false;
      }
      if (!result?.ok) {
        const fallback = section === 'storage'
          ? 'Local AI Hub could not load storage statistics right now.'
          : 'Local AI Hub could not load the main statistics right now.';
        const message = result?.message || fallback;
        setStatisticsSectionStatus((current) => ({
          ...current,
          [section]: 'error',
        }));
        setStatisticsSectionErrors((current) => ({
          ...current,
          [section]: message,
        }));
        if (!silent) {
          pushToast(message, 'error');
        }
        return false;
      }

      mergeStatisticsSection(result.data);
      statisticsSectionLoadedAtRef.current = {
        ...statisticsSectionLoadedAtRef.current,
        [section]: Date.now(),
      };
      setStatisticsSectionStatus((current) => ({
        ...current,
        [section]: 'ready',
      }));
      setStatisticsSectionErrors((current) => ({
        ...current,
        [section]: '',
      }));
      return true;
    } catch (error) {
      if (!requestIsCurrent() || error?.name === 'AbortError') {
        return false;
      }
      const fallback = section === 'storage'
        ? 'Local AI Hub could not load storage statistics right now.'
        : 'Local AI Hub could not load the main statistics right now.';
      const message = error?.message || fallback;
      setStatisticsSectionStatus((current) => ({
        ...current,
        [section]: 'error',
      }));
      setStatisticsSectionErrors((current) => ({
        ...current,
        [section]: message,
      }));
      if (!silent) {
        pushToast(message, 'error');
      }
      return false;
    } finally {
      if (statisticsSectionInFlightRef.current[section] === ipcRequestId) {
        statisticsSectionInFlightRef.current = {
          ...statisticsSectionInFlightRef.current,
          [section]: null,
        };
      }
    }
  }

  async function loadStatistics(options = {}) {
    const manual = Boolean(options.manual);
    const silent = Boolean(options.silent);

    if (activeTabRef.current !== 'statistics') {
      return false;
    }

    if (manual) {
      setStatisticsManualBusy(true);
    }

    try {
      const results = await Promise.allSettled([
        loadStatisticsSection('core', { manual, silent }),
        loadStatisticsSection('storage', { manual, silent }),
      ]);
      return results.some((result) => result.status === 'fulfilled' && result.value);
    } finally {
      if (manual && activeTabRef.current === 'statistics') {
        setStatisticsManualBusy(false);
      }
    }
  }
  function changeProviderDraft(providerId, value) {
    setProviderKeyDrafts((current) => ({
      ...current,
      [providerId]: value,
    }));
  }

  async function saveProviderKey(providerId) {
    const apiKey = String(providerKeyDrafts[providerId] || '').trim();
    if (!apiKey) {
      pushToast('Paste an API key before saving this connection.', 'error');
      return;
    }

    const saved = await runAction(`provider-save:${providerId}`, () =>
      window.localAIHub.saveProviderKey({ providerId, apiKey }),
    );
    if (saved) {
      setProviderKeyDrafts((current) => ({
        ...current,
        [providerId]: '',
      }));
    }
  }

  async function testProvider(providerId) {
    markBusy(`provider-test:${providerId}`, true);
    try {
      const result = await window.localAIHub.testProviderConnection(providerId);
      applyStateResponse(result);
      if (cloudSessionRef.current?.providerId === providerId) {
        await loadCloudModels({ providerId, silent: true });
      }
    } catch (error) {
      pushToast(error.message || 'Local AI Hub could not test that cloud provider connection.', 'error');
    } finally {
      markBusy(`provider-test:${providerId}`, false);
    }
  }

  async function disconnectProviderConnection(providerId) {
    const disconnected = await runAction(`provider-disconnect:${providerId}`, () =>
      window.localAIHub.disconnectProvider(providerId),
    );
    if (disconnected && cloudSessionRef.current?.providerId === providerId) {
      resetCloudChat();
    }
  }

  async function loadCloudModels(options = {}) {
    const providerId = options.providerId || cloudChatProviderId;
    const session = cloudSessionRef.current;
    if (!session || session.providerId !== providerId || session.loadingModels) {
      return;
    }

    session.loadingModels = true;
    setCloudModelsLoading(true);
    try {
      const result = await window.localAIHub.listProviderModels(providerId);
      if (session !== cloudSessionRef.current) return;
      if (!result?.ok) throw new Error(result?.message || 'Local AI Hub could not load models for that cloud provider.');
      setCloudModels(result.data?.models || []);
      setCloudSelectedModel(result.data?.retirement?.retired ? '' : result.data?.selectedModel || result.data?.models?.[0]?.id || '');
      setCloudNotice(result.data?.notice || `Connected to ${providerMap[providerId]?.name || 'this provider'}.`);
    } catch (error) {
      if (session !== cloudSessionRef.current) return;
      setCloudNotice(error.message);
      setCloudModels([]);
      setCloudSelectedModel('');
      if (!options.silent) pushToast(error.message, 'error');
    } finally {
      session.loadingModels = false;
      if (session === cloudSessionRef.current) setCloudModelsLoading(false);
    }
  }

  async function openCloudProviderChat(providerId) {
    setActiveTab('library');
    setOllamaChatOpen(false);
    setWhisperPanelOpen(false);
    setAiderPanelOpen(false);
    if (cloudSessionRef.current?.providerId === providerId) return;
    resetCloudChat();
    cloudSessionRef.current = { providerId };
    setCloudChatProviderId(providerId);
    setCloudDraft('');
    setCloudMessages([
      {
        role: 'assistant',
        content: `This conversation is processed by ${providerMap[providerId]?.name || 'this provider'} and leaves your machine.`,
      },
    ]);
    await loadCloudModels({ providerId, silent: false });
  }

  async function sendCloudMessage() {
    const trimmedDraft = cloudDraft.trim();
    const session = cloudSessionRef.current;
    if (!trimmedDraft || !session || session.providerId !== cloudChatProviderId || session.sending || session.loadingModels) {
      return;
    }

    if (!cloudSelectedModel) {
      pushToast('Choose a cloud model before sending a message.', 'error');
      return;
    }

    const userMessage = {
      role: 'user',
      content: trimmedDraft,
    };
    const nextMessages = [...cloudMessages, userMessage];
    setCloudMessages(nextMessages);
    setCloudDraft('');
    session.sending = true;
    setCloudChatBusy(true);
    try {
      const result = await window.localAIHub.chatWithProvider({
        providerId: cloudChatProviderId,
        model: cloudSelectedModel,
        messages: nextMessages,
      });
      if (session !== cloudSessionRef.current) return;
      if (!result?.ok) throw new Error(result?.message || 'Local AI Hub could not send that cloud provider message.');
      setCloudMessages((current) => [
        ...current,
        result.data?.message || { role: 'assistant', content: 'The provider returned an empty reply.' },
      ]);
      setCloudNotice(`Connected to ${providerMap[cloudChatProviderId]?.name || 'this provider'}.`);
    } catch (error) {
      if (session !== cloudSessionRef.current) return;
      pushToast(error.message, 'error');
      setCloudNotice(error.message);
    } finally {
      session.sending = false;
      if (session === cloudSessionRef.current) setCloudChatBusy(false);
    }
  }

  function patchToolState(payload) {
    if (!payload?.toolId) {
      return;
    }

    setAppState((current) => ({
      ...current,
      tools: (current.tools || []).map((tool) =>
        tool.id === payload.toolId
          ? {
              ...tool,
              ...(payload.status ? { status: payload.status } : {}),
              ...(Object.prototype.hasOwnProperty.call(payload, 'lastError') ? { lastError: payload.lastError } : {}),
              ...(Object.prototype.hasOwnProperty.call(payload, 'lastRepairMessage') ? { lastRepairMessage: payload.lastRepairMessage } : {}),
            }
          : tool,
      ),
    }));
  }

  async function stopUpdateWait(toolId) {
    try {
      await window.localAIHub.cancelToolUpdate({ toolId });
    } catch (error) {
      pushToast(error.message || 'Could not stop waiting for setup.', 'error');
    }
  }

  async function updateLibraryTool(toolId) {
    await runAction(`update:${toolId}`, () => window.localAIHub.updateTool({ toolId }));
  }

  async function uninstallLibraryTool(tool, capability = null) {
    if (!tool?.id) {
      return;
    }

    const capabilityId = capability ? String(capability).trim().toLowerCase() : null;
    if (!capabilityId && tool.installedCapabilities?.webui && tool.installedCapabilities?.desktop) {
      pushToast(`${tool.name} has both WebUI and Desktop App installed. Open settings and choose Uninstall WebUI or Uninstall Desktop App so Local AI Hub can preserve the other capability.`, 'error');
      return;
    }

    const uninstallKind = tool.actionSemantics?.uninstallKind
      || (tool.lifecycleMode === 'managed'
        ? 'uninstall'
        : tool.lifecycleMode === 'official-installer' && tool.installedByLocalAIHub
          ? 'official-uninstall'
          : 'remove-from-library');
    const capabilityLabel = capabilityId === 'desktop' ? 'Desktop App' : capabilityId === 'webui' ? 'WebUI' : null;
    const confirmationMessage = capabilityLabel
      ? capabilityId === 'desktop'
        ? `Uninstall the ${tool.name} Desktop App? Local AI Hub will only continue if it can avoid touching the WebUI install.`
        : `Uninstall the ${tool.name} WebUI? Local AI Hub will only continue if it can avoid touching the Desktop App install.`
      : uninstallKind === 'uninstall'
        ? `Uninstall ${tool.name} from Local AI Hub? This will delete the Local AI Hub-managed files from ${tool.installDir} and move it back to Store.`
        : uninstallKind === 'official-uninstall'
          ? `Uninstall ${tool.name}? Local AI Hub will run the official Windows uninstaller for this copy, wait for Apps & Features to stop reporting it, and only then move it out of Library. If Windows uninstall data is missing, Local AI Hub will only remove the files and shortcuts it still owns and clear stale Apps & Features data it can verify.`
          : `Remove ${tool.name} from Local AI Hub? Its files will stay on this PC because Local AI Hub does not own this install location.`;

    if (!window.confirm(confirmationMessage)) {
      return;
    }

    const busyKey = capabilityId ? `uninstall:${tool.id}:${capabilityId}` : `uninstall:${tool.id}`;
    const removed = await runAction(busyKey, () => window.localAIHub.uninstallTool({ toolId: tool.id, capability: capabilityId }));
    if (removed) setSettingsToolId((current) => current === tool.id ? null : current);
  }
  async function chooseFolderIntoDraft(busyKey, applyDraft, errorMessage) {
    markBusy(busyKey, true);
    try {
      const result = await window.localAIHub.pickStorageFolder();
      if (!result?.ok) {
        pushToast(result?.message || errorMessage, 'error');
        return;
      }

      if (!result.data?.canceled && result.data?.folderPath) {
        applyDraft(result.data.folderPath);
      }
    } catch {
      pushToast(errorMessage, 'error');
    } finally {
      markBusy(busyKey, false);
    }
  }

  async function chooseStorageFolder() {
    await chooseFolderIntoDraft(
      'settings:pick-folder',
      setStorageDraft,
      'Local AI Hub could not open the storage folder picker.',
    );
  }

  async function choosePreferredInstallFolder() {
    await chooseFolderIntoDraft(
      'settings:pick-preferred-install-folder',
      setPreferredInstallRootDraft,
      'Local AI Hub could not open the default install folder picker.',
    );
  }

  async function chooseStoreInstallFolder() {
    await chooseFolderIntoDraft(
      'store:pick-install-folder',
      setStoreInstallRootDraft,
      'Local AI Hub could not open the install folder picker.',
    );
  }

  async function saveStorageLocation(options = {}) {
    const targetPath = String(options.targetPath || storageDraft || '').trim();
    if (!targetPath) {
      pushToast('Choose a storage folder before saving the new location.', 'error');
      return;
    }

    let migrateExistingData = false;
    const migrationSourceRoot = options.migrationSourceRoot || null;
    if (!migrationSourceRoot && appState.managedDataPath && targetPath !== appState.managedDataPath) {
      migrateExistingData = window.confirm(
        `Move your existing managed Local AI Hub files from ${appState.managedDataPath} into ${targetPath} now? Click OK to move them, or Cancel to keep the current files where they are and use the new folder for future installs.`,
      );
    }

    const saved = await runAction('settings:save-storage', () =>
      window.localAIHub.setStorageLocation({
        targetPath,
        migrateExistingData,
        migrationSourceRoot,
      }),
    );
    if (saved) {
      setCleanupPreview(null);
    }
  }

  async function savePreferredInstallRoot() {
    const targetPath = String(preferredInstallRootDraft || '').trim();
    if (!targetPath) {
      pushToast('Choose a default install folder before saving it.', 'error');
      return;
    }

    await runAction('settings:save-preferred-install-root', () => window.localAIHub.savePreferredInstallRoot(targetPath));
  }

  async function saveWindowSettings() {
    await runAction('settings:save-window-settings', () => window.localAIHub.saveWindowSettings({
      screenMode,
      closeBehavior: closeBehaviorDraft,
      liveResourcePolling: liveResourcePollingDraft,
      moveDeletedPipelineOutputsToRecycleBin: pipelineOutputTrashDraft,
    }));
  }

  async function changeScreenMode(nextMode) {
    markBusy('window:set-screen-mode', true);
    try {
      const result = await window.localAIHub.setScreenMode(nextMode);
      if (!result?.ok) {
        throw new Error(result?.message || 'Local AI Hub could not change the screen mode.');
      }
      setScreenMode(result.data?.screenMode || nextMode);
    } catch (error) {
      pushToast(error?.message || 'Local AI Hub could not change the screen mode.', 'error');
    } finally {
      markBusy('window:set-screen-mode', false);
    }
  }

  async function savePromptStyle(promptStyle) {
    return runAction('settings:save-prompt-style', () => window.localAIHub.savePromptStyle(promptStyle));
  }

  async function deletePromptStyle(promptStyleId) {
    return runAction('settings:delete-prompt-style', () => window.localAIHub.deletePromptStyle(promptStyleId));
  }

  async function migrateLegacyStorage() {
    const migration = appState.storage?.legacyMigration;
    if (!migration?.available) {
      return;
    }

    const confirmed = window.confirm(
      `Move about ${formatBytes(migration.totalBytes)} from ${migration.sourceRoot} into ${migration.targetRoot}? Local AI Hub will keep your tracked tools attached and move the managed files into one stable storage location for future repairs and upgrades.`,
    );
    if (!confirmed) {
      return;
    }

    const migrated = await runAction('settings:migrate-legacy', () =>
      window.localAIHub.setStorageLocation({
        targetPath: migration.targetRoot,
        migrationSourceRoot: migration.sourceRoot,
      }),
    );
    if (migrated) {
      setCleanupPreview(null);
    }
  }

  async function dismissLegacyMigration() {
    const sourceRoot = appState.storage?.legacyMigration?.sourceRoot;
    if (!sourceRoot) {
      return;
    }

    await runAction('settings:dismiss-migration', () => window.localAIHub.dismissLegacyMigration(sourceRoot));
  }

  async function previewCleanup(options = {}) {
    markBusy('settings:preview-cleanup', true);
    try {
      const result = await window.localAIHub.getCleanupPreview();
      if (!result?.ok) {
        if (!options.silent) {
          pushToast(result?.message || 'Local AI Hub could not scan the approved cleanup folders right now.', 'error');
        }
        return null;
      }

      setCleanupPreview(result.data);
      return result.data;
    } catch {
      if (!options.silent) pushToast('Local AI Hub could not scan the cleanup folders.', 'error');
      return null;
    } finally {
      markBusy('settings:preview-cleanup', false);
    }
  }

  async function runCleanupNow() {
    const preview = cleanupPreview;
    if (!preview?.totalEntries) {
      pushToast('Local AI Hub did not find approved leftover files to delete.', 'success');
      return;
    }

    const confirmed = window.confirm(
      `Delete ${preview.totalEntries} leftover item${preview.totalEntries === 1 ? '' : 's'} and recover about ${formatBytes(preview.totalBytes)}? Local AI Hub will only remove the exact paths shown in the cleanup preview.`,
    );
    if (!confirmed) {
      return;
    }

    const cleaned = await runAction('settings:run-cleanup', () => window.localAIHub.runCleanup(preview.categories.flatMap(category => category.entries.map(({ path, signature }) => ({ path, signature })))));
    if (cleaned) {
      setCleanupPreview(null);
      await previewCleanup({ silent: true });
    }
  }

  function applyStateResponse(result) {
    if (!result?.ok) {
      throw new Error(result?.message || 'Local AI Hub could not complete that action.');
    }

    const payload = result.data?.state || result.data;
    applyStatePayload(payload);

    if (result.data?.message) {
      pushToast(result.data.message, 'success');
    }
  }

  async function loadState() {
    const result = await window.localAIHub.bootstrap();
    if (!result?.ok) {
      pushToast(result?.message || 'Local AI Hub could not load the dashboard.', 'error');
      setIsLoading(false);
      return;
    }

    applyStatePayload(result.data);
    setIsLoading(false);
  }

  function markBusy(key, value) {
    setBusyMap((current) => ({
      ...current,
      [key]: value,
    }));
  }

  async function runAction(key, operation) {
    const toolId = toolIdFromActionKey(key);
    let succeeded = false;
    markBusy(key, true);
    try {
      const result = await operation();
      applyStateResponse(result);
      succeeded = true;
    } catch (error) {
      if (key.startsWith('install:') || key.startsWith('repair:')) {
        clearProgress(toolId);
      }

      if (key.startsWith('launch:')) {
        clearLaunchProgress(toolId);
      }

      if (key.startsWith('update:')) {
        clearUpdateProgress(toolId);
      }

      const baseMessage = error.message || 'Local AI Hub could not complete that action.';
      const helpMessage =
        (key.startsWith('install:') || key.startsWith('repair:') || key.startsWith('update:')) && appState.logsPath
          ? `${baseMessage} Open the logs folder for the full installer log.`
          : baseMessage;
      pushToast(helpMessage, 'error');
    } finally {
      if (key.startsWith('stop:') || key.startsWith('uninstall:')) {
        clearLaunchProgress(toolId);
      }

      if (succeeded && key.startsWith('stop:') && toolId === 'ollama') {
        setOllamaNotice('Ollama stopped. Launch it again to continue chatting.');
      }

      if (succeeded && key.startsWith('stop:') && toolId === 'whisper') {
        setWhisperNotice('Whisper stopped. Launch it again to continue transcribing.');
      }

      markBusy(key, false);
    }

    return succeeded;
  }

  const editorChanging=darktableCatalog.editorIds.some(id=>busyMap['install:'+id]||busyMap['uninstall:'+id]);
  useEffect(()=>{
    if(editorChanging)return;
    let live=true;
    const refresh=()=>darktableCatalog.editorIds.forEach(id=>{
      editorApi(id)({action:'status'}).then(r=>{
        if(live&&r.ok)setEditorBins(old=>({...old,[id]:r.data.bin||''}));
      }).catch(()=>{});
    });
    refresh();
    window.addEventListener('focus',refresh);
    return ()=>{live=false;window.removeEventListener('focus',refresh);};
  },[activeTab,editorChanging]);

  function editorApi(id){
    return window.localAIHub.editorProjects[id==='darktable'?'camera':id];
  }
  async function editorToolAction(id,action){
    const name=darktableCatalog.editorName(id);
    if(action==='disconnect'&&!window.confirm('Remove '+name+' from Library and disconnect the editor? The application and your files will stay on disk.'))return;
    const key=(action==='disconnect'?'uninstall':action)+':'+id;
    markBusy(key,true);
    try{
      const result=await editorApi(id)({action});
      if(!result.ok)throw Error(result.message||'Could not access '+name+'.');
      if(result.data.canceled)return;
      if(action==='check')return result.data;
      if(action==='update'){clearProgress(id);pushToast('Godot '+result.data.version+' is ready.','success');}
      setEditorBins(old=>({...old,[id]:result.data.bin||''}));
      if(action==='disconnect'){
        setSettingsToolId(null);
        pushToast('Removed '+name+' from Library. Reconnect it in Store.','success');
      }
    }catch(e){pushToast(e.message,'error');}
    finally{markBusy(key,false);}
  }

  async function installStoreTool(toolId, capability = 'webui') {
    const manifest = manifestMap[toolId];
    const subject = manifest?.name || 'This tool';
    const capabilityId = String(capability || 'webui').trim().toLowerCase();
    const installRoot = effectiveStoreInstallRoot;
    const detectingBlender=toolId==='blender'&&capabilityId==='detect';
    if (!installRoot && !detectingBlender && !(darktableCatalog.isEditorTool(toolId)&&capabilityId==='link')) {
      pushToast('Choose an install folder before starting this install.', 'error');
      return;
    }

    if (pendingStoreInstalls.current.has(toolId)) return;
    const busyKey = `install:${toolId}`;
    pendingStoreInstalls.current.add(toolId);
    markBusy(busyKey, capabilityId);
    try {
      if(darktableCatalog.isEditorTool(toolId)){
        const action=detectingBlender?'detect':capabilityId==='link'?'link':'install';
        const result=await editorApi(toolId)({action,installRoot});
        if(!result.ok)throw Error(result.message||'Could not connect this editor.');
        if(result.data.canceled)return;
        setEditorBins(old=>({...old,[toolId]:result.data.bin||''}));
        clearProgress(toolId);
        if(result.data.bin)pushToast(toolId==='humanoit'?'Humanoit linked. Check assets in Library settings.':darktableCatalog.editorName(toolId)+' is ready in Library.','success');
        return;
      }
      const preflightResult = await window.localAIHub.getToolInstallPreflight({
        capability: capabilityId,
        installRoot,
        toolId,
      }).catch(() => null);
      if (!preflightResult?.ok) {
        pushToast(preflightResult?.message || 'Local AI Hub could not check disk space for that install.', 'error');
        return;
      }

      const preflight = preflightResult.data;
      if (preflight?.installRoot && preflight.installRoot !== installRoot) {
        setStoreInstallRootDraft((current) => current === storeInstallRootDraft ? preflight.installRoot : current);
      }

      if (preflight?.blocked) {
        pushToast(buildBlockedDiskMessage(subject, preflight), 'error');
        return;
      }

      if (preflight?.installContract?.destinationControl === 'guided') {
        const confirmed = window.confirm(`${preflight.destinationMessage} Continue and open the official installer?`);
        if (!confirmed) {
          return;
        }
      }

      let lowDiskConfirmed = false;
      if (preflight?.requiresConfirmation) {
        lowDiskConfirmed = window.confirm(buildLowDiskConfirmationMessage(subject, preflight));
        if (!lowDiskConfirmed) {
          return;
        }
      }

      const result = await window.localAIHub.installTool({
        capability: capabilityId,
        installRoot: preflight?.installRoot || installRoot,
        lowDiskConfirmed,
        toolId,
      });
      applyStateResponse(result);
    } catch (error) {
      clearProgress(toolId);
      const message = error?.message || 'Local AI Hub could not complete this install.';
      pushToast(appState.logsPath ? `${message} Open the logs folder for the full installer log.` : message, 'error');
    } finally {
      pendingStoreInstalls.current.delete(toolId);
      markBusy(busyKey, false);
    }
  }

  useLayoutEffect(() => {
    storeInstallHandler.current = installStoreTool;
  });

  async function repairLibraryTool(tool, capability = null) {
    if (!tool?.id) {
      return;
    }

    const capabilityId = capability ? String(capability).trim().toLowerCase() : null;
    const preview = {};
    let removeOrphanedToolFolders = false;
    if (capabilityId !== 'desktop') {
      const previewResult = await window.localAIHub.getRepairPreview(tool.id).catch(() => null);
      if (!previewResult?.ok) {
        pushToast(previewResult?.message || 'Local AI Hub could not inspect that repair right now.', 'error');
        return;
      }

      Object.assign(preview, previewResult.data || {});
    }

    if (capabilityId !== 'desktop' && preview.orphanedToolFolderCount > 0) {
      const automaticCleanup = [];
      if (preview.duplicateFolderCount > 0) {
        automaticCleanup.push(`${preview.duplicateFolderCount} duplicate ${pluralizeLabel(preview.duplicateFolderCount, 'install folder')}`);
      }
      if (preview.temporaryArtifactCount > 0) {
        automaticCleanup.push(`${preview.temporaryArtifactCount} leftover ${pluralizeLabel(preview.temporaryArtifactCount, 'download or temp item')}`);
      }

      const automaticMessage = automaticCleanup.length
        ? `Local AI Hub will also clean ${automaticCleanup.join(' and ')} automatically.`
        : 'Local AI Hub did not find duplicate install folders or failed downloads for this repair.';
      const orphanRecovery = preview.orphanedRecoveryBytes > 0 ? formatBytes(preview.orphanedRecoveryBytes) : 'some disk space';
      const orphanMessage = `${automaticMessage} It also found ${preview.orphanedToolFolderCount} orphaned ${pluralizeLabel(preview.orphanedToolFolderCount, 'tool folder')} in Local AI Hub's managed storage roots. Click OK to delete those orphaned folders too and recover about ${orphanRecovery}. Click Cancel to keep them and continue the repair.`;
      removeOrphanedToolFolders = window.confirm(orphanMessage);
    }

    const busyKey = capabilityId ? `repair:${tool.id}:${capabilityId}` : `repair:${tool.id}`;
    await runAction(busyKey, () =>
      window.localAIHub.repairTool({ toolId: tool.id, capability: capabilityId, removeOrphanedToolFolders }),
    );
  }

  useEffect(() => {
    loadState();
    window.localAIHub.getWindowActivity().then((result) => {
      if (result?.ok && result.data) {
        setWindowActivity(result.data);
      }
    });
    window.localAIHub.getScreenMode().then((result) => {
      if (result?.ok && result.data?.screenMode) {
        setScreenMode(result.data.screenMode);
      }
    });
    window.localAIHub.getActivePipelineRun().then((result) => {
      if (result?.ok) {
        setActivePipelineRun(result.data?.run || null);
      }
    });

    let receivedRecordingStatus = false;
    window.localAIHub.getActiveRecording().then((result) => {
      if (!receivedRecordingStatus && result?.ok) {
        setActiveRecording(result.data?.recording || null);
      }
    });

    const unsubscribeInstallProgress = window.localAIHub.onInstallProgress((progress) => {
      if (!progress?.toolId) {
        return;
      }

      setProgressMap((current) => ({
        ...current,
        [progress.toolId]: progress,
      }));

      if (progress.percent >= 100) {
        window.setTimeout(() => {
          clearProgress(progress.toolId, progress);
        }, 2000);
      }
    });

    const unsubscribeOpenToolUi = window.localAIHub.onOpenToolUi((payload) => {
      openEmbeddedToolUi(payload?.toolId);
    });

    const unsubscribeWindowActivity = window.localAIHub.onWindowActivity((payload) => {
      if (payload) {
        setWindowActivity(payload);
      }
    });

    const unsubscribeScreenMode = window.localAIHub.onScreenModeChanged((payload) => {
      if (payload?.screenMode) {
        setScreenMode(payload.screenMode);
      }
    });

    const unsubscribeAppStateUpdated = window.localAIHub.onAppStateUpdated((payload) => {
      if (!payload || typeof payload !== 'object') {
        return;
      }

      setAppState((current) => ({
        ...current,
        ...payload,
        settings: payload.settings ? { ...current.settings, ...payload.settings } : current.settings,
      }));

      if (Object.prototype.hasOwnProperty.call(payload, 'resources')) {
        applyLiveResources(payload.resources || null);
      }
    });

    const unsubscribeLaunchProgress = window.localAIHub.onLaunchProgress((progress) => {
      if (!progress?.toolId) {
        return;
      }

      if (!progress.active) {
        clearLaunchProgress(progress.toolId);
        return;
      }

      setLaunchProgressMap((current) => ({
        ...current,
        [progress.toolId]: progress,
      }));
    });

    const unsubscribePipelineRunUpdate = window.localAIHub.onPipelineRunUpdate((payload) => {
      if (payload?.run) {
        setActivePipelineRun(payload.run);
      }
    });

    const unsubscribeRecordingStatus = window.localAIHub.onRecordingStatus((payload) => {
      if (payload?.type !== 'recording-status') return;
      receivedRecordingStatus = true;
      setActiveRecording(payload.active || null);
      if (payload.recording?.status === 'failed' || payload.recording?.status === 'interrupted') {
        pushToast(payload.message || 'Recording ended before it could be saved cleanly.', 'error');
      }
    });

    const unsubscribeToolState = window.localAIHub.onToolState((payload) => {
      patchToolState(payload);
    });

    const unsubscribeUnexpectedStop = window.localAIHub.onUnexpectedStop((payload) => {
      if (payload?.status || Object.prototype.hasOwnProperty.call(payload || {}, 'lastError')) {
        patchToolState(payload);
      }

      if (!payload?.toolId) {
        return;
      }

      pushToast(payload.message || `${payload.toolName || 'A tool'} stopped unexpectedly.`, 'error', {
        tag: `unexpected-stop:${payload.toolId}`,
        persistent: true,
        actionLabel: payload.canRelaunch ? 'Relaunch' : 'Open Library',
        onAction: () => {
          setActiveTab('library');
          if (payload.canRelaunch) {
            launchLibraryToolRef.current(payload.toolId);
          }
        },
      });
    });

    const unsubscribeToolUpdateSummary = window.localAIHub.onToolUpdateSummary((payload) => {
      setAppState((current) => ({
        ...current,
        toolUpdates: payload || current.toolUpdates,
      }));
    });

    const unsubscribeUpdateProgress = window.localAIHub.onUpdateProgress((progress) => {
      if (!progress?.toolId) {
        return;
      }

      setUpdateProgressMap((current) => ({
        ...current,
        [progress.toolId]: progress,
      }));

      if (progress.percent >= 100) {
        window.setTimeout(() => {
          clearUpdateProgress(progress.toolId);
        }, 2000);
      }
    });

    return () => {
      unsubscribeInstallProgress();
      unsubscribeOpenToolUi();
      unsubscribeWindowActivity();
      unsubscribeScreenMode();
      unsubscribeAppStateUpdated();
      unsubscribeLaunchProgress();
      unsubscribePipelineRunUpdate();
      receivedRecordingStatus = true;
      unsubscribeRecordingStatus();
      unsubscribeToolState();
      unsubscribeUnexpectedStop();
      unsubscribeToolUpdateSummary();
      unsubscribeUpdateProgress();
    };
  }, []);

  useEffect(() => {
    if (!appState.manifestStatus?.warning) {
      dismissToast('manifest-status');
      return;
    }

    pushToast(appState.manifestStatus.warning, 'error', {
      id: 'manifest-status',
      persistent: true,
      tag: 'manifest-status',
    });
  }, [appState.manifestStatus?.warning]);

  useEffect(() => {
    if (!appState.providerManifestStatus?.warning) {
      dismissToast('provider-manifest-status');
      return;
    }

    pushToast(appState.providerManifestStatus.warning, 'error', {
      id: 'provider-manifest-status',
      persistent: true,
      tag: 'provider-manifest-status',
    });
  }, [appState.providerManifestStatus?.warning]);

  useEffect(() => {
    const migration = appState.storage?.legacyMigration;
    if (!migration?.available || migration.dismissed) {
      dismissToast('legacy-migration');
      return;
    }

    pushToast(
      `Local AI Hub found about ${formatBytes(migration.totalBytes)} in older managed files at ${migration.sourceRoot}. Open Settings to move them off your system drive.`,
      'success',
      {
        id: 'legacy-migration',
        persistent: true,
        tag: 'legacy-migration',
        actionLabel: 'Open Settings',
        onAction: () => setActiveTab('settings'),
      },
    );
  }, [
    appState.storage?.legacyMigration?.available,
    appState.storage?.legacyMigration?.dismissed,
    appState.storage?.legacyMigration?.sourceRoot,
    appState.storage?.legacyMigration?.totalBytes,
  ]);

  useEffect(() => {
    const updateCount = Number(toolUpdateSummary.availableCount || 0);
    if (!updateCount) {
      dismissToast('tool-updates');
      if (toolUpdateToastCount !== 0) {
        setToolUpdateToastCount(0);
      }
      return;
    }

    if (toolUpdateToastCount === updateCount) {
      return;
    }

    setToolUpdateToastCount(updateCount);
    pushToast(`Updates available for ${updateCount} ${pluralizeLabel(updateCount, 'tool')}.`, 'success', {
      id: 'tool-updates',
      persistent: true,
      tag: 'tool-updates',
      actionLabel: 'View updates',
      onAction: () => setActiveTab('library'),
    });
  }, [toolUpdateSummary.availableCount, toolUpdateToastCount]);

  useEffect(() => {
    if (!ollamaTool) {
      setOllamaChatOpen(false);
      setOllamaModels([]);
      setOllamaSelectedModel('');
      return;
    }

    if (ollamaChatOpen && ollamaTool.status === 'running') {
      loadOllamaModels({ silent: true });
    }
  }, [ollamaChatOpen, ollamaTool?.status]);

  useEffect(() => {
    if (!whisperTool) {
      setWhisperPanelOpen(false);
      setWhisperFilePath('');
      setWhisperTranscript('');
      setWhisperSegments([]);
      setWhisperResultInfo(null);
      return;
    }

    if (!whisperPanelOpen) {
      return;
    }

    if (whisperTool.status === 'running') {
      setWhisperNotice((current) => current || 'Choose an audio file and start transcription.');
      return;
    }

    setWhisperNotice('Launch Whisper to enable the built-in transcription tools.');
  }, [whisperPanelOpen, whisperTool?.status]);

  useEffect(() => {
    if (!aiderTool) {
      setAiderPanelOpen(false);
    }
  }, [aiderTool?.id]);

  useEffect(() => {
    setStorageDraft(appState.storage?.managedRoot || '');
  }, [appState.storage?.managedRoot]);

  useEffect(() => {
    setPreferredInstallRootDraft(appState.storage?.preferredInstallRoot || appState.storage?.managedRoot || '');
  }, [appState.storage?.managedRoot, appState.storage?.preferredInstallRoot]);

  useEffect(() => {
    setStoreInstallRootDraft(appState.storage?.preferredInstallRoot || appState.storage?.managedRoot || '');
  }, [appState.storage?.managedRoot, appState.storage?.preferredInstallRoot]);

  useEffect(() => {
    setCloseBehaviorDraft(appState.settings?.closeBehavior || 'exit');
  }, [appState.settings?.closeBehavior]);

  useEffect(() => {
    setLiveResourcePollingDraft(Boolean(appState.settings?.liveResourcePolling));
  }, [appState.settings?.liveResourcePolling]);

  useEffect(() => {
    setPipelineOutputTrashDraft(appState.settings?.moveDeletedPipelineOutputsToRecycleBin !== false);
  }, [appState.settings?.moveDeletedPipelineOutputsToRecycleBin]);


  useEffect(() => {
    if (!appState.settings?.liveResourcePolling) {
      applyLiveResources(null);
      return undefined;
    }

    let cancelled = false;
    let timerId = null;
    const pollIntervalMs = windowActivity.focused && windowActivity.visible
      ? FOCUSED_RESOURCE_REFRESH_INTERVAL_MS
      : UNFOCUSED_RESOURCE_REFRESH_INTERVAL_MS;

    const pollResources = async () => {
      const shouldIncludeDisk =
        windowActivity.focused &&
        windowActivity.visible &&
        (Date.now() - lastDiskRefreshAtRef.current >= DISK_RESOURCE_REFRESH_INTERVAL_MS || !liveResourcesRef.current?.diskMount);
      const result = await window.localAIHub.getLiveResources({ includeDisk: shouldIncludeDisk });
      if (!cancelled && result?.ok && result.data) {
        applyLiveResources(result.data, {
          preserveDisk: !shouldIncludeDisk,
        });
      }

      if (!cancelled) {
        timerId = window.setTimeout(pollResources, pollIntervalMs);
      }
    };

    pollResources();

    return () => {
      cancelled = true;
      if (timerId) {
        window.clearTimeout(timerId);
      }
    };
  }, [applyLiveResources, appState.settings?.liveResourcePolling, windowActivity.focused, windowActivity.visible]);

  useEffect(() => {
    if (activeTab !== 'statistics') {
      cancelStatisticsLoads();
      return undefined;
    }
    if (!windowActivity.focused || !windowActivity.visible) {
      return undefined;
    }

    loadStatistics({ silent: true });
    return () => cancelStatisticsLoads();
  }, [activeTab, windowActivity.focused, windowActivity.visible]);

  useEffect(() => {
    if (!cloudChatProviderId) {
      return;
    }

    if (activeCloudProvider?.isConnected) {
      return;
    }

    resetCloudChat();
  }, [cloudChatProviderId, activeCloudProvider?.isConnected]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-shell text-white">
        <div className="panel px-8 py-6 text-lg font-medium">Loading Local AI Hub...</div>
      </div>
    );
  }

  if (appState.firstLaunch && appState.hardware) {
    return (
      <HardwareGate
        busy={busyMap['first-launch']}
        hardware={appState.hardware}
        onContinue={() => runAction('first-launch', () => window.localAIHub.completeFirstLaunch())}
      />
    );
  }

  const containedTab = ['home', 'library', 'store', 'models', 'recorder', 'editors', 'pipelines', 'statistics', 'settings'].includes(activeTab);
  const editing=activeTab==='editors';
  const shellGridClassName = sidebarCollapsed
    ? `mx-auto grid ${CONTAINED_CONTENT_MAX_WIDTH_CLASS} grid-cols-1 grid-rows-[auto,minmax(0,1fr)] gap-3 ${containedTab ? 'xl:h-full xl:min-h-0' : ''}`
    : `mx-auto grid ${CONTAINED_CONTENT_MAX_WIDTH_CLASS} gap-5 xl:grid-cols-[280px,minmax(0,1fr)] ${containedTab ? 'xl:h-full xl:min-h-0' : ''}`;
  const appShellClassName = containedTab
    ? `min-h-screen bg-shell ${CONTAINED_SHELL_PADDING_CLASS} text-white ${CONTAINED_SHELL_HEIGHT_CLASS}`
    : 'min-h-screen bg-shell px-5 py-5 text-white lg:px-6';
  const mainClassName = containedTab ? 'flex min-h-0 min-w-0 flex-col gap-5 overflow-hidden' : 'min-w-0 space-y-5';

  return (
    <div className={editing?'h-dvh overflow-hidden bg-slate-950 text-white':appShellClassName}>
      <div className={editing?'h-full':shellGridClassName}>
        {!editing && <Sidebar
          activeTab={activeTab}
          collapsed={sidebarCollapsed}
          hardware={appState.hardware}
          installedCount={libraryCount}
          logsBusy={busyMap['open-logs']}
          modelManagerCount={modelManagerCount}
          onChangeTab={navigateToTab}
          onCollapse={() => setSidebarCollapsed(true)}
          onExpand={() => setSidebarCollapsed(false)}
          onOpenLogs={() => runAction('open-logs', () => window.localAIHub.openLogsFolder())}
          onRequestClose={() => window.localAIHub.requestClose()}
          pipelineRunStatus={pipelineRunStatus}
          recordingStatus={activeRecording ? 'Recording' : ''}
          storeCount={availableStoreTools.length}
        />}

        <main className={editing?'h-full min-w-0':mainClassName}>
          {activeTab !== 'home' && !editing ? (
            <ResourceStrip
              activeTab={activeTab}
              installedCount={libraryCount}
              resources={currentResources}
              runningCount={runningCount}
              storage={appState.storage}
              updateCount={toolUpdateSummary.availableCount || 0}
            />
          ) : null}

          {activeTab === 'home' ? (
            <HomePanel
              appVersion={appState.appUpdate?.currentVersion || '0.49.0'}
              checklistDismissed={Boolean(appState.settings?.homeChecklistDismissed)}
              connectedProviderCount={connectedProviders.length}
              downloadedModelCount={modelManagerCount}
              onDismissChecklist={dismissHomeChecklist}
              onNavigate={navigateToTab}
              storage={appState.storage}
              tools={tools}
              visitedActions={visitedActions}
              visitedTabs={visitedTabs}
            />
          ) : activeTab === 'library' ? (
            <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
              <div className="flex-none space-y-3 overflow-y-auto pb-3 pr-1 [max-height:45vh]">
                <ToolUpdatesPanel updateProgressMap={updateProgressMap} onStopWaiting={stopUpdateWait} busyMap={busyMap} onUpdateTool={updateLibraryTool} summary={toolUpdateSummary} />

              {activeCloudProvider ? (
                <CloudChatPanel
                  busy={cloudModelsLoading || cloudChatBusy}
                  draft={cloudDraft}
                  messages={cloudMessages}
                  models={cloudModels}
                  modelsLoading={cloudModelsLoading}
                  notice={cloudNotice}
                  onChangeDraft={setCloudDraft}
                  onChangeModel={setCloudSelectedModel}
                  onHide={resetCloudChat}
                  onRefreshModels={() => loadCloudModels()}
                  onSend={sendCloudMessage}
                  provider={activeCloudProvider}
                  selectedModel={cloudSelectedModel}
                />
              ) : null}

              {ollamaTool && ollamaChatOpen ? (
                <OllamaChatPanel
                  busy={busyMap['launch:ollama'] || busyMap['stop:ollama'] || ollamaChatBusy}
                  draft={ollamaDraft}
                  messages={ollamaMessages}
                  models={ollamaModels}
                  modelsLoading={ollamaModelsLoading}
                  notice={ollamaNotice}
                  onChangeDraft={setOllamaDraft}
                  onChangeModel={setOllamaSelectedModel}
                  onHide={() => setOllamaChatOpen(false)}
                  onLaunch={(toolId) => runAction(`launch:${toolId}`, () => window.localAIHub.launchTool(toolId))}
                  onRefreshModels={() => loadOllamaModels()}
                  onSend={sendOllamaMessage}
                  onStop={(toolId) => runAction(`stop:${toolId}`, () => window.localAIHub.stopTool(toolId))}
                  selectedModel={ollamaSelectedModel}
                  tool={ollamaTool}
                />
              ) : null}

              {whisperTool && whisperPanelOpen ? (
                <WhisperPanel
                  busy={busyMap['launch:whisper'] || busyMap['stop:whisper'] || whisperBusy}
                  filePath={whisperFilePath}
                  modelName={whisperModelName}
                  notice={whisperNotice}
                  onChangeModel={setWhisperModelName}
                  onChooseFile={chooseWhisperAudioFile}
                  onHide={() => setWhisperPanelOpen(false)}
                  onLaunch={(toolId) => runAction(`launch:${toolId}`, () => window.localAIHub.launchTool(toolId))}
                  onStop={(toolId) => runAction(`stop:${toolId}`, () => window.localAIHub.stopTool(toolId))}
                  onTranscribe={transcribeWhisperAudio}
                  resultInfo={whisperResultInfo}
                  segments={whisperSegments}
                  tool={whisperTool}
                  transcript={whisperTranscript}
                />
              ) : null}

              {aiderTool && aiderPanelOpen ? (
                <AiderPanel
                  connectedProviders={connectedProviders}
                  ollamaTool={ollamaTool}
                  onHide={() => setAiderPanelOpen(false)}
                  pushToast={pushToast}
                  runAction={runAction}
                  tool={aiderTool}
                />
              ) : null}
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2 pr-1">
                {libraryCount ? (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">{libraryCount} library items</p>
                    <PaginationControls
                      currentPage={currentLibraryPage}
                      label="Library"
                      onPageChange={setLibraryPage}
                      pageSize={LIBRARY_PAGE_SIZE}
                      totalCount={libraryItems.length}
                    />
                  </div>
                ) : null}
                <div className="catalog-shelf library-shelf">
                  {pagedLibraryItems.map((entry) => {
                    if (entry.type === 'provider') {
                      return (
                        <ProviderCard
                          key={entry.id}
                          opening={cloudModelsLoading && cloudChatProviderId === entry.provider.id}
                          onOpenChat={openCloudProviderChat}
                          onOpenSettings={() => setActiveTab('settings')}
                          provider={entry.provider}
                        />
                      );
                    }

                    const tool = entry.tool;
                    return (
                      <LibraryCard
                        key={entry.id}
                        busyMap={busyMap}
                        launchProgress={launchProgressMap[tool.id]}
                        migrationBusy={busyMap['settings:migrate-legacy']}
                        migrationEligible={migratableToolIds.has(tool.id)}
                        onEditorAction={editorToolAction}
                        onLaunch={darktableCatalog.isEditorTool(tool.id)?()=>editorToolAction(tool.id,'launch'):launchLibraryTool}
                        onOpenKoboldSetup={() =>
                          openKoboldSetup({
                            autoLaunch: false,
                            notice: 'Choose the GGUF file Local AI Hub should use for future KoboldCpp launches.',
                          })
                        }
                        onOpenFolder={(toolId) => darktableCatalog.isEditorTool(toolId)?editorToolAction(toolId,'folder'):runAction(`folder:${toolId}`, () => window.localAIHub.openToolFolder(toolId))}
                        onMigrateManagedData={migrateLegacyStorage}
                        onOpenInterface={openEmbeddedToolUi}
                        onRepair={(capability) => repairLibraryTool(tool, capability)}
                        onRestoreSnapshot={(toolId, snapshotFileName) =>
                          runAction(`restore:${toolId}`, () => window.localAIHub.restoreSnapshot({ toolId, snapshotFileName }))
                        }
                        onSaveSnapshot={(toolId) => runAction(`snapshot:${toolId}`, () => window.localAIHub.saveSnapshot(toolId))}
                        onStop={(toolId) => runAction(`stop:${toolId}`, () => window.localAIHub.stopTool(toolId))}
                        onToggleSettings={toggleLibraryToolSettings}
                        onUninstall={darktableCatalog.isEditorTool(tool.id)?()=>editorToolAction(tool.id,'disconnect'):uninstallLibraryTool}
                        onUpdate={updateLibraryTool}
                        onStopWaiting={stopUpdateWait}
                        progress={progressMap[tool.id]}
                        runningUsageLabel={tool.status === 'running' ? runningUsageLabel : ''}
                        settingsOpen={settingsToolId === tool.id}
                        tool={tool}
                        updateInfo={toolUpdateMap[tool.id]}
                        updateProgress={updateProgressMap[tool.id]}
                      />
                    );
                  })}
                </div>
                {!libraryCount ? (
                  <div className="panel p-10 text-center">
                    <p className="text-xs uppercase tracking-[0.28em] text-slate-500">Library</p>
                    <h3 className="mt-3 text-3xl font-semibold text-white">Your shelf is empty.</h3>
                    <p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-slate-300">
                      Switch to Store to install a supported local AI tool, or open Settings to connect a supported cloud provider.
                    </p>
                    <div className="mt-6 flex flex-wrap justify-center gap-3">
                      <button className="primary-button" onClick={() => setActiveTab('store')} type="button">
                        Open Store
                      </button>
                      <button className="ghost-button" onClick={() => setActiveTab('settings')} type="button">
                        Open Settings
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              {koboldSetupOpen && koboldTool ? (
                <KoboldCppSetupDialog
                  busy={koboldSetupLoading || koboldSetupSaving || busyMap['launch:koboldcpp']}
                  candidates={koboldSetupData.candidates || []}
                  confirmLabel={koboldAutoLaunchAfterSave ? 'Save and launch' : 'Save selection'}
                  loading={koboldSetupLoading}
                  notice={koboldSetupNotice}
                  onBrowse={pickKoboldModelFile}
                  onClose={closeKoboldSetup}
                  onOpenFolder={() => runAction('folder:koboldcpp', () => window.localAIHub.openToolFolder('koboldcpp'))}
                  onRefresh={() => loadKoboldSetupState(koboldTool.id)}
                  onSave={saveKoboldSetup}
                  onSelectModel={setKoboldSelectedModelPath}
                  selectedModelPath={koboldSelectedModelPath}
                  selectionStatus={koboldSetupData.launchSelectionStatus || koboldTool.launchSelectionStatus}
                />
              ) : null}
            </section>
          ) : activeTab === 'store' ? (
            <section className="panel flex min-h-0 flex-1 flex-col overflow-hidden p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.22em] text-slate-500">Store</p>
                  <h3 className="mt-1 text-2xl font-semibold text-white">Browse tools that Local AI Hub can install for you</h3>
                </div>
                <div className="grid gap-2 md:grid-cols-[1fr,200px]">
                  <input
                    className="store-input"
                    onChange={(event) => setStoreSearch(event.target.value)}
                    aria-label="Search tools"
                    placeholder="Search tools"
                    type="search"
                    value={storeSearch}
                  />
                  <select aria-label="Tool category" className="store-input" onChange={(event) => setStoreCategory(event.target.value)} value={storeCategory}>
                    {storeCategories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-3 grid gap-3 xl:grid-cols-[1.2fr,0.8fr]">
                <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-3">
                  <p className="text-xs uppercase tracking-[0.22em] text-slate-500">Next install location</p>
                  <input
                    aria-label="Next install location"
                    className="store-input mt-4"
                    onChange={(event) => setStoreInstallRootDraft(event.target.value)}
                    placeholder={savedPreferredInstallRoot || 'Choose an installation folder'}
                    type="text"
                    value={storeInstallRootDraft}
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className="ghost-button" disabled={busyMap['store:pick-install-folder']} onClick={chooseStoreInstallFolder} type="button">
                      {busyMap['store:pick-install-folder'] ? 'Opening...' : 'Browse folder'}
                    </button>
                    <button className="ghost-button" onClick={() => setStoreInstallRootDraft(savedPreferredInstallRoot)} type="button">
                      Use saved default
                    </button>
                  </div>
                  <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-300">
                    Local AI Hub will use this folder for the next Store install. Direct-managed tools go there automatically. Tools that rely on an official installer may still ask you to confirm or change the final destination in the installer window.
                  </p>
                </div>

                <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-3">
                  <p className="text-xs uppercase tracking-[0.22em] text-slate-500">Saved default</p>
                  <p className="mt-3 break-all text-sm font-medium text-white">{savedPreferredInstallRoot || 'Not available'}</p>
                  <p className="mt-2 text-xs leading-5 text-slate-300">
                    Managed storage currently lives at {appState.storage?.managedRoot || 'Not available'}. Change the saved default in Settings if you want every new Store install to start from a different drive.
                  </p>
                </div>
              </div>

              <div className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto pb-2 pr-1">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">{storeTools.length} Store results</p>
                  <PaginationControls
                    currentPage={currentStorePage}
                    label="Store"
                    onPageChange={setStorePage}
                    pageSize={STORE_PAGE_SIZE}
                    totalCount={storeTools.length}
                  />
                </div>
                <div className="catalog-shelf store-shelf">
                  {storeTools.length ? (
                    pagedStoreTools.map((manifest) => darktableCatalog.isEditorTool(manifest.id)?(
                      <StoreCard key={manifest.id}
                        manifest={{...manifest,installSummary:'Install in '+effectiveStoreInstallRoot.replace(/[\\/]+$/, '')+'\\tools\\'+manifest.id+'\\app'}}
                        busy={busyMap['install:'+manifest.id]}
                        progress={progressMap[manifest.id]}
                        compatibility={evaluateCompatibility(manifest,appState.hardware)}
                        onInstall={onStoreInstall}
                        extraActions={<>
                          {manifest.id==='blender' && <button className="ghost-button compact-card-button" type="button"
                            disabled={!!busyMap['install:blender']} onClick={()=>onStoreInstall('blender','detect')}>Find Blender</button>}
                          <button className="ghost-button compact-card-button" type="button"
                            disabled={!!busyMap['install:'+manifest.id]} onClick={()=>onStoreInstall(manifest.id,'link')}>Link existing install</button>
                        </>}/>
                    ):(
                      <StoreCard
                        key={manifest.id}
                        busy={busyMap[`install:${manifest.id}`]}
                        compatibility={evaluateCompatibility(manifest, appState.hardware)}
                        installedTool={toolMap[manifest.id]}
                        manifest={manifest}
                        onInstall={onStoreInstall}
                        progress={progressMap[manifest.id]}
                      />
                    ))
                  ) : (
                    <div className="rounded-[28px] border border-dashed border-white/15 bg-white/5 p-10 text-center text-slate-400 2xl:col-span-2">
                      {availableStoreTools.length>0&&<button type="button" className="ghost-button mr-3" onClick={()=>{setStoreCategory('All categories');setStoreSearch('');}}>Clear filters</button>}
                      {availableStoreTools.length ? 'No tools match these filters. Try another search or category.' : appState.manifests?.length ? 'All available tools are installed. Open Library to manage them.' : 'The tool catalog is unavailable.'}
                    </div>
                  )}
                </div>
              </div>
            </section>
          ) : activeTab === 'models' ? (
            <ModelManager isActive={activeTab === 'models'} onToast={pushToast} tools={tools} />
          ) : activeTab === 'recorder' ? (
            <Suspense fallback={<div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-sm text-slate-300">Loading Recorder...</div>}>
              <RecorderPanel activeRecording={activeRecording} onToast={pushToast} />
            </Suspense>
          ) : activeTab === 'editors' ? (
            <Suspense fallback={<p>Loading editors…</p>}>
              <EditorWorkspace leaveRef={editorLeave} onBack={()=>navigateToTab(editorReturn.current.tab,editorReturn.current.target)} initialProject={editorEntry} onSelected={setEditorEntry} />
            </Suspense>
          ) : activeTab === 'pipelines' ? (
            <Suspense fallback={<div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-sm text-slate-300">Loading Pipelines...</div>}>
              <PipelineBuilderPanel
                onOpenEditor={project => { editorReturn.current={tab:'pipelines',target:'outputs'}; setEditorEntry(project); setActiveTab('editors'); }}
                busyMap={busyMap}
                graphWorkflowPresets={appState.graphWorkflowPresets}
                hardware={appState.hardware}
                unsavedPipelineRef={unsavedPipelineRef}
                initialFocus={pipelineEntryTarget}
                navigationRequest={pipelineEntryRevision}
                manifests={appState.manifests}
                promptStyles={appState.promptStyles}
                moveDeletedPipelineOutputsToRecycleBin={appState.settings?.moveDeletedPipelineOutputsToRecycleBin !== false}
                onDeletePromptStyle={deletePromptStyle}
                onSavePromptStyle={savePromptStyle}
                onToast={pushToast}
                providers={providers}
                tools={tools}
              />
            </Suspense>
          ) : activeTab === 'statistics' ? (
            <StatisticsPanel
              busy={statisticsManualBusy}
              data={statisticsData}
              error={statisticsSectionErrors.core}
              loading={statisticsSectionStatus.core === 'loading' || statisticsSectionStatus.storage === 'loading'}
              sectionErrors={statisticsSectionErrors}
              sectionStatus={statisticsSectionStatus}
              onOpenCleanup={() => navigateToTab('settings', 'cleanup')}
              onRefresh={() => loadStatistics({ manual: true })}
            />
          ) : (
            <section className="min-h-0 flex-1 overflow-y-auto pb-4 pr-1">
              <div className="space-y-3">
              <SettingsPanel
                appUpdate={appState.appUpdate}
                initialSection={settingsEntryTarget === 'diagnostics' ? 'support-diagnostics' : settingsEntryTarget === 'cleanup' ? 'cleanup' : ''}
                busyMap={busyMap}
                checkForUpdatesOnLaunch={Boolean(appState.settings?.checkForUpdatesOnLaunch)}
                cleanupPreview={cleanupPreview}
                closeBehaviorDraft={closeBehaviorDraft}
                liveResourcePollingDraft={liveResourcePollingDraft}
                pipelineOutputTrashDraft={pipelineOutputTrashDraft}
                onChangeCloseBehavior={setCloseBehaviorDraft}
                onChangeLiveResourcePolling={setLiveResourcePollingDraft}
                onChangePipelineOutputTrash={setPipelineOutputTrashDraft}
                onChangePreferredInstallRootDraft={setPreferredInstallRootDraft}
                onChangeScreenMode={changeScreenMode}
                onChangeStorageDraft={setStorageDraft}
                onChoosePreferredInstallFolder={choosePreferredInstallFolder}
                onChooseStorageFolder={chooseStorageFolder}
                onDismissLegacyMigration={dismissLegacyMigration}
                onMigrateLegacyStorage={migrateLegacyStorage}
                onPreviewCleanup={() => previewCleanup()}
                onRunCleanup={runCleanupNow}
                onToast={pushToast}
                onSaveWindowSettings={saveWindowSettings}
                onSavePreferredInstallRoot={savePreferredInstallRoot}
                onSaveStorageLocation={() => saveStorageLocation()}
                preferredInstallRootDraft={preferredInstallRootDraft}
                screenMode={screenMode}
                screenModeBusy={busyMap['window:set-screen-mode']}
                storage={appState.storage}
                storageDraft={storageDraft}
              />
              <ConnectionsPanel
                busyMap={busyMap}
                drafts={providerKeyDrafts}
                onChangeDraft={changeProviderDraft}
                onDisconnect={disconnectProviderConnection}
                onSave={saveProviderKey}
                onTest={testProvider}
                providers={providers}
              />
              </div>
            </section>
          )}
        </main>
      </div>

      <div className={`pointer-events-none fixed right-5 z-50 space-y-3 ${editing ? 'bottom-5' : 'top-5'}`}>
        {toasts.map((toast) => (
          <Toast key={toast.id} onDismiss={dismissToast} toast={toast} />
        ))}
      </div>
    </div>
  );
}
