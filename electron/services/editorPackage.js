const fs=require('fs-extra');
const path=require('path');
const {randomUUID,createHash}=require('crypto');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const {metadata}=require('./productionAssets');
const {inspect}=require('./editorAssets');
const ext=new Set([...require('./cameraPhoto').extensions,...'ttf otf xmp cube icc icm png jpg jpeg bmp gif tif tiff avif webp mp4 m4v mov mkv avi webm wmv mpg mpeg wav mp3 m4a aac ogg opus flac aiff aif wma'.split(' ')]);
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const invalid=()=>{throw Error('This package is damaged, incomplete or contains an unsafe reference. Collect it again from the original project.');};
async function hash(file){
  const h=createHash('sha256');
  for await(const data of fs.createReadStream(file))h.update(data);
  return h.digest('hex');
}
async function folder(dir){
  if(typeof dir!=='string'||!path.isAbsolute(dir)||/^[/\\]{2}/.test(dir)||!(await fs.stat(dir)).isDirectory())throw Error('Choose an existing local package folder.');
  await safe(path.parse(dir).root,dir);
}
// Only editor document fields are serialized. Never follow arbitrary path-like notes.
async function walk(obj,file,child,fonts,depth=0){
  if(depth>64)invalid();
  for(const [k,v] of Object.entries(obj)){
    if(['__proto__','constructor','prototype'].includes(k))invalid();
    if(v&&typeof v==='object')await walk(v,file,child,fonts,depth+1);
    else if(typeof v==='string'){
      if(k==='projectId')obj[k]=await child(v);
      else if(['filePath','sidecarPath','masterPath','original'].includes(k)&&v)obj[k]=await file(v);
      else if(k==='font')fonts.add(v);
      else if(/(?:password|secret|token|apiKey|authorization|credential)/i.test(k)||/github_pat_|gh[pousr]_|sk-[\w-]{16}|bearer\s+\S+|(?:token|password|secret|api[_ -]?key|signature)["']?\s*[:=]|:\/\/[^/\s]+@|(?:^|[\s\"'=])[a-z]:[\\/]|\\\\/i.test(v))
        throw Error('Remove credentials and absolute paths from project text before packaging.');
    }
  }
}
async function collect(dir,id,read,recipeOf,includeFonts=false){
  await folder(dir);
  const stage=path.join(dir,'.collect-'+randomUUID()),target=path.join(dir,'Hub-project-'+randomUUID());
  const files=[],projects=[],seen=new Map(),active=new Set(),fonts=new Set();
  async function copy(file){
    if(seen.has(file))return seen.get(file);
    const suffix=path.extname(file).slice(1).toLowerCase();
    if(!path.isAbsolute(file)||/^[/\\]{2}/.test(file)||!ext.has(suffix))throw Error('A project dependency cannot be packaged. Check media types and local paths.');
    if(!(await fs.stat(file).catch(()=>null))?.isFile())throw Error('Missing project dependency. Relink '+path.basename(file)+' before collecting.');
    const relative='media/'+files.length+'.'+suffix,dest=path.join(stage,relative);
    await fs.copyFile(file,dest);
    const sha256=await hash(dest);
    if(await hash(file)!==sha256)throw Error('A source changed during collection. Try again.');
    files.push({path:relative,sha256,bytes:(await fs.stat(dest)).size});
    seen.set(file,relative);return relative;
  }
  async function visit(projectId){
    if(active.has(projectId)||active.size>32||projects.length>256)invalid();
    if(projects.some(p=>p.id===projectId))return projectId;
    active.add(projectId);
    const doc=(await read(projectId)).working;
    const boardMedia=require('./shotBoard').dependencies(doc.shotBoard);
    const media=(await inspect(doc)).filter(a=>a.uses.length||doc.production?.[a.id]||boardMedia.has(a.id));
    const row=structuredClone({id:projectId,type:doc.type,name:doc.name,asset:doc.asset,blankCanvas:!!doc.blankCanvas,
      recipe:recipeOf(doc),shotBoard:doc.shotBoard,mediaBin:media.filter(a=>a.id!==doc.asset.id).map(({id,filePath})=>({id,filePath})),
      production:Object.fromEntries(media.filter(a=>doc.production?.[a.id]).map(a=>[a.id,metadata(doc.production[a.id])])),
      cameraVersions:doc.cameraVersions?.filter(v=>media.some(a=>a.filePath===v.filePath))});
    await walk(row,copy,visit,fonts);
    projects.push(row);active.delete(projectId);return projectId;
  }
  try{
    await fs.ensureDir(path.join(stage,'media'));
    await visit(id);
    const includedFonts=[],warnings=[];
    if(includeFonts&&fonts.size){
      const library=require('./assetLibraryService');
      for(const lib of await library.listAssetLibraries('fonts')){
        for(const item of lib.items||[]){
          const family=[...fonts].find(f=>f.toLowerCase()===item.fontFamily?.toLowerCase());
          if(!family)continue;
          const resolved=await library.resolveAssetLibraryFontForUse(lib.id,item.id);
          includedFonts.push({family,path:await copy(resolved.filePath)});
        }
      }
    }
    for(const family of fonts){
      const included=includedFonts.filter(f=>f.family===family);
      warnings.push(included.length?'Install '+family+' on the destination if needed. Included '+included.map(f=>f.path).join(', '):
        'Check installed font and redistribution rights for '+family+'. No font file included.');
    }
    if(projects.some(p=>p.cameraVersions?.length))warnings.push('Developed images are included. Further RAW development requires darktable.');
    const manifest=path.join(stage,'manifest.json');
    await fs.writeJson(manifest,{format:'local-ai-hub-project',version:1,root:id,files,projects,includedFonts,warnings},{spaces:2});
    await fs.writeFile(path.join(stage,'manifest.sha256'),await hash(manifest));
    await fs.rename(stage,target);
    return {folderPath:target,files:files.length,projects:projects.length,warnings};
  }finally{await fs.remove(stage);}
}
async function restore(dir,type,root,{emptyDocument,sourceInfo,fresh,fileFor}){
  await folder(dir);
  const target=path.join(root,'editor-assets','portable',randomUUID()),created=[];
  await safe(root,target);
  try{
    const manifest=path.join(dir,'manifest.json'),digest=path.join(dir,'manifest.sha256');
    await safe(dir,manifest);await safe(dir,digest);
    if((await fs.stat(manifest)).size>64000000||(await fs.stat(digest)).size!==64||await hash(manifest)!==await fs.readFile(digest,'utf8'))invalid();
    const m=await fs.readJson(manifest);
    if(m.format!=='local-ai-hub-project'||m.version!==1||!Array.isArray(m.projects)||m.projects.length>257||m.projects.at(-1)?.id!==m.root||!Array.isArray(m.files))invalid();
    if(m.projects.at(-1).type!==type)throw Error('Open this package from its matching photo or video editor.');
    const files=new Map(),ids=new Map();
    await fs.ensureDir(target);
    for(const [i,f] of m.files.entries()){
      const suffix=path.extname(f.path).slice(1);
      if(!ext.has(suffix)||f.path!=='media/'+i+'.'+suffix)invalid();
      const source=path.join(dir,f.path),dest=path.join(target,path.basename(f.path));
      await safe(dir,source);
      if((await fs.stat(source)).size!==f.bytes)invalid();
      await fs.copyFile(source,dest);
      if(await hash(dest)!==f.sha256)invalid();
      files.set(f.path,dest);
    }
    const localFiles=new Set(files.values());
    let out;
    for(const row of m.projects){
      if(!uuid.test(row.id)||ids.has(row.id)||!uuid.test(row.asset.id)||!['photoEditor','sceneEditor'].includes(row.type))invalid();
      await walk(row,k=>files.get(k)||invalid(),k=>ids.get(k)||invalid(),new Set());
      const doc=emptyDocument(row.type,row.name,sourceInfo(row.asset.filePath,row.type),row.recipe);
      doc.asset.id=row.asset.id;
      if(doc.layers)doc.layers[0].assetId=row.asset.id;
      if(doc.sequence&&!doc.timelineRecipe)doc.sequence.tracks[0].clips[0].assetId=row.asset.id;
      if(row.blankCanvas)doc.blankCanvas=true;
      doc.mediaBin=row.mediaBin.map(({id,filePath})=>{
        if(!uuid.test(id)||!localFiles.has(filePath))invalid();
        return {id,filePath};
      });
      doc.production={};
      for(const [id,v] of Object.entries(row.production)){
        if(!uuid.test(id))invalid();
        doc.production[id]=metadata(v);
      }
      if(row.shotBoard)doc.shotBoard=require('./shotBoard').normalize(row.shotBoard,await inspect(doc),row.shotBoard);
      if(row.cameraVersions)doc.cameraVersions=row.cameraVersions;
      const id=randomUUID();
      created.push(await fileFor(id));
      out=await fresh(doc,'',false,id);
      ids.set(row.id,id);
    }
    return out;
  }catch(e){
    for(const file of created)await fs.remove(file);
    await fs.remove(target);
    if(e.message.startsWith('Open this package'))throw e;
    if(e.code==='ENOSPC')throw Error('Free more space to import this project.');
    invalid();
  }
}
module.exports={collect,restore};

