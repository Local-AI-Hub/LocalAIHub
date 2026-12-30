const path = require('path');
const fs = require('fs-extra');
const { pathToFileURL } = require('url');

const { ensureStorage, getAppPaths } = require('./configService');
const {
  buildFileArtifact,
  createAuditArtifact,
  createPlanArtifact,
  createPlanningPacketArtifact,
  createPreviewArtifact,
  createTextArtifact,
  inferKindFromPath,
  serializeArtifactForUi,
  summarizeArtifact,
} = require('./pipelineArtifactService');

const folders = require('./pipelineOutputFolders');
const TEXT_FILE_EXTENSIONS = new Set(['.txt', '.md', '.json', '.yaml', '.yml', '.csv', '.log', '.html', '.xml', '.ini', '.rtf']);
const ownership = require('./outputOwnership');
const { isMetadataSidecar, companions: getAdjacentMetadataSidecarPaths } = ownership;
const TEXT_MIME_TYPES = {
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.ini': 'text/plain',
  '.json': 'application/json',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.rtf': 'application/rtf',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
};

function normalizePath(value) {
  return path.resolve(String(value || '').trim());
}

function isPathInside(parentPath, candidatePath) {
  const normalizedParent = normalizePath(parentPath);
  const normalizedCandidate = normalizePath(candidatePath);
  const parentKey = normalizedParent.toLowerCase();
  const candidateKey = normalizedCandidate.toLowerCase();
  return candidateKey === parentKey || candidateKey.startsWith(parentKey + path.sep.toLowerCase());
}

async function readJsonIfExists(filePath) {
  if (!(await fs.pathExists(filePath))) {
    return null;
  }

  try {
    return await fs.readJson(filePath);
  } catch {
    return null;
  }
}

function toIsoString(value) {
  if (!value) {
    return '';
  }

  try {
    return new Date(value).toISOString();
  } catch {
    return '';
  }
}

function isDiscoverableFinalOutputArtifact(artifact) {
  if (!artifact || typeof artifact !== 'object') {
    return false;
  }

  const artifactRole = String(artifact.artifactRole || '').trim().toLowerCase();
  if (['debug', 'intermediate', 'internal'].includes(artifactRole)) {
    return false;
  }

  if (artifact.isFinalOutput === false) {
    return false;
  }

  const role = String(artifact.role || '').trim().toLowerCase();
  if (role && role !== 'output' && artifactRole !== 'final' && artifact.isFinalOutput !== true) {
    return false;
  }

  return true;
}

function buildOutputRecord(recordPath, artifact, stat, context = {}) {
  const outputPath = artifact?.destinationPath || artifact?.directoryPath || artifact?.filePath || recordPath;
  const savedAt = toIsoString(stat?.mtime || stat?.birthtime || Date.now());
  const relativePath = path.relative(context.outputsDirectory || path.dirname(outputPath), outputPath).replace(/\\/g, '/');
  return {
    artifact: serializeArtifactForUi(artifact),
    fileName: path.basename(outputPath),
    id: `${context.runId || 'run'}:${relativePath || path.basename(outputPath)}`,
    isDirectory: Boolean(stat?.isDirectory?.()),
    kind: String(artifact?.kind || '').trim(),
    isFinalOutput: artifact?.isFinalOutput !== false,
    itemKind: String(artifact?.itemKind || '').trim(),
    outputKind: String(artifact?.outputKind || artifact?.kind || '').trim(),
    outputLabel: String(artifact?.outputLabel || artifact?.displayName || artifact?.fileName || path.basename(outputPath)).trim() || path.basename(outputPath),
    outputPath,
    ...(artifact.blenderBake ? {filePath:artifact.filePath, directoryPath:outputPath,
      manifestPath:artifact.manifestPath, supportingPaths:artifact.supportingPaths} : {}),
    outputFolder: context.folderWarning ? null : context.outputFolder || '',
    ...(context.folderWarning ? {folderWarning:context.folderWarning} : {}),
    outputsDirectory: context.outputsDirectory || '',
    runDirectory: context.runDirectory || '',
    runId: context.runId || '',
    savedAt,
    savedTimestamp: Number(stat?.mtimeMs || stat?.birthtimeMs || 0) || 0,
    summary: String(artifact?.summary || '').trim(),
  };
}

function attachTextFileDetails(artifact, filePath, stat, extension, transcription, metadataPaths) {
  artifact.destinationPath = filePath;
  artifact.extension = extension;
  artifact.fileName = path.basename(filePath);
  artifact.filePath = filePath;
  artifact.fileUrl = pathToFileURL(filePath).toString();
  artifact.formatLabel = artifact.formatLabel || 'Text file';
  artifact.mimeType = TEXT_MIME_TYPES[extension] || 'text/plain';
  artifact.sizeBytes = Number(stat?.size || 0) || 0;
  if (transcription) {
    artifact.transcription = serializeArtifactForUi(transcription);
  }
  if (metadataPaths.length) {
    artifact.metadataPaths = metadataPaths;
  }
  artifact.summary = summarizeArtifact(artifact);
  return artifact;
}

function attachJsonArtifactDetails(artifact, filePath, stat) {
  artifact.destinationPath = filePath;
  artifact.extension = '.json';
  artifact.fileName = path.basename(filePath);
  artifact.filePath = filePath;
  artifact.fileUrl = pathToFileURL(filePath).toString();
  artifact.formatLabel = artifact.formatLabel || 'JSON document';
  artifact.mimeType = 'application/json';
  artifact.sizeBytes = Number(stat?.size || 0) || 0;
  artifact.summary = summarizeArtifact(artifact);
  return artifact;
}

async function buildDiscoveredTypedJsonArtifact(filePath, stat) {
  const normalizedFilePath = normalizePath(filePath);
  const normalizedLowerPath = normalizedFilePath.toLowerCase();
  if (!/\.(packet|plan|preview|audit)\.json$/.test(normalizedLowerPath)) return null;
  const payload = await readJsonIfExists(normalizedFilePath);
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  if (normalizedLowerPath.endsWith('.packet.json')) {
    return attachJsonArtifactDetails(createPlanningPacketArtifact(payload, {
      displayName: path.basename(normalizedFilePath),
      role: 'output',
    }), normalizedFilePath, stat);
  }

  if (normalizedLowerPath.endsWith('.plan.json')) {
    return attachJsonArtifactDetails(createPlanArtifact(payload, {
      displayName: path.basename(normalizedFilePath),
      role: 'output',
    }), normalizedFilePath, stat);
  }

  if (normalizedLowerPath.endsWith('.preview.json')) {
    return attachJsonArtifactDetails(createPreviewArtifact(payload, {
      displayName: path.basename(normalizedFilePath),
      role: 'output',
    }), normalizedFilePath, stat);
  }

  if (normalizedLowerPath.endsWith('.audit.json')) {
    return attachJsonArtifactDetails(createAuditArtifact(payload, {
      displayName: path.basename(normalizedFilePath),
      role: 'output',
    }), normalizedFilePath, stat);
  }

  return null;
}


function hasSibling(filePath, entries) {
  const name = path.basename(filePath).toLowerCase();
  const stem = path.parse(name).name;
  return entries.some(entry => entry.toLowerCase() !== name && !isMetadataSidecar(entry)
    && path.parse(entry).name.toLowerCase() === stem);
}

function outputKind(file) {
  return TEXT_FILE_EXTENSIONS.has(path.extname(file).toLowerCase()) ? 'text' : inferKindFromPath(file);
}

function metadataKey(file) {
  return outputKind(file) + ':' + path.parse(file).name.toLowerCase();
}

async function buildDiscoveredFileArtifact(filePath, owners) {
  const normalizedFilePath = normalizePath(filePath);
  const stat = await fs.stat(normalizedFilePath);
  const extension = path.extname(normalizedFilePath).toLowerCase();
  const basePath = path.join(path.dirname(normalizedFilePath), path.basename(normalizedFilePath, extension));
  const metadataPaths = [];
  const kind = outputKind(filePath);
  const ambiguous = owners.get(metadataKey(filePath)) > 1;
  async function readMetadata(suffix) {
    if (ambiguous) return null;
    const file = basePath + suffix;
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile()) return null;
    const record = await readJsonIfExists(file);
    if (!record || typeof record !== 'object' || Array.isArray(record) || !Object.keys(record).length) return null;
    if (suffix === '.transcription.json' && !('segments' in record || 'model' in record || 'text' in record || 'backend' in record)) return null;
    if (suffix === '.image-analysis.json' && !('sourceImage' in record || 'model' in record || 'backend' in record || 'operationId' in record)) return null;
    metadataPaths.push(file);
    return record;
  }
  const typedJsonArtifact = await buildDiscoveredTypedJsonArtifact(normalizedFilePath, stat);
  if (typedJsonArtifact) {
    return typedJsonArtifact;
  }

  if (TEXT_FILE_EXTENSIONS.has(extension)) {
    const text = await fs.readFile(normalizedFilePath, 'utf8').catch(() => '');
    const transcription = await readMetadata('.transcription.json');
    const imageAnalysis = await readMetadata('.image-analysis.json');
    const artifact = createTextArtifact(text, {
      displayName: path.basename(normalizedFilePath),
      metadataPaths,
      role: 'output',
      imageAnalysis,
      transcription,
    });
    return attachTextFileDetails(artifact, normalizedFilePath, stat, extension, transcription, metadataPaths);
  }

  // Only pass saved provenance to the artifact builder. Identity, paths and file
  // properties always come from the discovered primary file.
  const provenance = {};
  async function restore(suffix) {
    const record = await readMetadata(suffix);
    if (!record) return;
    const values = ownership.provenance(record, suffix);
    if (!Object.keys(values).length) metadataPaths.pop();
    Object.assign(provenance, values);
  }
  if (kind === 'audio') await restore('.audio.json');
  if (kind === 'image') await restore('.image.json');
  if (kind === 'video') {
    await restore('.composition-export.json');
    await restore('.video.json');
  }
  if (['.srt','.vtt'].includes(extension)) await restore('.subtitle.json');
  const identity = {displayName: path.basename(normalizedFilePath), role: 'output'};
  let artifact;
  try {
    artifact = await buildFileArtifact(normalizedFilePath, {...provenance, ...identity});
  } catch (error) {
    if (!metadataPaths.length) throw error;
    // A damaged optional record must not hide the underlying playable file.
    artifact = await buildFileArtifact(normalizedFilePath, identity);
    metadataPaths.length = 0;
    for (const key of Object.keys(provenance)) delete provenance[key];
  }
  // Legacy records can be partial. Do not synthesize missing fields such as a seed.
  if (provenance.audio) provenance.audio = {...artifact.audio, ...provenance.audio};
  Object.assign(artifact, provenance);

  artifact.destinationPath = normalizedFilePath;
  if (metadataPaths.length) {
    artifact.metadataPaths = metadataPaths;
  }
  artifact.summary = summarizeArtifact(artifact);
  return artifact;
}

// Copied items are self-contained. Prefer bounded relative entries for old
// collections that were already relocated. Never follow ../ to an external source.
function collectionItem(directory, entry) {
  const artifact = serializeArtifactForUi(entry?.artifact || null);
  const local = relative => {
    if (!relative || typeof relative !== 'string' || path.isAbsolute(relative)) return '';
    const file = path.resolve(directory, relative);
    return isPathInside(path.join(directory, 'items'), file) ? file : '';
  };
  const file = local(entry?.relativeArtifactPath);
  if (!file || !artifact) return artifact;
  if (artifact.destinationPath === artifact.filePath) artifact.destinationPath = file;
  artifact.filePath = file;
  artifact.fileUrl = pathToFileURL(file).href;
  if (Array.isArray(entry.relativeMetadataPaths) && entry.relativeMetadataPaths.length) {
    const files = entry.relativeMetadataPaths.map(local);
    if (files.every(Boolean)) artifact.metadataPaths = files;
  }
  return artifact;
}

function buildCollectionArtifactFromManifest(directoryPath, manifestPath, manifest) {
  const items = (Array.isArray(manifest?.items) ? manifest.items : []).map((entry, index) => ({
    artifact: collectionItem(directoryPath, entry),
    index: Number(entry?.index || index) || index,
    itemId: String(entry?.itemId || '').trim(),
    lineage: serializeArtifactForUi(entry?.lineage || null),
    summary: String(entry?.summary || '').trim(),
  }));

  const artifact = {
    accumulation: serializeArtifactForUi(manifest?.accumulation || null),
    artifactRole: String(manifest?.artifactRole || '').trim(),
    destinationPath: directoryPath,
    directoryPath,
    displayName: String(manifest?.displayName || path.basename(directoryPath)).trim() || path.basename(directoryPath),
    fileName: path.basename(manifestPath),
    filePath: manifestPath,
    fileUrl: pathToFileURL(manifestPath).toString(),
    isFinalOutput: manifest?.isFinalOutput === true || String(manifest?.artifactRole || '').trim() === 'final' || String(manifest?.role || 'output').trim() === 'output',
    itemCount: Number(manifest?.itemCount || items.length) || items.length,
    itemKind: String(manifest?.itemKind || '').trim(),
    items,
    kind: 'collection',
    manifestPath,
    metadataPaths: [manifestPath],
    order: String(manifest?.order || 'explicit').trim() || 'explicit',
    outputKind: String(manifest?.outputKind || '').trim(),
    outputLabel: String(manifest?.outputLabel || '').trim(),
    outputNodeId: String(manifest?.outputNodeId || '').trim(),
    outputPortId: String(manifest?.outputPortId || '').trim(),
    previewKind: 'collection',
    role: String(manifest?.role || 'output').trim() || 'output',
    runId: String(manifest?.runId || '').trim(),
    summary: String(manifest?.summary || '').trim(),
  };
  artifact.summary = artifact.summary || summarizeArtifact(artifact);
  return artifact;
}

function buildCompositionArtifactFromManifest(directoryPath, manifestPath, manifest) {
  const composition = serializeArtifactForUi(manifest?.composition) || {
    compositionMode: manifest?.compositionMode || 'imageSlideshow',
    exportKind: String(manifest?.exportKind || 'video').trim() || 'video',
    recipeId: String(manifest?.recipeId || '').trim(),
    recipeLabel: String(manifest?.recipeLabel || '').trim(),
    tracks: serializeArtifactForUi(manifest?.tracks || []),
  };

  Object.assign(composition, require("./compositionRecipe")({...manifest,...composition}));
  const artifact = {
    artifactRole: String(manifest?.artifactRole || '').trim(),
    composition,
    destinationPath: directoryPath,
    directoryPath,
    displayName: String(manifest?.displayName || path.basename(directoryPath)).trim() || path.basename(directoryPath),
    fileName: path.basename(manifestPath),
    filePath: manifestPath,
    fileUrl: pathToFileURL(manifestPath).toString(),
    isFinalOutput: manifest?.isFinalOutput === true || String(manifest?.artifactRole || '').trim() === 'final' || String(manifest?.role || 'output').trim() === 'output',
    kind: 'composition',
    manifestPath,
    metadataPaths: [manifestPath],
    outputKind: String(manifest?.outputKind || '').trim(),
    outputLabel: String(manifest?.outputLabel || '').trim(),
    outputNodeId: String(manifest?.outputNodeId || '').trim(),
    outputPortId: String(manifest?.outputPortId || '').trim(),
    previewKind: 'composition',
    role: String(manifest?.role || 'output').trim() || 'output',
    runId: String(manifest?.runId || '').trim(),
    summary: String(manifest?.summary || '').trim(),
    trackCount: Number(manifest?.trackCount || composition?.tracks?.length || 0) || 0,
  };
  artifact.summary = artifact.summary || summarizeArtifact(artifact);
  return artifact;
}

async function buildDiscoveredDirectoryArtifact(directoryPath) {
  if (/-blender(?:-\d+)?$/i.test(path.basename(directoryPath))) {
    return require('./blenderBakeOutput').discover(directoryPath).catch(() => null);
  }
  const portable = require('./hyperFramesOutput');
  const file = path.join(directoryPath,portable.marker);
  if ((await fs.lstat(file).catch(()=>null))?.isFile() && (await fs.stat(file)).size <= 1024*1024) {
    const data = await readJsonIfExists(file);
    if (data?.version===1 && Array.isArray(data.files)) return portable.describe(directoryPath,data);
  }
  const manifestPath = path.join(directoryPath, 'manifest.json');
  const manifest = await readJsonIfExists(manifestPath);
  if (!manifest) {
    return null;
  }

  if (String(manifest.kind || '').trim() === 'collection') {
    return buildCollectionArtifactFromManifest(directoryPath, manifestPath, manifest);
  }

  if (String(manifest.kind || '').trim() === 'composition') {
    return buildCompositionArtifactFromManifest(directoryPath, manifestPath, manifest);
  }

  return null;
}

async function listPipelineOutputs({runId,outputId} = {}) {
  await ensureStorage();
  const pipelineRunsRoot = path.join(getAppPaths().runtimesRoot, 'pipeline-runs');
  if (!(await fs.pathExists(pipelineRunsRoot))) {
    return [];
  }

  const runEntries = await fs.readdir(pipelineRunsRoot).catch(() => []);
  const records = [];

  for (const runEntry of runEntries) {
    if (runId && runEntry !== runId) continue;
    // Match existing entries only. Never use caller-supplied IDs to build paths.
    if (outputId && !outputId.startsWith(runEntry + ':')) continue;
    const runDirectory = path.join(pipelineRunsRoot, runEntry);
    let runStat = null;
    try {
      runStat = await fs.stat(runDirectory);
    } catch {
      runStat = null;
    }

    if (!runStat?.isDirectory?.()) {
      continue;
    }

    const outputsDirectory = path.join(runDirectory, 'outputs');
    if (!(await fs.pathExists(outputsDirectory))) {
      continue;
    }

    let membership, folderWarning;
    try { membership = await folders.readMembership(runDirectory); }
    catch (error) { folderWarning = error.message; }
    const outputEntries = await fs.readdir(outputsDirectory).catch(() => []);
    const owners = new Map();
    for (const name of outputEntries) {
      if (isMetadataSidecar(name)) continue;
      const key = metadataKey(name);
      owners.set(key, (owners.get(key) || 0) + 1);
    }
    for (const outputEntry of outputEntries) {
      if (isMetadataSidecar(outputEntry)) {
        continue;
      }

      const recordPath = path.join(outputsDirectory, outputEntry);
      if (ownership.publishing(recordPath)) continue;
      let stat = null;
      try {
        stat = await fs.stat(recordPath);
      } catch {
        stat = null;
      }

      if (!stat) {
        continue;
      }

      let artifact = null;
      if (stat.isDirectory()) {
        artifact = await buildDiscoveredDirectoryArtifact(recordPath);
      } else if (stat.isFile()) {
        artifact = await buildDiscoveredFileArtifact(recordPath, owners);
      }

      if (!artifact || !isDiscoverableFinalOutputArtifact(artifact)) {
        continue;
      }

      const record = buildOutputRecord(recordPath, artifact, stat, {
        folderWarning,
        outputFolder: membership ? folders.folderFor(membership,outputEntry) : null,
        outputsDirectory,
        runDirectory,
        runId: path.basename(runDirectory),
      });
      if (outputId && record.id === outputId) return [record];
      if (!outputId) records.push(record);
    }
  }

  return records.sort((left, right) => {
    if ((right.savedTimestamp || 0) !== (left.savedTimestamp || 0)) {
      return (right.savedTimestamp || 0) - (left.savedTimestamp || 0);
    }

    return String(right.outputLabel || '').localeCompare(String(left.outputLabel || ''));
  });
}

function resolvePipelineOutputContext(targetPath, pipelineRunsRoot) {
  let currentPath = normalizePath(targetPath);
  const normalizedRunsRoot = normalizePath(pipelineRunsRoot);

  while (isPathInside(normalizedRunsRoot, currentPath)) {
    if (path.basename(currentPath).toLowerCase() === 'outputs') {
      const runDirectory = path.dirname(currentPath);
      if (path.dirname(runDirectory).toLowerCase() !== normalizedRunsRoot.toLowerCase()) {
        return null;
      }

      return {
        artifactsRoot: path.join(runDirectory, 'artifacts'),
        outputsRoot: currentPath,
        runDirectory,
        runId: path.basename(runDirectory),
      };
    }

    const parentPath = path.dirname(currentPath);
    if (parentPath === currentPath) {
      break;
    }
    currentPath = parentPath;
  }

  return null;
}

function resolvePipelineOutputRoot(targetPath, pipelineRunsRoot) {
  return resolvePipelineOutputContext(targetPath, pipelineRunsRoot)?.outputsRoot || '';
}

async function assertPathHasNoLinks(rootPath, candidatePath) {
  const normalizedRoot = normalizePath(rootPath);
  const normalizedCandidate = normalizePath(candidatePath);
  if (!isPathInside(normalizedRoot, normalizedCandidate)) {
    throw new Error('Local AI Hub refused to inspect a pipeline cleanup path outside its owning run folder.');
  }

  const relativePath = path.relative(normalizedRoot, normalizedCandidate);
  const segments = relativePath ? relativePath.split(path.sep).filter(Boolean) : [];
  let currentPath = normalizedRoot;
  for (const segment of segments) {
    currentPath = path.join(currentPath, segment);
    if (!(await fs.pathExists(currentPath))) {
      continue;
    }
    const stat = await fs.lstat(currentPath);
    if (stat.isSymbolicLink()) {
      throw new Error('Local AI Hub refused to delete a pipeline path that uses a link or reparse point.');
    }
  }
}

async function inspectDeletionPath(targetPath, owningRoot) {
  const normalizedTarget = normalizePath(targetPath);
  await assertPathHasNoLinks(owningRoot, normalizedTarget);
  const stat = await fs.lstat(normalizedTarget);
  if (stat.isSymbolicLink()) {
    throw new Error('Local AI Hub refused to delete a pipeline path that uses a link or reparse point.');
  }

  if (stat.isFile()) {
    return { bytes: Number(stat.size || 0) || 0, directories: 0, files: 1 };
  }
  if (!stat.isDirectory()) {
    throw new Error('Local AI Hub can only delete regular pipeline output files or folders.');
  }

  const summary = { bytes: 0, directories: 1, files: 0 };
  const entries = await fs.readdir(normalizedTarget);
  for (const entry of entries) {
    const childSummary = await inspectDeletionPath(path.join(normalizedTarget, entry), owningRoot);
    summary.bytes += childSummary.bytes;
    summary.directories += childSummary.directories;
    summary.files += childSummary.files;
  }
  return summary;
}

function combinePathSummaries(summaries) {
  return summaries.reduce((total, summary) => ({
    bytes: total.bytes + Number(summary?.bytes || 0),
    directories: total.directories + Number(summary?.directories || 0),
    files: total.files + Number(summary?.files || 0),
  }), { bytes: 0, directories: 0, files: 0 });
}

function assertDeletablePipelineOutputPath(candidatePath, outputsRoot) {
  const normalizedCandidate = normalizePath(candidatePath);
  if (!isPathInside(outputsRoot, normalizedCandidate)) {
    throw new Error('Local AI Hub refused to delete a pipeline output companion outside the known output folder.');
  }

  if (normalizedCandidate.toLowerCase() === normalizePath(outputsRoot).toLowerCase()) {
    throw new Error('Choose a saved pipeline output instead of the whole outputs folder.');
  }

  return normalizedCandidate;
}

async function buildPipelineOutputDeletionSet(targetPath, outputsRoot, runDirectory = path.dirname(outputsRoot), preserved = []) {
  const normalizedTargetPath = assertDeletablePipelineOutputPath(targetPath, outputsRoot);
  const parts = path.relative(outputsRoot, normalizedTargetPath).split(path.sep);
  if (parts.length > 1 && /-blender(?:-\d+)?$/i.test(parts[0])) {
    throw Error('Delete the complete Blender bundle folder to keep its scene and caches together.');
  }
  if (ownership.publishing(normalizedTargetPath)) throw Error('Wait for the output to finish saving.');
  await assertPathHasNoLinks(runDirectory, normalizedTargetPath);
  let stat = null;
  try {
    stat = await fs.lstat(normalizedTargetPath);
  } catch {
    throw new Error('Local AI Hub could not find that pipeline output anymore.');
  }

  if (stat.isSymbolicLink()) {
    throw new Error('Local AI Hub refused to delete a pipeline output that uses a link or reparse point.');
  }
  if (stat.isDirectory()) {
    return [normalizedTargetPath];
  }
  if (!stat.isFile()) {
    throw new Error('Choose a saved pipeline output file or folder to delete.');
  }

  if (isMetadataSidecar(path.basename(normalizedTargetPath))) {
    throw Error('Select the saved output instead of its metadata.');
  }
  const ambiguous = hasSibling(normalizedTargetPath, await fs.readdir(path.dirname(normalizedTargetPath)));
  const deletionSet = [];
  for (const sidecarPath of getAdjacentMetadataSidecarPaths(normalizedTargetPath)) {
    const normalizedSidecarPath = assertDeletablePipelineOutputPath(sidecarPath, outputsRoot);
    if (normalizedSidecarPath.toLowerCase() === normalizedTargetPath.toLowerCase()) {
      continue;
    }

    if (await fs.pathExists(normalizedSidecarPath)) {
      await assertPathHasNoLinks(runDirectory, normalizedSidecarPath);
      (ambiguous ? preserved : deletionSet).push(normalizedSidecarPath);
    }
  }
  deletionSet.push(normalizedTargetPath);

  return [...new Map(deletionSet.map((entry) => [entry.toLowerCase(), entry])).values()];
}

function normalizeDeletionMode(options = {}) {
  return options.deleteMode === 'permanent' || options.useTrash === false ? 'permanent' : 'trash';
}

async function listRemainingOutputEntries(outputsRoot, deletionSet) {
  if (!(await fs.pathExists(outputsRoot))) {
    return [];
  }
  const deletedKeys = new Set(deletionSet.map((entry) => normalizePath(entry).toLowerCase()));
  const entries = await fs.readdir(outputsRoot);
  return entries
    .map((entry) => path.join(outputsRoot, entry))
    .filter((entryPath) => !deletedKeys.has(normalizePath(entryPath).toLowerCase()));
}

async function canDeleteWholeRun(context, deletionSet) {
  const remainingOutputEntries = await listRemainingOutputEntries(context.outputsRoot, deletionSet);
  if (remainingOutputEntries.length > 0) {
    return false;
  }

  await assertPathHasNoLinks(path.dirname(context.runDirectory), context.runDirectory);
  const runEntries = await fs.readdir(context.runDirectory);
  const allowedNames = new Set(['artifacts', 'outputs', folders.marker]);
  return runEntries.every((entry) => allowedNames.has(String(entry || '').toLowerCase()));
}

async function buildPipelineOutputDeletionPreview(outputPath, options = {}) {
  const targetPath = normalizePath(outputPath);
  if (!String(outputPath || '').trim()) {
    throw new Error('Choose a pipeline output to delete first.');
  }

  await ensureStorage();
  const pipelineRunsRoot = path.join(getAppPaths().runtimesRoot, 'pipeline-runs');
  const context = resolvePipelineOutputContext(targetPath, pipelineRunsRoot);
  if (!context) {
    throw new Error('Local AI Hub can only delete files from known pipeline output folders.');
  }

  await folders.readMembership(context.runDirectory);
  const preservedMetadata = [];
  const selectedPaths = await buildPipelineOutputDeletionSet(targetPath, context.outputsRoot, context.runDirectory, preservedMetadata);
  const selectedSummary = combinePathSummaries(await Promise.all(selectedPaths.map((entry) => inspectDeletionPath(entry, context.runDirectory))));
  const artifactsExist = await fs.pathExists(context.artifactsRoot);
  let artifactSummary = { bytes: 0, directories: 0, files: 0 };
  let artifactInspectionError = '';
  if (artifactsExist) {
    try {
      artifactSummary = await inspectDeletionPath(context.artifactsRoot, context.runDirectory);
    } catch (error) {
      artifactInspectionError = String(error?.message || error).trim();
    }
  }
  const activeRunId = String(options.activeRunId || '').trim();
  const activeRunBlocked = Boolean(activeRunId && activeRunId === context.runId);
  const intermediateCleanupBlocked = activeRunBlocked || Boolean(artifactInspectionError);
  const intermediateCleanupBlockedReason = activeRunBlocked
    ? 'Local AI Hub will not delete intermediate files from the pipeline run that is currently active.'
    : artifactInspectionError;
  const wholeRunSafe = !intermediateCleanupBlocked && await canDeleteWholeRun(context, selectedPaths);

  return {
    artifactSummary,
    artifactsExist,
    canDeleteWholeRun: wholeRunSafe,
    deletionMode: normalizeDeletionMode(options),
    intermediateCleanupBlocked,
    intermediateCleanupBlockedReason,
    outputPath: targetPath,
    outputsRoot: context.outputsRoot,
    runDirectory: context.runDirectory,
    runId: context.runId,
    selectedPaths,
    preservedMetadata,
    selectedSummary,
  };
}

async function buildPipelineOutputDeletionPlan(outputPath, options = {}) {
  const preview = await buildPipelineOutputDeletionPreview(outputPath, options);
  const includeIntermediates = options.includeIntermediates === true;
  if (includeIntermediates && preview.intermediateCleanupBlocked) {
    throw new Error(preview.intermediateCleanupBlockedReason || 'Local AI Hub could not safely delete intermediate files from this run.');
  }

  let deletionPaths = [...preview.selectedPaths];
  let deletesWholeRun = false;
  if (includeIntermediates && preview.artifactsExist) {
    if (preview.canDeleteWholeRun) {
      deletionPaths = [preview.runDirectory];
      deletesWholeRun = true;
    } else {
      deletionPaths.push(path.join(preview.runDirectory, 'artifacts'));
    }
  }

  for (const candidatePath of deletionPaths) {
    if (!isPathInside(preview.runDirectory, candidatePath)) {
      throw new Error('Local AI Hub refused to delete a pipeline cleanup path outside its owning run folder.');
    }
    await assertPathHasNoLinks(preview.runDirectory, candidatePath);
  }

  return {
    ...preview,
    deletionPaths: [...new Map(deletionPaths.map((entry) => [normalizePath(entry).toLowerCase(), normalizePath(entry)])).values()],
    deletesWholeRun,
    includeIntermediates,
  };
}

async function removePipelineOutputPath(targetPath, options = {}) {
  if (normalizeDeletionMode(options) === 'permanent') {
    await fs.remove(targetPath);
    return;
  }

  if (typeof options.trashItem !== 'function') {
    throw new Error('The Recycle Bin is not available from this Local AI Hub window. Disable "Move deleted pipeline outputs to Recycle Bin" in Settings if you want to permanently delete this output instead.');
  }

  try {
    await options.trashItem(targetPath);
  } catch {
    throw new Error('Local AI Hub could not move that output or its generated run files to the Recycle Bin. Disable "Move deleted pipeline outputs to Recycle Bin" in Settings if you want to permanently delete them instead.');
  }
}

async function deletePipelineOutput(outputPath, options = {}) {
  const plan = await buildPipelineOutputDeletionPlan(outputPath, options);
  const completedPaths = [];
  for (const deletionPath of plan.deletionPaths) {
    try {
      await removePipelineOutputPath(deletionPath, { ...options, deleteMode: plan.deletionMode });
      completedPaths.push(deletionPath);
    } catch (error) {
      const remainingCount = plan.deletionPaths.length - completedPaths.length;
      const partialMessage = completedPaths.length
        ? `Local AI Hub deleted ${completedPaths.length} cleanup item${completedPaths.length === 1 ? '' : 's'}, but could not finish the remaining ${remainingCount}. ${error.message}`
        : error.message;
      const partialError = new Error(partialMessage);
      partialError.completedPaths = completedPaths;
      partialError.failedPath = deletionPath;
      throw partialError;
    }
  }

  const label = path.basename(plan.outputPath);
  const cleanupLabel = (plan.preservedMetadata?.length ? ' Shared metadata was kept because another output has the same name.' : '') + (plan.includeIntermediates && plan.artifactsExist
    ? plan.deletesWholeRun
      ? ' The now-empty pipeline run and its generated intermediate files were removed too.'
      : ' Generated intermediate files from the same run were removed too.'
    : '');
  return {
    preservedMetadata: plan.preservedMetadata,
    deletedPath: plan.outputPath,
    deletedPaths: completedPaths,
    deletionMode: plan.deletionMode,
    deletedIntermediates: plan.includeIntermediates && plan.artifactsExist,
    deletedWholeRun: plan.deletesWholeRun,
    message: plan.deletionMode === 'permanent'
      ? `${label} was permanently deleted from Local AI Hub's pipeline outputs.${cleanupLabel}`
      : `${label} was moved to the Recycle Bin from Local AI Hub's pipeline outputs.${cleanupLabel}`,
    runId: plan.runId,
  };
}

async function moveOutputToFolder(outputPath, destination) {
  if (typeof destination !== 'string') throw new Error('Choose a destination folder.');
  const runtime = getAppPaths().runtimesRoot;
  const target = normalizePath(outputPath);
  const context = resolvePipelineOutputContext(target,path.join(runtime,'pipeline-runs'));
  if (!context || path.dirname(target) !== context.outputsRoot || isMetadataSidecar(path.basename(target))) {
    throw new Error('Choose a saved output to move.');
  }
  await assertPathHasNoLinks(runtime,target);
  await fs.stat(target);
  const record = await folders.readMembership(context.runDirectory);
  const folder = destination ? await folders.createOutputFolder(destination) : '';
  const key = path.basename(target).toLowerCase();
  if (folder === record.folder) record.assignments.delete(key);
  else record.assignments.set(key,folder);
  await folders.saveMembership(context.runDirectory,record);
  return {outputFolder:folder};
}

async function deleteOutputFolder(value, options) {
  const name = folders.nameOf(value);
  const folder = (await folders.listOutputFolders()).find(f => f.toLowerCase() === name.toLowerCase());
  if (!folder) throw new Error('That output folder no longer exists.');
  const runtime = getAppPaths().runtimesRoot;
  const runs = path.join(runtime,'pipeline-runs');
  const directory = path.join(folders.root(),folder);
  await assertPathHasNoLinks(runtime,directory);
  if ((await fs.readdir(directory)).length) throw new Error('Unexpected files were found in the folder index. Folder deletion was stopped.');
  await assertPathHasNoLinks(runtime,runs);
  const entries = await fs.pathExists(runs) ? await fs.readdir(runs,{withFileTypes:true}) : [];
  const members = [];
  const preservedMetadata = new Set();
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const run = path.join(runs,entry.name);
    const record = await folders.readMembership(run);
    const matches = name => name.toLowerCase() === folder.toLowerCase();
    if (!matches(record.folder) && ![...record.assignments.values()].some(matches)) continue;
    const outputs = path.join(run,'outputs');
    const paths = new Set();
    if (await fs.pathExists(outputs)) {
      await assertPathHasNoLinks(runtime,outputs);
      const files = (await fs.readdir(outputs)).filter(name => !isMetadataSidecar(name));
      const retained = files.filter(name => !matches(folders.folderFor(record,name)));
      if (!retained.length) paths.add(outputs);
      else {
        const retainedSidecars = new Set(retained.flatMap(name => getAdjacentMetadataSidecarPaths(path.join(outputs,name)).map(p => p.toLowerCase())));
        for (const name of files.filter(name => matches(folders.folderFor(record,name)))) {
          const preserved = [];
          for (const file of await buildPipelineOutputDeletionSet(path.join(outputs,name),outputs,run,preserved)) {
            if (!retainedSidecars.has(file.toLowerCase())) paths.add(file);
          }
          for (const file of preserved) {
            if (retainedSidecars.has(file.toLowerCase())) preservedMetadata.add(file);
            else paths.add(file);
          }
        }
      }
      for (const file of paths) await inspectDeletionPath(file,runtime);
    }
    if (matches(record.folder)) record.folder = '';
    for (const [key,name] of record.assignments) if (matches(name)) record.assignments.delete(key);
    members.push({run,paths,record});
  }
  for (const {run,paths,record} of members) {
    for (const file of paths) await removePipelineOutputPath(file,options);
    await folders.saveMembership(run,record);
  }
  await fs.rmdir(directory);
  const warning = preservedMetadata.size ? ' Shared metadata was kept for other outputs.' : '';
  return {message:'Deleted output folder ' + folder + '.' + warning, runCount:members.length, preservedMetadata:[...preservedMetadata]};
}

module.exports = {
  moveOutputToFolder,
  deleteOutputFolder,
  buildPipelineOutputDeletionPreview,
  buildPipelineOutputDeletionPlan,
  deletePipelineOutput,
  listPipelineOutputs,
  _test: {
    assertPathHasNoLinks,
    buildPipelineOutputDeletionPlan,
    buildPipelineOutputDeletionSet,
    canDeleteWholeRun,
    getAdjacentMetadataSidecarPaths,
    inspectDeletionPath,
    isMetadataSidecar,
    normalizeDeletionMode,
    resolvePipelineOutputContext,
    resolvePipelineOutputRoot,
  },
};

const storageOperations = require('./storageOperations');
storageOperations.protect(module.exports, ['deletePipelineOutput', 'deleteOutputFolder', 'moveOutputToFolder']);
