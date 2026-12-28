const path = require('path');
const fs = require('fs-extra');
const {computeFileSha256} = require('./downloadIntegrityService');
const marker = 'localaihub-hyperframes.json';

// Only walk trees already bounded and checked for links by the renderer.
// Never resolve a path supplied by a portable manifest.
async function inventory(root, sub = '') {
  const files = [];
  for (const name of (await fs.readdir(path.join(root,sub))).sort()) {
    const key = sub ? sub + '/' + name : name;
    if (key === marker) continue;
    const file = path.join(root,key);
    const stat = await fs.lstat(file);
    if (stat.isDirectory()) files.push(...await inventory(root,key));
    else files.push({name:key, bytes:stat.size, sha256:await computeFileSha256(file)});
  }
  return files;
}

async function verifyStaged(root) {
  const file = path.join(root,marker);
  if (!await fs.pathExists(file)) return;
  const invalid = new Error('This saved HyperFrames project is incomplete or changed. Restore the original project folder.');
  if ((await fs.stat(file)).size > 1024*1024) throw invalid;
  const data = await fs.readJson(file).catch(()=>null);
  if (data?.version !== 1 || JSON.stringify(data.files) !== JSON.stringify(await inventory(root))) throw invalid;
  // Managed imports can be edited independently of the portable snapshot.
  await fs.remove(file);
}

function describe(root,data) {
  const displayName = path.basename(root);
  return {kind:'file', role:'output', isFinalOutput:true, directoryPath:root, destinationPath:root,
    fileName:'index.html', filePath:path.join(root,'index.html'), displayName,
    hyperFramesProject:{folderPath:root,entry:'index.html',fileCount:data.files.length,manifestPath:path.join(root,marker)},
    hyperFramesComposition:data.composition,
    summary:'Portable HyperFrames project with ' + data.files.length + ' files.'};
}

async function publish(artifact,dirs,destination) {
  const {copyCompositionProjectSafely,scanStagedCompositionForRemoteReferences} = require('./hyperFramesRenderService');
  const source = path.dirname(artifact.filePath);
  const relative = path.relative(dirs.artifactsDir,source);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || path.basename(artifact.filePath)!=='index.html')
    throw new Error('Save a generated HyperFrames composition from this run.');
  await require('./pathSafetyService').assertNoReparsePointTraversal(dirs.artifactsDir,source);
  const stage = await fs.mkdtemp(path.join(dirs.artifactsDir,'portable-'));
  try {
    await copyCompositionProjectSafely(source,stage);
    await scanStagedCompositionForRemoteReferences(stage);
    const files = await inventory(stage);
    if (JSON.stringify(files)!==JSON.stringify(artifact.hyperFramesFiles))
      throw new Error('A generated project file changed or is missing. Compose the project again.');
    const {settings,durationSeconds,captionCount,scenePlanTitle} = artifact.hyperFramesComposition;
    const data = {version:1,files,composition:{settings,durationSeconds,captionCount,scenePlanTitle}};
    await fs.writeJson(path.join(stage,marker),data,{flag:'wx'});
    const {DEFAULT_STAGING_LIMITS:limits}=require('./hyperFramesRenderService');
    const manifestBytes=(await fs.stat(path.join(stage,marker))).size;
    if (manifestBytes>1024*1024 || files.length+1>limits.maxFiles || files.reduce((n,x)=>n+x.bytes,0)+manifestBytes>limits.maxTotalBytes)
      throw new Error('Reduce the project size before saving a portable copy.');
    await fs.rename(stage,destination);
    return describe(destination,data);
  } finally { await fs.remove(stage); }
}
module.exports={marker,describe,publish,verifyStaged,inventory};
