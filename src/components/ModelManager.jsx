import { getArtifactChoices, getSelectedArtifactChoice, buildSelectedCatalogItem } from '../../electron/shared/modelArtifactSelection.cjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatBytes } from '../lib/formatters';
import { logRendererActionDiagnostic } from '../lib/focus-guard';
import PaginationControls, { clampPaginationPage, getPaginatedItems } from './PaginationControls';
const DEFAULT_SOURCE_OPTIONS = [{ id: 'huggingface', label: 'Hugging Face' }];
const MODEL_TYPE_OPTIONS = [
  { id: 'all', label: 'All types' },
  { id: 'checkpoint', label: 'Checkpoint' },
  { id: 'lora', label: 'LoRA' },
  { id: 'vae', label: 'VAE' },
  { id: 'embedding', label: 'Embedding' },
  { id: 'controlnet', label: 'ControlNet' },
  { id: 'hypernetwork', label: 'Hypernetwork' },
  { id: 'upscaler', label: 'Upscaler' },
  { id: 'gguf', label: 'GGUF / Quantized LLM' },
  { id: 'rvc-voice', label: 'RVC voice model' },
  { id: 'audio-speech', label: 'Audio / Speech' },
  { id: 'video', label: 'Video package' },
  { id: 'inpainting', label: 'Inpainting' },
];
const SORT_OPTIONS = [
  { id: 'most-downloaded', label: 'Most downloaded' },
  { id: 'newest', label: 'Newest' },
  { id: 'highest-rated', label: 'Highest rated' },
];
const TASK_OPTIONS = [
  { id: 'all', label: 'All tasks' },
  { id: 'image-generation', label: 'Image generation' },
  { id: 'image-to-image', label: 'Image-to-image' },
  { id: 'text-generation', label: 'Text generation' },
  { id: 'video-generation', label: 'Video generation' },
  { id: 'image-to-video', label: 'Image to video' },
  { id: 'audio-speech', label: 'Audio / Speech' },
  { id: 'voice-conversion', label: 'Voice conversion' },
];
const EMPTY_PAGINATION = {
  hasMore: false,
  nextCursor: null,
  nextPage: null,
};
const REMOTE_CATALOG_PAGE_SIZE = 6;
const SAFE_PREVIEW_EXACT_HOSTS = new Set(['huggingface.co', 'hf.co', 'civitai.com', 'civitai.green', 'ollama.com', 'models.tabbyml.com', 'tabby.tabbyml.com']);
const SAFE_PREVIEW_HOST_SUFFIXES = ['.huggingface.co', '.civitai.com', '.civitai.green', '.ollama.com', '.tabbyml.com'];
function isSafeModelPreviewUrl(value) {
  const rawValue = String(value || '').trim();
  if (!rawValue) {
    return false;
  }
  try {
    const parsed = new URL(rawValue);
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === 'https:' && (SAFE_PREVIEW_EXACT_HOSTS.has(host) || SAFE_PREVIEW_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)));
  } catch {
    return false;
  }
}
function getModelManagerConfig(tool) {
  const config = tool?.modelManager;
  if (!config || config.enabled === false) {
    return null;
  }
  return config;
}
function normalizeOptionIds(values = []) {
  return [...new Set((values || []).map((value) => String(value || '').trim().toLowerCase()).filter(Boolean))];
}
function filterDeclaredOptions(options, declaredValues = []) {
  const allowedIds = normalizeOptionIds(declaredValues);
  if (!allowedIds.length) {
    return options;
  }
  return options.filter((option) => allowedIds.includes(option.id));
}
function getModelManagerSources(tool) {
  const config = getModelManagerConfig(tool);
  if (!Array.isArray(config?.sources)) {
    return DEFAULT_SOURCE_OPTIONS;
  }
  const sources = config.sources
    .map((entry) => ({
      id: String(entry?.id || '').trim(),
      label: String(entry?.label || entry?.id || '').trim(),
    }))
    .filter((entry) => entry.id && entry.label);
  return sources.length ? sources : DEFAULT_SOURCE_OPTIONS;
}
function getToolModelTypeOptions(tool) {
  return filterDeclaredOptions(MODEL_TYPE_OPTIONS, getModelManagerConfig(tool)?.allowedModelTypes);
}
function getToolTaskOptions(tool, sourceId) {
  if (!['huggingface', 'tabby'].includes(sourceId)) {
    return [];
  }
  return filterDeclaredOptions(TASK_OPTIONS, getModelManagerConfig(tool)?.allowedTaskTypes);
}
function getToolDefaults(tool) {
  const config = getModelManagerConfig(tool);
  const sourceOptions = getModelManagerSources(tool);
  const modelTypeOptions = getToolModelTypeOptions(tool);
  const taskOptions = filterDeclaredOptions(TASK_OPTIONS, config?.allowedTaskTypes);
  const firstSourceId = sourceOptions[0]?.id || 'huggingface';
  const requestedSource = String(config?.defaults?.source || firstSourceId).trim();
  const requestedModelType = String(config?.defaults?.modelType || modelTypeOptions[0]?.id || 'all').trim().toLowerCase();
  const requestedTaskType = String(config?.defaults?.taskType || taskOptions[0]?.id || (firstSourceId === 'ollama' ? 'all' : 'image-generation')).trim().toLowerCase();
  return {
    modelType: modelTypeOptions.some((entry) => entry.id === requestedModelType) ? requestedModelType : modelTypeOptions[0]?.id || 'all',
    source: sourceOptions.some((entry) => entry.id === requestedSource) ? requestedSource : firstSourceId,
    taskType: taskOptions.some((entry) => entry.id === requestedTaskType) ? requestedTaskType : taskOptions[0]?.id || (firstSourceId === 'ollama' ? 'all' : 'image-generation'),
  };
}
function getPackageNoResultsMessage(tool, query, sourceLabel) {
  const toolId = String(tool?.id || '').trim().toLowerCase();
  const searchLabel = query ? `No ${sourceLabel} results matched "${query}".` : `No ${sourceLabel} package results were found.`;
  if (toolId === 'audiocraft-webui') {
    return `${searchLabel} Try an exact supported repo such as facebook/musicgen-medium, facebook/musicgen-melody, or facebook/audiogen-medium.`;
  }
  if (toolId === 'wan21-webui') {
    return `${searchLabel} Try Wan2.1, Wan-AI, or a known folder repo such as Wan-AI/Wan2.1-T2V-1.3B.`;
  }
  if (toolId === 'upscayl') {
    return `${searchLabel} Bundled and local Upscayl models appear under Downloaded Models. Search by model name or repository ID and select a matching .param and .bin pair.`;
  }
  return '';
}
function normalizeMatchKey(value) {
  return String(value || '').trim().replace(/[\\/]+/g, '/').toLowerCase();
}
function getRemoteMatchKeys(remoteItem) {
  if (remoteItem?.source === 'ollama') {
    return [remoteItem?.downloadPlan?.recommendedArtifactPath, remoteItem?.fileName, remoteItem?.name]
      .map((value) => normalizeMatchKey(value))
      .filter(Boolean);
  }
  return [remoteItem?.downloadIdentity].map((value) => normalizeMatchKey(value)).filter(Boolean);
}
function matchingLocalModel(remoteItem, localModels) {
  if (remoteItem?.downloadPlan?.runnable === false) {
    return null;
  }
  const remoteKeys = getRemoteMatchKeys(remoteItem);
  if (!remoteKeys.length) {
    return null;
  }
  return (localModels || []).find((model) => {
    if (model.damaged || model.incomplete || model.downloaded === false) return false;
    const localKeys = remoteItem?.source === 'ollama'
      ? [model?.relativePath, model?.fileName, model?.name]
      : [model?.downloadIdentity, model?.metadata?.downloadIdentity];
    return localKeys.map((value) => normalizeMatchKey(value)).filter(Boolean).some((key) => remoteKeys.includes(key));
  }) || null;
}
function mergeRemoteItems(currentItems, nextItems) {
  const merged = [...currentItems];
  const knownIds = new Set(currentItems.map((item) => item.id));
  for (const item of nextItems) {
    if (knownIds.has(item.id)) {
      continue;
    }
    knownIds.add(item.id);
    merged.push(item);
  }
  return merged;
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
  if (preflight?.spaceNote) return preflight.spaceNote + ' Available space is low. Continue?';
  if (preflight?.sizeKnown) {
    return `${subject} needs about ${formatBytes(preflight.requiredBytes)}. Only ${formatBytes(preflight.availableBytes)} is free on ${preflight.mount}, so this would leave less than 10% free. Continue?`;
  }
  return `${subject} may leave ${preflight.mount} very low on free space, and Local AI Hub could not confirm the file size first. Continue?`;
}
function badgeClass(tone) {
  if (tone === 'good') {
    return 'border-emerald-400/25 bg-emerald-400/10 text-emerald-100';
  }
  if (tone === 'warn') {
    return 'border-amber-400/25 bg-amber-400/10 text-amber-100';
  }
  if (tone === 'danger') {
    return 'border-rose-400/25 bg-rose-400/10 text-rose-100';
  }
  return 'border-white/10 bg-white/5 text-slate-300';
}
function PreviewFallback({ source }) {
  return (
    <div className="flex h-full w-full items-center justify-center bg-slate-950/50 text-sm font-semibold uppercase tracking-[0.22em] text-slate-500">
      {source === 'ollama' ? 'OLL' : source === 'civitai' ? 'CV' : source === 'tabby' ? 'TB' : 'HF'}
    </div>
  );
}
function ModelPreview({ item }) {
  const [imageFailed, setImageFailed] = useState(false);
  const safePreviewUrl = useMemo(() => (isSafeModelPreviewUrl(item.previewUrl) ? item.previewUrl : ''), [item.previewUrl]);
  useEffect(() => {
    setImageFailed(false);
  }, [safePreviewUrl]);
  if (!safePreviewUrl || imageFailed) {
    return <PreviewFallback source={item.source} />;
  }
  return (
    <img
      alt={item.name}
      className="h-full w-full object-cover"
      onError={() => setImageFailed(true)}
      src={safePreviewUrl}
    />
  );
}
function isSafeModelSourceUrl(value) {
  return isSafeModelPreviewUrl(value);
}
function getDownloadKey(item) {
  return [item?.id, item?.selectedArtifactChoiceId || item?.downloadIdentity || item?.fileName].filter(Boolean).join('::') || item?.name || 'model-download';
}
function isModelConflictMessage(message) {
  return /different model named|cannot confirm it is the same model|will not overwrite|already exists in .*same model|destination filename/i.test(String(message || ''));
}
function isModelCancellationMessage(message) {
  return /download (was )?cancelled|cancelled before installation completed|canceled before installation completed/i.test(String(message || ''));
}
function buildConflictMessage(message) {
  const detail = String(message || '').trim();
  const guidance = 'A different model already uses this destination filename. Choose another artifact or version, refresh local inventory, or rename the existing file outside Local AI Hub if you are sure it is not needed.';
  return detail ? `${guidance} ${detail}` : guidance;
}
function ModelCard({
  artifactChoiceId,
  conflict,
  deleteBusy,
  cancelBusy,
  downloadBusy,
  downloadProgress,
  item,
  localMatch,
  onArtifactChange,
  onClearConflict,
  onDelete,
  onDownload,
  onCancelDownload,
  onOpenSourceLink,
  onRefreshLocal,
}) {
  const artifactChoices = getArtifactChoices(item);
  const selectedChoice = getSelectedArtifactChoice(item, artifactChoiceId);
  const selectedArtifact = item.downloadPlan?.recommendedArtifactPath || item.installRelativePath || item.artifactPath || item.fileName || selectedChoice?.label || '';
  const requiredArtifacts = item.downloadPlan?.requiredArtifacts || [];
  const optionalArtifacts = item.downloadPlan?.optionalArtifacts || [];
  const artifactStatus = item.downloadPlan?.runnable === false ? 'Blocked' : item.downloadPlan?.planType === 'package' ? 'Package' : item.downloadPlan?.warning ? 'Possible' : 'Selected';
  const targetDirectory = item.downloadPlan?.targetDirectory || item.downloadTarget || '';
  const artifactStatusClass = item.downloadPlan?.runnable === false
    ? 'border-rose-400/25 bg-rose-400/10 text-rose-100'
    : 'border-emerald-400/20 bg-emerald-400/10 text-emerald-100';
  const diskLabel = item.diskWarning?.tone === 'danger' ? 'Low space' : item.diskWarning?.tone === 'warn' ? 'Watch space' : 'Looks safe';
  const planMessage = item.downloadPlan?.blockingReason || item.downloadPlan?.warning || '';
  const sourceLabel = item.sourceLabel || item.source || 'Unknown source';
  const versionLabel = item.versionLabel || item.catalogVersionLabel || selectedChoice?.versionLabel || 'Not listed';
  const licenseLabel = item.license || 'Not listed';
  const safeModelPageUrl = isSafeModelSourceUrl(item.modelPageUrl || item.sourceUrl) ? (item.modelPageUrl || item.sourceUrl) : '';
  const safeArtifactUrl = isSafeModelSourceUrl(item.artifactUrl) ? item.artifactUrl : '';
  const unsupportedChoices = artifactChoices.filter((choice) => choice.disabled);
  const downloadActive = downloadBusy || Boolean(downloadProgress);

  return (
    <article className="rounded-[24px] border border-white/10 bg-slate-950/35 p-3">
      <div className="flex gap-3">
        <div className="h-20 w-28 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-white/5 sm:h-24 sm:w-36">
          <ModelPreview item={item} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="min-w-0 truncate text-base font-semibold text-white" title={item.name}>{item.name}</h4>
            {item.catalogEntityLabel ? (
              <span className="status-pill border-cyan-400/20 bg-cyan-400/10 text-cyan-100">{item.catalogEntityLabel}</span>
            ) : null}
            <span className="status-pill border-white/10 bg-white/5 text-slate-300">{item.modelType}</span>
            {item.artifactLabel && item.artifactLabel !== item.modelType ? (
              <span className="status-pill border-cyan-400/20 bg-cyan-400/10 text-cyan-100">{item.artifactLabel}</span>
            ) : null}
            {item.downloadPlan?.runnable === false ? (
              <span className="status-pill border-rose-400/25 bg-rose-400/10 text-rose-100">Not compatible</span>
            ) : null}
            {item.hardwareFit ? <span className={`status-pill ${badgeClass(item.hardwareFit.tone)}`}>{item.hardwareFit.label}</span> : null}
            {item.highVramWarning ? (
              <span className="status-pill border-rose-400/25 bg-rose-400/10 text-rose-100">{item.highVramWarning.warningLabel}</span>
            ) : null}
            {localMatch ? <span className="status-pill border-emerald-400/20 bg-emerald-400/10 text-emerald-100">Downloaded</span> : null}
          </div>
          <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-300">{item.description}</p>
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-slate-300">
            <span className="status-pill border-white/10 bg-white/5 text-slate-300">Source: {sourceLabel}</span>
            <span className="status-pill border-white/10 bg-white/5 text-slate-300">Version: {versionLabel}</span>
            <span className="status-pill border-white/10 bg-white/5 text-slate-300">License: {licenseLabel}</span>
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Artifact</p>
          <span className={`status-pill ${artifactStatusClass}`}>{artifactStatus}</span>
        </div>
        {artifactChoices.length > 1 ? (
          <label className="mt-2 block">
            <span className="sr-only">Choose model artifact or version</span>
            <select
              className="store-input w-full"
              title={selectedChoice?.label}
              onChange={(event) => onArtifactChange(item, event.target.value)}
              value={selectedChoice?.id || ''}
            >
              {artifactChoices.map((choice) => (
                <option disabled={choice.disabled} key={choice.id} value={choice.id}>
                  {[choice.recommended ? 'Recommended' : '', choice.label, choice.sizeBytes ? formatBytes(choice.sizeBytes) : choice.sizeLabel || ''].filter(Boolean).join(' | ')}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="mt-1 truncate text-sm font-medium text-white" title={selectedArtifact || 'No compatible artifact selected'}>{selectedArtifact || 'No compatible artifact selected'}</p>
        )}
        <p className="mt-1 text-xs leading-5 text-slate-400">
          {item.downloadPlan?.planType === 'package' ? [item.artifactLabel || 'Package', item.downloadPlan?.packageName].filter(Boolean).join(' | ') : item.artifactLabel || item.modelType || 'Model artifact'}
          {selectedChoice?.sizeBytes ? ` | ${formatBytes(selectedChoice.sizeBytes)}` : item.sizeBytes ? ` | ${formatBytes(item.sizeBytes)}` : ''}
        </p>
        {selectedChoice?.reason ? <p className="mt-1 text-xs leading-5 text-amber-100">{selectedChoice.reason}</p> : null}
        {unsupportedChoices.length ? (
          <p className="mt-1 text-xs leading-5 text-slate-500">{unsupportedChoices.length} incompatible artifact{unsupportedChoices.length === 1 ? '' : 's'} hidden from download choices by the selected tool and filters.</p>
        ) : null}
      </div>

      {item.highVramWarning ? (
        <div className="mt-3 rounded-2xl border border-rose-400/20 bg-rose-400/10 px-3 py-2 text-xs leading-5 text-rose-100">
          {item.highVramWarning.warningMessage}
        </div>
      ) : null}
      {planMessage ? (
        <div className={`mt-3 rounded-2xl border px-3 py-2 text-xs leading-5 ${item.downloadPlan?.blockingReason ? 'border-rose-400/20 bg-rose-400/10 text-rose-100' : 'border-amber-400/25 bg-amber-400/10 text-amber-100'}`}>
          {planMessage}
        </div>
      ) : null}
      {conflict ? (
        <div className="mt-3 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs leading-5 text-amber-50">
          <p className="font-semibold text-amber-100">Destination conflict</p>
          <p className="mt-1">{conflict.message}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {artifactChoices.length > 1 ? <span className="status-pill border-amber-300/25 bg-amber-300/10 text-amber-50">Choose another artifact or version above</span> : null}
            <button className="ghost-button" onClick={onRefreshLocal} type="button">Refresh inventory</button>
            <button className="ghost-button" onClick={() => onClearConflict(item)} type="button">Dismiss</button>
          </div>
        </div>
      ) : null}

      <details className="mt-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-300">
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Provenance, package, fit, and target details</summary>
        <div className="model-details mt-3 grid gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Source</p>
            <p className="mt-1 text-sm font-medium text-white">{sourceLabel}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {safeModelPageUrl ? <button className="ghost-button" onClick={() => onOpenSourceLink(safeModelPageUrl)} type="button">Model page</button> : null}
              {safeArtifactUrl ? <button className="ghost-button" onClick={() => onOpenSourceLink(safeArtifactUrl)} type="button">Artifact file</button> : null}
            </div>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Version / license</p>
            <p className="mt-1 text-sm font-medium text-white">{versionLabel}</p>
            <p className="mt-1 text-xs leading-5 text-slate-400">License: {licenseLabel}</p>
          </div>
          {item.catalogParentLabel || item.catalogContext ? (
            <div>
              <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Package source</p>
              <p className="mt-1 text-sm font-medium text-white">{item.catalogParentLabel ? `From ${item.catalogParentLabel}` : item.catalogContext}</p>
              {item.catalogParentLabel && item.catalogContext ? <p className="mt-1 text-xs leading-5 text-slate-400">{item.catalogContext}</p> : null}
            </div>
          ) : null}
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Required files</p>
            <p className="mt-1 break-words text-xs leading-5 text-slate-400">
              {requiredArtifacts.length ? requiredArtifacts.join(', ') : 'Selected artifact only'}{optionalArtifacts.length ? ' | Optional: ' + optionalArtifacts.map((artifact) => artifact.path || artifact.fileName).filter(Boolean).join(', ') : ' | Optional: none'}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Install target</p>
            <p className="mt-1 break-all text-xs leading-5 text-slate-400">{targetDirectory || 'No compatible install folder for this target.'}</p>
            {item.installRelativePath ? <p className="mt-1 break-all text-xs leading-5 text-slate-400">Save as: {item.installRelativePath}</p> : null}
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Target</p>
            <p className="mt-1 text-sm font-medium text-white">{item.targetToolName || item.toolId || 'Selected tool'}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Artifact / size</p>
            <p className="mt-1 text-sm font-medium text-white">{selectedArtifact || 'No compatible artifact'}</p>
            <p className="mt-1 text-xs leading-5 text-slate-400">{item.sizeBytes ? formatBytes(item.sizeBytes) : item.sizeLabel || 'Unknown size'}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Hardware fit</p>
            <p className="mt-1 text-sm font-medium text-white">{item.hardwareFit?.label || 'Unknown'}</p>
            <p className="mt-1 text-xs leading-5 text-slate-400">{item.hardwareFit?.message || 'No GPU fit estimate yet.'}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Disk headroom</p>
            <p className="mt-1 text-sm font-medium text-white">{diskLabel}</p>
            <p className="mt-1 text-xs leading-5 text-slate-400">{item.diskWarning?.message || 'This download should leave enough free space on the target drive.'}</p>
          </div>
        </div>
      </details>

      {downloadProgress ? (
        <div className="mt-3 rounded-2xl border border-cyan-300/20 bg-cyan-300/10 px-3 py-2 text-sm text-cyan-50">
          <div className="flex items-center justify-between gap-3">
            <span>{downloadProgress.message}</span>
            <span>{Number.isFinite(downloadProgress.percent) ? `${downloadProgress.percent}%` : '...'}</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-950/40">
            <div
              className="h-full rounded-full bg-cyan-300 transition-all"
              style={{ width: `${Math.max(5, Math.min(100, downloadProgress.percent || 5))}%` }}
            />
          </div>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {localMatch ? (
          <button className="ghost-button" disabled={deleteBusy} onClick={() => onDelete(localMatch, item)} type="button">
            {deleteBusy ? 'Deleting...' : 'Delete'}
          </button>
        ) : (
          <>
            <button className="primary-button" disabled={item.downloadPlan?.runnable === false || downloadActive} onClick={() => onDownload(item)} type="button">
              {item.downloadPlan?.runnable === false ? 'Not compatible' : downloadActive ? 'Downloading...' : 'Download'}
            </button>
            {downloadActive ? (
              <button className="ghost-button border-amber-300/30 text-amber-100" disabled={cancelBusy} onClick={() => onCancelDownload(item)} type="button">
                {cancelBusy ? 'Cancelling...' : 'Cancel'}
              </button>
            ) : null}
          </>
        )}
      </div>
    </article>
  );
}
export default function ModelManager({ isActive = true, tools, onToast }) {
  const modelTools = useMemo(() => (tools || []).filter((tool) => getModelManagerConfig(tool)), [tools]);
  const [selectedToolId, setSelectedToolId] = useState(modelTools[0]?.id || '');
  const [selectedSource, setSelectedSource] = useState(getToolDefaults(modelTools[0]).source);
  const [search, setSearch] = useState('');
  const [browseLoading, setBrowseLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [localLoading, setLocalLoading] = useState(false);
  const [remoteItems, setRemoteItems] = useState([]);
  const [catalogState, setCatalogState] = useState({ error: null, query: '', source: '' });
  const [localModels, setLocalModels] = useState([]);
  const [settings, setSettings] = useState({ civitaiApiKey: '', civitaiCredentialSource: 'missing', civitaiEnvVarName: 'CIVITAI_API_KEY', hasCivitaiApiKey: false, hasSavedCivitaiApiKey: false });
  const [civitaiApiKeyDraft, setCivitaiApiKeyDraft] = useState('');
  const [downloadProgressMap, setDownloadProgressMap] = useState({});
  const [downloadBusyMap, setDownloadBusyMap] = useState({});
  const [cancelBusyMap, setCancelBusyMap] = useState({});
  const [selectedArtifactMap, setSelectedArtifactMap] = useState({});
  const [conflictMap, setConflictMap] = useState({});
  const [pagination, setPagination] = useState(EMPTY_PAGINATION);
  const [remoteCatalogPage, setRemoteCatalogPage] = useState(1);
  const [modelType, setModelType] = useState(getToolDefaults(modelTools[0]).modelType);
  const [sort, setSort] = useState('most-downloaded');
  const [includeIncompatible, setIncludeIncompatible] = useState(false);
  const [taskType, setTaskType] = useState(getToolDefaults(modelTools[0]).taskType);
  const [deleteBusyId, setDeleteBusyId] = useState(null);
  const activeRef = useRef(isActive);
  const viewRef = useRef(null);
  const refreshBrowseRef = useRef(null);
  const viewKey = JSON.stringify([selectedToolId, selectedSource, modelType, sort, taskType, includeIncompatible]);
  viewRef.current = viewKey;
  const browseIpcRequestIdRef = useRef(null);
  const browseRequestIdRef = useRef(0);
  const localIpcRequestIdRef = useRef(null);
  const localRequestIdRef = useRef(0);
  const inventoryVersionRef = useRef(0);
  const selectedTool = modelTools.find((tool) => tool.id === selectedToolId) || null;
  const sourceOptions = getModelManagerSources(selectedTool);
  const modelTypeOptions = getToolModelTypeOptions(selectedTool);
  const taskOptions = getToolTaskOptions(selectedTool, selectedSource);
  const taskFilteringEnabled = ['huggingface', 'tabby'].includes(selectedSource);
  const taskOptionsVisible = taskFilteringEnabled && taskOptions.length > 1;
  const effectiveTaskType = taskFilteringEnabled ? (taskOptions.length ? taskType : getToolDefaults(selectedTool).taskType) : 'all';
  const filterOptionsVisible = selectedSource !== 'ollama' && modelTypeOptions.length > 1;
  const remoteCatalogTotalPages = Math.max(1, Math.ceil(remoteItems.length / REMOTE_CATALOG_PAGE_SIZE));
  const currentRemoteCatalogPage = clampPaginationPage(remoteCatalogPage, remoteCatalogTotalPages);
  const pagedRemoteItems = useMemo(
    () => getPaginatedItems(remoteItems, currentRemoteCatalogPage, REMOTE_CATALOG_PAGE_SIZE),
    [currentRemoteCatalogPage, remoteItems],
  );
  function applyToolDefaults(toolId) {
    const tool = modelTools.find((entry) => entry.id === toolId) || null;
    const defaults = getToolDefaults(tool);
    localRequestIdRef.current += 1;
    setLocalModels([]);
    setLocalLoading(false);
    setSelectedToolId(toolId);
    setSelectedSource(defaults.source);
    setModelType(defaults.modelType);
    setTaskType(defaults.taskType);
    setSearch('');
    setRemoteCatalogPage(1);
    browseRequestIdRef.current += 1;
    setRemoteItems([]);
    setSelectedArtifactMap({});
    setConflictMap({});
    setCatalogState({ error: null, query: '', source: defaults.source });
    setPagination(EMPTY_PAGINATION);
  }
  async function loadSettings() {
    const result = await window.localAIHub.getModelSettings();
    if (!activeRef.current) {
      return;
    }
    if (result?.ok) {
      setSettings(result.data || { civitaiApiKey: '', civitaiCredentialSource: 'missing', civitaiEnvVarName: 'CIVITAI_API_KEY', hasCivitaiApiKey: false, hasSavedCivitaiApiKey: false });
      setCivitaiApiKeyDraft('');
    }
  }
  async function loadLocalModels(toolId = selectedToolId) {
    if (!activeRef.current) {
      return;
    }
    if (!toolId) {
      localRequestIdRef.current += 1;
      const ipcRequestId = localIpcRequestIdRef.current;
      localIpcRequestIdRef.current = null;
      if (ipcRequestId) {
        window.localAIHub.cancelModelBrowse(ipcRequestId).catch(() => null);
      }
      setLocalModels([]);
      return;
    }
    const requestView = viewRef.current;
    const requestId = localRequestIdRef.current + 1;
    localRequestIdRef.current = requestId;
    const previousIpcRequestId = localIpcRequestIdRef.current;
    const ipcRequestId = `model-local-${Date.now()}-${requestId}`;
    localIpcRequestIdRef.current = ipcRequestId;
    if (previousIpcRequestId) {
      window.localAIHub.cancelModelBrowse(previousIpcRequestId).catch(() => null);
    }
    setLocalLoading(true);
    try {
      const result = await window.localAIHub.listLocalModels({ requestId: ipcRequestId, toolId, forceRefresh: true });
      if (!activeRef.current || requestView !== viewRef.current || requestId !== localRequestIdRef.current) {
        return;
      }
      if (result?.canceled) {
        return;
      }
      if (result?.ok) {
        inventoryVersionRef.current += 1;
        setLocalModels(result.data || []);
      } else {
        onToast(result?.message || 'Local AI Hub could not load local models for that tool.', 'error');
        setLocalModels([]);
      }
    } catch (error) {
      if (!activeRef.current || requestView !== viewRef.current || requestId !== localRequestIdRef.current || error?.name === 'AbortError') {
        return;
      }
      onToast(error?.message || 'Local AI Hub could not load local models for that tool.', 'error');
      setLocalModels([]);
    } finally {
      if (localIpcRequestIdRef.current === ipcRequestId) {
        localIpcRequestIdRef.current = null;
      }
      if (activeRef.current && requestId === localRequestIdRef.current) {
        setLocalLoading(false);
      }
    }
  }
  async function browse(options = {}) {
    if (!activeRef.current) {
      return;
    }
    const toolId = options.toolId || selectedToolId;
    const source = options.source || selectedSource;
    const append = Boolean(options.append);
    const query = options.query !== undefined ? options.query : search;
    if (!toolId) {
      browseRequestIdRef.current += 1;
      setRemoteItems([]);
      setLocalModels([]);
      setSelectedArtifactMap({});
      setConflictMap({});
      setPagination(EMPTY_PAGINATION);
      setRemoteCatalogPage(1);
      setCatalogState({ error: null, query: '', source: selectedSource });
      return;
    }
    if (append) {
      setLoadingMore(true);
    } else {
      setBrowseLoading(true);
      if(source!==catalogState.source)setRemoteItems([]);
      setPagination(EMPTY_PAGINATION);
      setRemoteCatalogPage(1);
      setCatalogState({ error: null, query, source });
    }
    const requestView = viewRef.current;
    const inventoryRequestId = localRequestIdRef.current;
    const inventoryVersion = inventoryVersionRef.current;
    const requestId = browseRequestIdRef.current + 1;
    browseRequestIdRef.current = requestId;
    const previousIpcRequestId = browseIpcRequestIdRef.current;
    const ipcRequestId = `model-catalog-${Date.now()}-${requestId}`;
    browseIpcRequestIdRef.current = ipcRequestId;
    if (previousIpcRequestId) {
      window.localAIHub.cancelModelBrowse(previousIpcRequestId).catch(() => null);
    }
    logRendererActionDiagnostic('model-manager-search', 'start', { append, queryLength: String(query || '').trim().length, source, toolId });
    try {
      const result = await window.localAIHub.browseModels({
        cursor: options.cursor || null,
        modelType,
        page: options.page || 1,
        query,
        sort,
        source,
        taskType: effectiveTaskType,
        includeIncompatible,
        toolId,
        requestId: ipcRequestId,
      });
      if (!activeRef.current || requestView !== viewRef.current || requestId !== browseRequestIdRef.current) {
        return;
      }
      if (result?.canceled) {
        return;
      }
      if (!result?.ok) {
        const message = result?.message || 'Local AI Hub could not load remote models right now.';
        logRendererActionDiagnostic('model-manager-search', 'failure', { append, message, source, toolId }, 'warn');
        onToast(message, 'error');
        if (!append) {
          setRemoteItems([]);
          setPagination(EMPTY_PAGINATION);
          setRemoteCatalogPage(1);
          setCatalogState({ error: message, query, source });
        }
        return;
      }
      const nextItems = result.data?.items || [];
      logRendererActionDiagnostic('model-manager-search', 'success', { append, itemCount: nextItems.length, source, toolId });
      setRemoteItems((current) => (append ? mergeRemoteItems(current, nextItems) : nextItems));
      if (!append) {
        setSelectedArtifactMap({});setConflictMap({});
        setCatalogState({ error: null, query, source });
      }
      if (inventoryRequestId === localRequestIdRef.current && inventoryVersion === inventoryVersionRef.current) {
        setLocalModels(result.data?.localModels || []);
      }
      setPagination(result.data?.pagination || EMPTY_PAGINATION);
      if (result.data?.settings) {
        setSettings(result.data.settings);
        setCivitaiApiKeyDraft('');
      }
    } catch (error) {
      if (!activeRef.current || requestView !== viewRef.current || requestId !== browseRequestIdRef.current || error?.name === 'AbortError') {
        return;
      }
      const message = error?.message || 'Local AI Hub could not load remote models right now.';
      logRendererActionDiagnostic('model-manager-search', 'failure', { append, message, source, toolId }, 'warn');
      onToast(message, 'error');
      if (!append) {
        setRemoteItems([]);
        setPagination(EMPTY_PAGINATION);
        setRemoteCatalogPage(1);
        setCatalogState({ error: message, query, source });
      }
    } finally {
      if (browseIpcRequestIdRef.current === ipcRequestId) {
        browseIpcRequestIdRef.current = null;
      }
      if (activeRef.current && requestId === browseRequestIdRef.current) {
        setBrowseLoading(false);
        setLoadingMore(false);
      }
    }
  }

  refreshBrowseRef.current = () => browse({ page: 1, cursor: null });

  async function handleLoadMore() {
    if (!pagination.hasMore) {
      return;
    }
    await browse({
      append: true,
      cursor: pagination.nextCursor,
      page: pagination.nextPage || 1,
      query: catalogState.query,
    });
  }
  useEffect(() => {
    activeRef.current = isActive;
    if (!isActive) {
      browseRequestIdRef.current += 1;
      const ipcRequestId = browseIpcRequestIdRef.current;
      const localIpcRequestId = localIpcRequestIdRef.current;
      browseIpcRequestIdRef.current = null;
      localIpcRequestIdRef.current = null;
      localRequestIdRef.current += 1;
      if (ipcRequestId) {
        window.localAIHub.cancelModelBrowse(ipcRequestId).catch(() => null);
      }
      if (localIpcRequestId) {
        window.localAIHub.cancelModelBrowse(localIpcRequestId).catch(() => null);
      }
      setBrowseLoading(false);
      setLoadingMore(false);
      setLocalLoading(false);
      return undefined;
    }

    return () => {
      activeRef.current = false;
      browseRequestIdRef.current += 1;
      const ipcRequestId = browseIpcRequestIdRef.current;
      const localIpcRequestId = localIpcRequestIdRef.current;
      browseIpcRequestIdRef.current = null;
      localIpcRequestIdRef.current = null;
      localRequestIdRef.current += 1;
      if (ipcRequestId) {
        window.localAIHub.cancelModelBrowse(ipcRequestId).catch(() => null);
      }
      if (localIpcRequestId) {
        window.localAIHub.cancelModelBrowse(localIpcRequestId).catch(() => null);
      }
    };
  }, [isActive]);

  useEffect(() => {
    if (!isActive) {
      return undefined;
    }
    loadSettings();
    const unsubscribe = window.localAIHub.onModelDownloadProgress((payload) => {
      setDownloadProgressMap((current) => ({
        ...current,
        [payload.downloadId]: payload,
      }));
      if (payload.percent >= 100) {
        window.setTimeout(() => {
          setDownloadProgressMap((current) => {
            const next = { ...current };
            delete next[payload.downloadId];
            return next;
          });
        }, 2500);
      }
    });
    return () => unsubscribe();
  }, [isActive]);
  useEffect(() => {
    if (isActive) loadLocalModels(selectedToolId);
  }, [isActive, selectedToolId]);
  useEffect(() => {
    setRemoteCatalogPage(1);
    setSelectedArtifactMap({});
    setConflictMap({});
  }, [modelType, search, selectedSource, selectedToolId, sort, taskType, includeIncompatible]);

  useEffect(() => {
    setRemoteCatalogPage((page) => clampPaginationPage(page, remoteCatalogTotalPages));
  }, [remoteCatalogTotalPages]);

  useEffect(() => {
    const nextToolId = modelTools[0]?.id || '';
    const hasSelectedTool = modelTools.some((tool) => tool.id === selectedToolId);
    if (!hasSelectedTool && nextToolId) {
      applyToolDefaults(nextToolId);
    }
  }, [modelTools, selectedToolId]);
  useEffect(() => {
    if (!isActive) {
      return;
    }
    if (!selectedToolId || !selectedTool) {
      browseRequestIdRef.current += 1;
      setRemoteItems([]);
      setLocalModels([]);
      setSelectedArtifactMap({});
      setConflictMap({});
      setPagination(EMPTY_PAGINATION);
      setRemoteCatalogPage(1);
      setCatalogState({ error: null, query: '', source: selectedSource });
      return;
    }
    const defaults = getToolDefaults(selectedTool);
    const supportedSources = getModelManagerSources(selectedTool);
    const hasSelectedSource = supportedSources.some((entry) => entry.id === selectedSource);
    if (!hasSelectedSource) {
      setSelectedSource(defaults.source);
      return;
    }
    const supportedModelTypes = getToolModelTypeOptions(selectedTool);
    if (supportedModelTypes.length && !supportedModelTypes.some((entry) => entry.id === modelType)) {
      setModelType(defaults.modelType);
      return;
    }
    const supportedTaskTypes = getToolTaskOptions(selectedTool, selectedSource);
    if (supportedTaskTypes.length && !supportedTaskTypes.some((entry) => entry.id === taskType)) {
      setTaskType(defaults.taskType);
      return;
    }
    setPagination(EMPTY_PAGINATION);
    browse({ page: 1, cursor: null });
  }, [isActive, selectedTool, selectedToolId, selectedSource, modelType, sort, taskType, includeIncompatible]);
  function handleArtifactChange(item, choiceId) {
    setSelectedArtifactMap((current) => ({
      ...current,
      [item.id]: choiceId,
    }));
    setConflictMap((current) => {
      if (!current[item.id]) {
        return current;
      }
      const next = { ...current };
      delete next[item.id];
      return next;
    });
  }
  function clearConflict(item) {
    setConflictMap((current) => {
      if (!current[item.id]) {
        return current;
      }
      const next = { ...current };
      delete next[item.id];
      return next;
    });
  }
  function registerConflict(item, message) {
    setConflictMap((current) => ({
      ...current,
      [item.id]: {
        message: buildConflictMessage(message),
        rawMessage: message || '',
      },
    }));
  }
  async function handleOpenSourceLink(url) {
    if (!isSafeModelSourceUrl(url)) {
      onToast('Local AI Hub refused to open that model link because it is not a trusted HTTPS provider URL.', 'error');
      return;
    }
    try {
      const result = await window.localAIHub.openModelSourceLink(url);
      if (!result?.ok) {
        onToast(result?.message || 'Local AI Hub could not open that model link.', 'error');
      }
    } catch (error) {
      onToast(error?.message || 'Local AI Hub could not open that model link.', 'error');
    }
  }
  async function handleDownload(item) {
    const operationView = viewRef.current;
    const selectedItem = buildSelectedCatalogItem(item, selectedArtifactMap[item.id]);
    const subject = selectedItem?.name || selectedItem?.fileName || 'This model';
    const downloadId = getDownloadKey(selectedItem);
    if (downloadBusyMap[downloadId]) {
      return;
    }
    clearConflict(selectedItem);
    setDownloadBusyMap((current) => ({
      ...current,
      [downloadId]: true,
    }));
    let cancelledDownload = false;
    try {
      const preflightResult = await window.localAIHub.getModelDownloadPreflight({
        ...selectedItem,
        toolId: selectedToolId,
      });
      if (!preflightResult?.ok) {
        const message = preflightResult?.message || 'Local AI Hub could not check disk space for that model download.';
        if (isModelConflictMessage(message)) {
          registerConflict(selectedItem, message);
        } else if (isModelCancellationMessage(message)) {
          cancelledDownload = true;
          onToast(message, 'info');
        } else {
          onToast(message, 'error');
        }
        return;
      }
      const preflight = preflightResult.data;
      if (preflight?.blocked) {
        onToast(buildBlockedDiskMessage(subject, preflight), 'error');
        return;
      }
      let lowDiskConfirmed = false;
      if (preflight?.requiresConfirmation) {
        lowDiskConfirmed = window.confirm(buildLowDiskConfirmationMessage(subject, preflight));
        if (!lowDiskConfirmed) {
          return;
        }
      }
      const result = await window.localAIHub.downloadModel({
        ...selectedItem,
        lowDiskConfirmed,
        toolId: selectedToolId,
      });
      if (!result?.ok) {
        const message = result?.message || 'Local AI Hub could not download that model.';
        if (isModelConflictMessage(message)) {
          registerConflict(selectedItem, message);
        } else if (isModelCancellationMessage(message)) {
          cancelledDownload = true;
          onToast(message, 'info');
        } else {
          onToast(message, 'error');
        }
        return;
      }
      clearConflict(selectedItem);
      onToast(result.data?.message || `${selectedItem.name} was downloaded.`, 'success');
      if (activeRef.current && operationView === viewRef.current) {
        localRequestIdRef.current += 1;
        setLocalLoading(false);
        setLocalModels(result.data?.localModels || []);
        refreshBrowseRef.current();
      }
    } catch (error) {
      onToast(error?.message || 'Local AI Hub could not download that model.', 'error');
    } finally {
      setDownloadBusyMap((current) => {
        const next = { ...current };
        delete next[downloadId];
        return next;
      });
      setCancelBusyMap((current) => {
        const next = { ...current };
        delete next[downloadId];
        return next;
      });
      if (cancelledDownload) {
        setDownloadProgressMap((current) => {
          const next = { ...current };
          delete next[selectedItem.id];
          delete next[downloadId];
          return next;
        });
      }
    }
  }
  async function handleCancelDownload(item) {
    const selectedItem = buildSelectedCatalogItem(item, selectedArtifactMap[item.id]);
    const downloadKey = getDownloadKey(selectedItem);
    if (cancelBusyMap[downloadKey]) {
      return;
    }
    setCancelBusyMap((current) => ({
      ...current,
      [downloadKey]: true,
    }));
    let keepCancelBusy = false;
    try {
      const result = await window.localAIHub.cancelModelDownload({
        downloadId: selectedItem.id,
        toolId: selectedToolId,
      });
      const message = result?.data?.message || result?.message || 'Download cancelled.';
      if (!result?.ok) {
        onToast(message, 'error');
        return;
      }
      if (result.data?.canceled === false) {
        setDownloadProgressMap((current) => {
          const next = { ...current };
          delete next[selectedItem.id];
          delete next[downloadKey];
          return next;
        });
        setDownloadBusyMap((current) => {
          const next = { ...current };
          delete next[downloadKey];
          return next;
        });
        onToast(message, 'info');
        return;
      }
      keepCancelBusy = true;
      setDownloadProgressMap((current) => ({
        ...current,
        [selectedItem.id]: {
          downloadId: selectedItem.id,
          message: 'Cancelling download...',
          percent: current[selectedItem.id]?.percent ?? current[downloadKey]?.percent ?? null,
        },
      }));
      onToast(message, 'info');
    } catch (error) {
      onToast(error?.message || 'Local AI Hub could not cancel that model download.', 'error');
    } finally {
      if (!keepCancelBusy) {
        setCancelBusyMap((current) => {
          const next = { ...current };
          delete next[downloadKey];
          return next;
        });
      }
    }
  }
  async function handleDelete(model, remoteItem = null) {
    const operationView = viewRef.current;
    const displayName = remoteItem?.name || model?.name || model?.fileName || 'this model';
    const toolName = selectedTool?.name || 'this tool';
    const deleteMessage =
      model.pairedFiles ? `Delete both files for ${displayName} from Upscayl?\n${model.pairedFiles.join('\n')}` :
      selectedToolId === 'ollama'
        ? `Delete ${displayName} from ${toolName}? Local AI Hub will run ollama rm and remove the local model.`
        : selectedToolId === 'invokeai'
          ? `Delete ${displayName} from ${toolName}? Local AI Hub will ask InvokeAI to unregister it and remove files that InvokeAI owns.`
          : `Delete ${displayName} from ${toolName}? This removes the downloaded model file from your PC.`;
    if (!window.confirm(deleteMessage)) {
      return;
    }
    setDeleteBusyId(model.id);
    try {
      const result = await window.localAIHub.deleteModel({
        ...model,
        toolId: selectedToolId,
      });
      if (!result?.ok) {
        onToast(result?.message || 'Local AI Hub could not delete that model.', 'error');
        return;
      }
      onToast(result.data?.message || `${displayName} was deleted.`, 'success');
      if (activeRef.current && operationView === viewRef.current) {
        localRequestIdRef.current += 1;
        setLocalLoading(false);
        setLocalModels(result.data?.localModels || []);
        refreshBrowseRef.current();
      }
    } catch (error) {
      onToast(error?.message || 'Local AI Hub could not delete that model.', 'error');
    } finally {
      setDeleteBusyId(null);
    }
  }

  async function handleSaveCivitaiKey(clearExisting = false) {
    const trimmedKey = civitaiApiKeyDraft.trim();
    if (!clearExisting && !trimmedKey) {
      onToast('Paste a CivitAI API key first, or use Clear key to remove the saved one.', 'error');
      return;
    }
    const result = await window.localAIHub.saveModelSettings({
      civitaiApiKey: clearExisting ? '' : trimmedKey,
    });
    if (!result?.ok) {
      onToast(result?.message || 'Local AI Hub could not save the CivitAI API key.', 'error');
      return;
    }
    setSettings(result.data?.settings || { civitaiApiKey: '', civitaiCredentialSource: !clearExisting && Boolean(trimmedKey) ? 'saved' : 'missing', civitaiEnvVarName: 'CIVITAI_API_KEY', hasCivitaiApiKey: !clearExisting && Boolean(trimmedKey), hasSavedCivitaiApiKey: !clearExisting && Boolean(trimmedKey) });
    setCivitaiApiKeyDraft('');
    onToast(result.data?.message || (clearExisting ? 'CivitAI API key removed.' : 'CivitAI API key saved.'), 'success');
  }
  if (!modelTools.length) {
    return (
      <section className="panel p-10 text-center">
        <p className="text-xs uppercase tracking-[0.28em] text-slate-500">Model Manager</p>
        <h3 className="mt-3 text-3xl font-semibold text-white">Install a supported tool first.</h3>
        <p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-slate-300">
          Model downloads are available once a supported model tool is installed or detected on this PC.
        </p>
      </section>
    );
  }
  const emptyQuery = String(catalogState.query || '').trim();
  const emptySource = catalogState.source || selectedSource;
  const selectedSourceLabel = sourceOptions.find((entry) => entry.id === emptySource)?.label || emptySource;
  const packageNoResultsMessage = getPackageNoResultsMessage(selectedTool, emptyQuery, selectedSourceLabel);
  const emptyCatalogMessage = catalogState.error
    ? `${catalogState.error} Previous catalog results were cleared for this search.`
    : pagination.hasMore && !remoteItems.length ? "No matches on the pages checked so far. Load more to continue searching."
    : packageNoResultsMessage
      ? packageNoResultsMessage
      : emptyQuery
        ? `No ${selectedSourceLabel} results matched "${emptyQuery}". Local AI Hub searched with the selected source and filters; try another source or a shorter model-family query.`
        : 'No catalog results matched this search. Try another query or filter.';
  return (
    <section className="model-workspace flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      <div className="panel flex-none p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-[0.22em] text-slate-500">Model Manager</p>
            <h3 className="mt-1 text-2xl font-semibold text-white">Browse live model catalogs with local fit checks</h3>
            {selectedSource === 'huggingface' ? (
              <details className="mt-1 max-w-md text-xs leading-5 text-slate-300">
                <summary className="w-fit cursor-pointer rounded text-cyan-300 hover:text-cyan-200 focus-visible:outline focus-visible:outline-2">
                  How Hugging Face keyword search works
                </summary>
                <p className="mt-2">
                  As you or a connected agent browse repositories, the Hub remembers filenames and names linked to files
                  in their READMEs. You can search those names later, even after restarting the Hub.
                </p>
                <p className="mt-1">
                  Your Windows profile keeps up to 2 MiB of index data across up to 512 repositories.
                  When either limit is reached, the oldest entries go first. Browsing a repository again can add it back.
                </p>
              </details>
            ) : (
              <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-300">
                Search remote catalogs, check compatibility, and download the right artifacts for each local tool.
              </p>
            )}
          </div>
          <div className="model-filters grid min-w-0 flex-1 gap-2">
            <select aria-label="Model target" title={selectedTool?.name} className="store-input" onChange={(event) => applyToolDefaults(event.target.value)} value={selectedToolId}>
              {modelTools.map((tool) => (
                <option key={tool.id} value={tool.id}>
                  {tool.name}
                </option>
              ))}
            </select>
            <select aria-label="Catalog source" className="store-input" onChange={(event) => setSelectedSource(event.target.value)} value={selectedSource}>
              {sourceOptions.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.label}
                </option>
              ))}
            </select>
            {['rvc', 'upscayl'].includes(selectedToolId) && (
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <input type="checkbox" checked={includeIncompatible} onChange={(event) => setIncludeIncompatible(event.target.checked)} />
                Include incompatible repositories
              </label>
            )}
            {filterOptionsVisible ? (
              <select aria-label="Artifact type" className="store-input" onChange={(event) => setModelType(event.target.value)} value={modelType}>
                {modelTypeOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : null}
            {taskOptionsVisible ? (
              <select aria-label="Task" className="store-input" onChange={(event) => setTaskType(event.target.value)} value={taskType}>
                {taskOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : null}
            <select aria-label="Sort results" title={SORT_OPTIONS.find(o=>o.id===sort)?.label} className="store-input" onChange={(event) => setSort(event.target.value)} value={sort}>
              {SORT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <div className="grid gap-2 sm:col-span-2 sm:grid-cols-[1fr,auto] xl:col-span-2">
              <input
                className="store-input"
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    browse({ page: 1, cursor: null, query: event.currentTarget.value });
                  }
                }}
                placeholder={selectedSource === 'ollama' ? 'Search Ollama models' : selectedSource === 'huggingface' ? 'Keyword, collection URL, or owner/repo filename' : 'Search remote catalogs'}
                type="search"
                value={search}
              />
              <button className="primary-button" disabled={browseLoading} onClick={() => browse({ page: 1, cursor: null })} type="button">
                {browseLoading ? 'Loading...' : 'Search'}
              </button>
            </div>
          </div>
        </div>
        {selectedSource === 'civitai' ? (
          <details className="mt-3 rounded-2xl border border-white/10 bg-slate-950/35 px-3 py-2 text-sm text-slate-300">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">CivitAI API key</summary>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div className="min-w-[260px] flex-1">
                <input
                  className="store-input"
                  onChange={(event) => setCivitaiApiKeyDraft(event.target.value)}
                  placeholder={settings.hasSavedCivitaiApiKey ? 'Saved in Windows Credential Manager. Paste a new key to replace it.' : 'Paste your CivitAI API key'}
                  type="password"
                  value={civitaiApiKeyDraft}
                />
              </div>
              <button className="ghost-button" onClick={() => handleSaveCivitaiKey()} type="button">
                Save key
              </button>
              {settings.hasSavedCivitaiApiKey ? (
                <button className="ghost-button" onClick={() => handleSaveCivitaiKey(true)} type="button">
                  Clear saved key
                </button>
              ) : null}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <p className="leading-5">Uses CIVITAI_API_KEY when present, otherwise Windows Credential Manager. Public browsing works without a key.</p>
              {settings.civitaiCredentialSource === 'environment' ? <span className="status-pill border-cyan-300/25 bg-cyan-300/10 text-cyan-100">Using environment variable</span> : null}
              {settings.civitaiCredentialSource === 'saved' ? <span className="status-pill border-emerald-400/20 bg-emerald-400/10 text-emerald-100">Saved</span> : null}
            </div>
          </details>
        ) : null}
      </div>
      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[280px,1fr]">
        <aside className="panel flex min-h-0 flex-col p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Downloaded</p>
              <h4 className="mt-1 text-lg font-semibold text-white">Downloaded models</h4>
            </div>
            <button className="ghost-button" disabled={localLoading} onClick={() => loadLocalModels()} type="button">
              {localLoading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
          <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pb-4 pr-1">
            {localModels.length ? (
              localModels.map((model) => (
                <div key={model.id} className="rounded-2xl border border-white/10 bg-white/5 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 truncate text-sm font-semibold text-white" title={model.name}>{model.name}</p>
                    <span className="status-pill border-white/10 bg-slate-950/40 text-slate-300">{model.modelType}</span>
                  </div>
                  {model.statusMessage ? <p className="mt-1 text-xs leading-5 text-amber-200">{model.statusMessage}</p> : null}
                  <p className="mt-1 truncate text-xs leading-5 text-slate-400" title={model.relativePath || model.fileName}>{model.relativePath || model.fileName}{model.pairedFiles?' + .param':''}</p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="text-xs text-slate-300">{model.sizeBytes ? formatBytes(model.sizeBytes) : 'Unknown size'}</p>
                    <button
                      className="ghost-button"
                      disabled={deleteBusyId === model.id}
                      onClick={() => handleDelete(model)}
                      type="button"
                    >
                      {deleteBusyId === model.id ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-2xl border border-dashed border-white/10 bg-white/5 px-4 py-6 text-sm leading-6 text-slate-400">
                No downloaded models were detected for this tool yet.
              </div>
            )}
          </div>
        </aside>
        <div className="panel flex min-h-0 flex-col p-4">
          <div className="flex flex-none flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Remote catalog</p>
              <h4 className="mt-1 text-lg font-semibold text-white">Available catalog results</h4>{browseLoading&&<span role="status">Checking compatible files… {remoteItems.length>0?"Previous results shown.":""}</span>}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <p className="text-sm text-slate-400">{remoteItems.length} loaded</p>
              <PaginationControls
                currentPage={currentRemoteCatalogPage}
                label="remote catalog"
                onPageChange={setRemoteCatalogPage}
                pageSize={REMOTE_CATALOG_PAGE_SIZE}
                totalCount={remoteItems.length}
              />
            </div>
          </div>
          <div className="model-results mt-3 grid min-h-0 flex-1 gap-3 overflow-y-auto pb-4 pr-1 2xl:grid-cols-2" inert={browseLoading?'':undefined}>
            {remoteItems.length ? (
              pagedRemoteItems.map((item) => {
                const selectedItem = buildSelectedCatalogItem(item, selectedArtifactMap[item.id]);
                const downloadKey = getDownloadKey(selectedItem);
                const localMatch = matchingLocalModel(selectedItem, localModels);
                return (
                  <ModelCard
                    artifactChoiceId={selectedItem.selectedArtifactChoiceId || ''}
                    conflict={conflictMap[item.id] || null}
                    key={item.id}
                    deleteBusy={deleteBusyId === localMatch?.id}
                    cancelBusy={Boolean(cancelBusyMap[downloadKey])}
                    downloadBusy={Boolean(downloadBusyMap[downloadKey])}
                    downloadProgress={downloadProgressMap[selectedItem.id] || downloadProgressMap[downloadKey]}
                    item={selectedItem}
                    localMatch={localMatch}
                    onArtifactChange={handleArtifactChange}
                    onClearConflict={clearConflict}
                    onDelete={handleDelete}
                    onDownload={handleDownload}
                    onCancelDownload={handleCancelDownload}
                    onOpenSourceLink={handleOpenSourceLink}
                    onRefreshLocal={() => loadLocalModels(selectedToolId)}
                  />
                );
              })
            ) : (
              <div className="rounded-[24px] border border-dashed border-white/15 bg-white/5 p-8 text-center text-slate-400 2xl:col-span-2">
                {browseLoading ? 'Loading remote catalog results...' : emptyCatalogMessage}
              </div>
            )}
          </div>
          {pagination.searchNotice ? <p className="mt-2 text-sm text-slate-400">{pagination.searchNotice}</p> : null}
          {pagination.hasMore ? (
            <div className="mt-3 flex flex-none justify-center">
              <button className="ghost-button" disabled={loadingMore} onClick={handleLoadMore} type="button">
                {loadingMore ? 'Loading more...' : 'Load more'}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
