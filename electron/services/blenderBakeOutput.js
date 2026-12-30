const fs = require('fs-extra');
const path = require('path');
const {hash} = require('./externalQueue');
const {assertNoReparsePointTraversal} = require('./pathSafetyService');

function check(ok, name = 'manifest.json') {
  if (!ok) throw Error('Missing, unsafe or changed Blender bundle file (' + name + '). Restore the complete bake or run it again.');
}
async function safe(file) {
  await assertNoReparsePointTraversal(path.parse(file).root, file, 'Choose a Blender bundle folder without links or junctions.');
}
async function regular(folder, name) {
  const stat = await fs.lstat(path.join(folder, name)).catch(() => null);
  check(stat?.isFile() && stat.size > 0, name);
  return stat;
}

// Only the bake format defines filenames. Never resolve arbitrary manifest paths.
function dependencies(m) {
  check(m?.version === 1 && ['cloth','hair'].includes(m.spec?.engine) &&
    m.scene === 'scene.blend' && m.cache === '//motion.pc2' &&
    m.layers && typeof m.layers === 'object' && !Array.isArray(m.layers));
  const files = {'scene.blend':m.sceneHash, 'motion.pc2':m.sha256};
  const count = Object.keys(m.layers).length;
  for (let i = 0; i < count; i++) {
    const name = 'layer' + i + '.pc2';
    files[name] = m.layers[name];
  }
  check(Object.values(files).every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)));
  return files;
}

// Legacy layers can have different frame ranges and sample rates.
async function verifyCache(file, size, spec) {
  const name = path.basename(file);
  const handle = await fs.promises.open(file, 'r');
  try {
    const header = Buffer.alloc(32);
    check((await handle.read(header,0,32,0)).bytesRead === 32 &&
      header.toString('latin1',0,12) === 'POINTCACHE2\0' && header.readInt32LE(12) === 1, name);
    const points = header.readInt32LE(16), start = header.readFloatLE(20);
    const step = header.readFloatLE(24), samples = header.readInt32LE(28);
    check(points > 0 && samples > 0 && Number.isFinite(start) && Number.isFinite(step) &&
      step > 0 && size === 32 + 12 * points * samples, name);
    if (spec) check(points === spec.points && start === spec.start && step === 1 &&
      samples === spec.end - spec.start + 1 && size === spec.cacheBytes, name);
  } finally {
    await handle.close();
  }
}

// Avoid re-reading large unchanged caches on repeated Outputs refreshes.
// Publication always verifies newly staged bytes independently.
const verified = new Map();
async function inspect(folder, expected) {
  await safe(folder);
  const manifest = path.join(folder, 'manifest.json');
  const stat = await regular(folder, 'manifest.json');
  const digest = await hash(manifest);
  if (expected) check(expected['manifest.json'] === digest);
  const m = await fs.readJson(manifest);
  const files = dependencies(m);
  if (expected) check(Object.keys(expected).length === Object.keys(files).length + 1);
  let bundleBytes = stat.size;
  for (const [name, checksum] of Object.entries(files)) {
    if (expected) check(expected[name] === checksum, name);
    const file = path.join(folder, name);
    const info = await regular(folder, name);
    const key = [info.ino,info.size,info.ctimeMs,info.mtimeMs,checksum].join(':');
    if (name.endsWith('.pc2')) await verifyCache(file, info.size, name === 'motion.pc2' ? m.spec : null);
    if (expected || verified.get(file) !== key) {
      check(await hash(file) === checksum, name);
      if (!expected) {
        if (verified.size >= 1024) verified.clear();
        verified.set(file,key);
      }
    }
    bundleBytes += info.size;
  }
  return {engine:m.spec.engine, files:{...files,'manifest.json':digest}, bundleBytes};
}

async function describe(folder, bake, title = path.basename(folder), role = 'output') {
  const {buildFileArtifact} = require('./pipelineArtifactService');
  const scene = await buildFileArtifact(path.join(folder,'scene.blend'), {kind:'file',displayName:title,role});
  const supportingPaths = Object.keys(bake.files).filter(n => n !== 'scene.blend').map(n => path.join(folder,n));
  return {...scene, blenderBake:bake, directoryPath:folder, destinationPath:folder,
    manifestPath:path.join(folder,'manifest.json'), metadataPaths:supportingPaths, supportingPaths,
    summary:title + ' (Blender ' + bake.engine + ' bundle, ' + (supportingPaths.length-1) + ' PC2)'};
}

async function discover(folder) {
  return describe(folder, await inspect(folder));
}

async function publish(artifact, folder, stagingRoot, title, role, allocated) {
  const source = path.dirname(artifact.filePath);
  const {files,engine} = artifact.blenderBake;
  check(path.basename(artifact.filePath) === 'scene.blend' && files && files['manifest.json']);
  await safe(source);
  await safe(folder);
  await safe(stagingRoot);
  await fs.ensureDir(stagingRoot);
  const tmp = await fs.mkdtemp(path.join(stagingRoot,'bake-'));
  try {
    for (const name of Object.keys(files)) {
      check(/^(scene\.blend|manifest\.json|motion\.pc2|layer\d+\.pc2)$/.test(name));
      await regular(source,name);
      await fs.copyFile(path.join(source,name),path.join(tmp,name),fs.constants.COPYFILE_EXCL);
    }
    // The worker's scene digest binds the relative modifier paths to this exact file set.
    const bake = await inspect(tmp,files);
    check(bake.engine === engine);
    check(!await fs.pathExists(folder));
    await fs.rename(tmp,folder);
    allocated?.(folder);
    return await describe(folder,bake,title,role);
  } finally {
    await fs.remove(tmp);
  }
}

module.exports = {publish,discover};
