const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const assets=require('./editorAssets');
const roles=['character','prop','background','voice','look','other'];
function metadata(value){
  const m={approved:value.approved===true};
  for(const field of ['name','role','variant','source','model','settings','notes']){
    const s=String(value[field]??'').trim();
    if(s.length>2000||/github_pat_|gh[pousr]_|sk-[\w-]{16}|bearer\s+\S+|(?:token|secret|password|api[_ -]?key|authorization|signature|credential)["']?\s*[:=]|:\/\/[^/\s]+@|(?:^|[\s\"'=])[a-z]:[\\/]|\\\\/i.test(s))
      throw Error('Use short, shareable production notes without credentials or local paths.');
    m[field]=s;
  }
  if(!m.name||!roles.includes(m.role))throw Error('Choose a role and name for the production asset.');
  return m;
}
async function manage(doc,args,paths){
  const d=args.production||{},base=paths.librariesRoot||path.join(paths.managedRoot||paths.projectsRoot,'libraries');
  const root=path.join(base,'production-assets');
  await safe(base,root);
  await fs.ensureDir(root);
  async function item(id){
    if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Choose a production library entry.');
    const dir=path.join(root,id),manifest=path.join(dir,'asset.json');
    await safe(root,manifest);
    const row=await fs.readJson(manifest);
    if(!/^media\.[a-z0-9]{2,6}$/.test(row.file))throw Error('The production asset is damaged.');
    const filePath=path.join(dir,row.file);
    await safe(root,filePath);
    return {id,filePath,...metadata(row)};
  }
  if(d.mode==='list'){
    const entries=[];
    for(const id of await fs.readdir(root))if(/^[a-f0-9-]{36}$/.test(id))entries.push(await item(id));
    return {entries:entries.sort((a,b)=>a.name.localeCompare(b.name))};
  }
  const records=doc.production??={};
  if(d.mode==='attach'){
    const row=await item(d.id);
    await assets.change(doc,'importMedia',{files:[row.filePath]});
    const a=(await assets.inspect(doc)).find(a=>a.filePath===row.filePath);
    records[a.id]=metadata(row);
    return;
  }
  const a=(await assets.inspect(doc)).find(a=>a.id===args.assetId);
  if(!a)throw Error('Choose a project asset.');
  if(d.mode==='detach'){delete records[a.id];return;}
  if(!['tag','publish'].includes(d.mode))throw Error('Choose a production library action.');
  records[a.id]=metadata(d);
  if(d.mode==='publish'){
    if(a.missing)throw Error('Relink this asset before adding it to the library.');
    const dir=path.join(root,randomUUID()),file='media'+path.extname(a.filePath).toLowerCase();
    await fs.mkdir(dir);
    try{
      await fs.copyFile(a.filePath,path.join(dir,file));
      await fs.writeJson(path.join(dir,'asset.json'),{version:1,file,...records[a.id]});
    }catch(e){await fs.remove(dir);throw e;}
  }
}
module.exports={manage,metadata};

