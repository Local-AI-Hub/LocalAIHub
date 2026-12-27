const path = require('path');
const fs = require('fs-extra');
const { randomUUID } = require('crypto');
const { fileURLToPath, pathToFileURL } = require('url');
const { promisify } = require('util');
const gzip = promisify(require('zlib').gzip);
const gunzip = promisify(require('zlib').gunzip);
const { assertNoReparsePointTraversal } = require('./pathSafetyService');

function relocate(value, mappings) {
  const url = /^file:\/\//i.test(value);
  let file;
  try { file = url ? fileURLToPath(value) : value; } catch { return value; }
  if (!path.isAbsolute(file)) return value;
  for (const { from, to } of mappings) {
    const relative = path.relative(from, file);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) continue;
    const next = path.join(to, relative);
    return url ? pathToFileURL(next).href : next;
  }
  return value;
}

// Walk structured references only. Text, prompts, IDs and relative package paths
// must survive even if they contain a literal example of an old path.
function rewrite(value, mappings, key = '', cameraVersion = false) {
  if (Array.isArray(value)) return value.map(item => rewrite(item, mappings, key));
  if (value && typeof value === 'object') {
    const camera = key === 'cameraVersions' || ('masterPath' in value && 'filePath' in value);
    for (const name of Object.keys(value)) value[name] = rewrite(value[name], mappings, name, camera);
  } else if (typeof value === 'string' && (key === 'hdri' || (key === 'original' && cameraVersion) || /(?:paths?|files?|urls?|uris?|roots?|dirs?|director(?:y|ies)|sources?|texture|mask|folder|destination|frames|images|media|audio|video|src)$/i.test(key))) {
    return relocate(value, mappings);
  }
  return value;
}

async function rewriteDocument(file, mappings, backups) {
  const doc = await fs.readJson(file);
  const before = JSON.stringify(doc);
  if (doc?.scene && Array.isArray(doc.past) && Array.isArray(doc.future)) {
    for (const stack of [doc.past, doc.future]) {
      for (let i = 0; i < stack.length; i++) {
        if (typeof stack[i] !== 'string') continue;
        const scene = JSON.parse((await gunzip(Buffer.from(stack[i], 'base64'), { maxOutputLength: 32 * 1024 * 1024 })).toString());
        const old = JSON.stringify(scene);
        const next = JSON.stringify(rewrite(scene, mappings));
        if (old !== next) stack[i] = (await gzip(next, { level: 1 })).toString('base64');
      }
    }
  }
  const next = JSON.stringify(rewrite(doc, mappings));
  if (before === next) return;
  const backup = file + '.' + randomUUID() + '.original';
  const tmp = backup + '.new';
  try {
    await fs.writeFile(tmp, next, { flag: 'wx' });
    await fs.copyFile(file, backup, fs.constants.COPYFILE_EXCL);
    backups.push({ file, backup });
    await fs.rename(tmp, file);
  } finally { await fs.unlink(tmp).catch(() => {}); }
}

function owned(category, relative) {
  switch (category) {
    case 'projects':
      return /^(editors|studio-3d)\/[a-f0-9-]{36}\.json$/i.test(relative)
        || /^studio-production\/[^/]+\/[a-f0-9-]{36}\.json(?:\.scene)?$/i.test(relative)
        || /^editor-presets-[^/]+\.json$|^editor-assets\/camera\/.*\/development\.json$/i.test(relative);
    case 'runtimes':
      return /^pipeline-runs\/[^/]+\/(?:outputs|artifacts)\/(?:.*\/)?(?:manifest|refinement|.+\.(?:image|video|audio|transcription|image-analysis|composition-export|subtitle))\.json$/i.test(relative);
    case 'libraries': return /^(?:(?:[^/]+\/){1,2}manifest|studio-presets\/[^/]+\/(?:asset|preset))\.json$/i.test(relative);
    case 'pipelines': return /^[^/]+\.json$/i.test(relative);
    default: return false;
  }
}

// Enumerate only source entries, never pre-existing destination documents.
async function collectDocuments(entry, files) {
  const { sourcePath, targetPath, categoryId } = entry;
  const roots = { projects: ['editors', 'studio-3d', 'studio-production', 'editor-assets/camera'],
    runtimes: ['pipeline-runs'], libraries: [], pipelines: [] }[categoryId];
  if (!roots) return;
  async function visit(relative) {
    const dir = path.join(sourcePath, relative);
    await assertNoReparsePointTraversal(path.parse(dir).root, dir);
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      const name = relative ? relative + '/' + item.name : item.name;
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) {
        if (categoryId === 'pipelines' || (roots.length && !roots.some(root =>
          name === root || root.startsWith(name + '/') || name.startsWith(root + '/')))) continue;
        await visit(name);
      } else if (item.isFile() && owned(categoryId, name)) files.push(path.join(targetPath, name));
    }
  }
  try { await fs.lstat(sourcePath); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  await visit('');
}

// Long-lived main-process caches must follow the same successful move as disk state.
const listeners = new Set();
function onMigration(listener) { listeners.add(listener); }
function committed(mappings) {
  for (const listener of listeners) listener(value => rewrite(value, mappings));
}
module.exports = { collectDocuments, rewriteDocument, onMigration, committed };
