// Resolve stable IDs under the same storage exclusion as maintenance. Only
// move reviewed entries on their own volume. Never follow links or erase sources.
const fs=require('fs-extra'),path=require('path');
const {randomUUID,createHash}=require('crypto');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const storage=require('./storageOperations');
const paths=()=>require('./configService').getAppPaths();
const digest=s=>createHash('sha256').update(s).digest('hex');
const policy=()=>path.join(paths().configRoot,'studio-retention.json');
const uuid=/^[a-f0-9-]{36}$/;
async function entries(dir){
  return fs.readdir(dir,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
}
async function fingerprint(root,file){
  await safe(root,file);
  const stat=await fs.lstat(file);
  if(stat.isSymbolicLink()||!stat.isFile()&&!stat.isDirectory())throw Error('Choose a regular managed file or folder.');
  const info=[stat.ino,stat.size,stat.mtimeMs];
  if(stat.isDirectory()){
    for(const item of await entries(file))info.push([item.name,await fingerprint(root,path.join(file,item.name))]);
  }else info.push(await require('./downloadIntegrityService').computeFileSha256(file));
  return digest(JSON.stringify(info));
}
const norm=s=>s.replaceAll('\\','/').toLowerCase();
async function dependencies(kind,id,files){
  const {projectsRoot,configRoot,runtimesRoot}=paths();
  const names=files.map(norm);
  function linked(value){
    if(typeof value==='string'){
      if(kind!=='output'&&value===id)return true;
      const text=norm(value);
      return names.some(f=>text===f||text.startsWith(f+'/'));
    }
    return value&&typeof value==='object'&&Object.values(value).some(linked);
  }
  async function scan(root,dir,deep=false){
    await safe(root,dir);
    for(const item of await entries(dir)){
      const file=path.join(dir,item.name);
      if(files.some(f=>norm(f)===norm(file)))continue;
      if(item.isSymbolicLink())throw Error('Cannot verify dependencies through linked storage.');
      if(deep&&item.isDirectory()){
        await scan(root,file,true);
      }else if(item.isFile()&&/\.(json|json\.scene|gltf)$/i.test(item.name)){
        await safe(root,file);
        const value=await fs.readJson(file).catch(()=>{throw Error('A damaged record prevents checking dependencies.');});
        if(kind==='output'&&/\.gltf$/i.test(item.name)){
          for(const part of [...(value.images||[]),...(value.buffers||[])]){
            if(part.uri&&!part.uri.startsWith('data:')&&linked(path.resolve(dir,decodeURIComponent(part.uri))))throw Error('A linked model still needs this output.');
          }
        }
        if(linked(value))throw Error('This item is referenced by '+item.name+'. No dependent items were removed.');
        if(dir===path.join(projectsRoot,'studio-3d')&&kind==='output'){
          for(const entry of [...(value.past||[]),...(value.future||[])])
            if(linked(await require('./studioService').restore(entry)))throw Error('Studio history still references this output.');
        }
      }
    }
  }
  for(const name of ['studio-3d','editors'])await scan(projectsRoot,path.join(projectsRoot,name));
  await scan(configRoot,path.join(configRoot,'pipelines'));
  if(kind==='studio'){
    const jobs=path.join(projectsRoot,'studio-production',id);
    await safe(projectsRoot,jobs);
    if((await entries(jobs)).length)throw Error('This scene owns production jobs. Keep it for render recovery.');
  }
  if(kind==='output'||kind==='studio'){
    await scan(projectsRoot,path.join(projectsRoot,'studio-production'),true);
    await scan(runtimesRoot,path.join(runtimesRoot,'pipeline-runs'),true);
  }
}
async function target(deps,kind,id,promote=false){
  const {projectsRoot,configRoot,runtimesRoot}=paths();
  let root=projectsRoot,files,name,revision;
  if(['editor','studio'].includes(kind)&&uuid.test(id)){
    const file=path.join(root,kind==='editor'?'editors':'studio-3d',id+'.json');
    await safe(root,file);
    const record=await fs.readJson(file);
    name=kind==='studio'?record.scene?.name:record.id===id&&record.working?.name;
    revision=record.revision;
    if(!name||promote&&record.disposable?.revision!==revision)throw Error('Choose an unchanged disposable project to promote.');
    files=[file];
  }else if(kind==='pipeline'&&id){
    root=configRoot;
    const dir=path.join(root,'pipelines');
    await safe(root,dir);
    for(const file of await entries(dir))if(file.name.endsWith('.json'))await safe(root,path.join(dir,file.name));
    const {filePath,existing}=await deps.store.locatePipeline(dir,id);
    if(!existing||existing.id!==id)throw Error('Choose a saved pipeline ID.');
    files=[filePath];name=existing.name;
  }else if(kind==='output'&&id){
    root=runtimesRoot;
    const hits=(await deps.listOutputs(undefined,id)).filter(o=>o.id===id);
    if(hits.length!==1)throw Error('Choose one saved output ID.');
    const row=hits[0];
    await safe(root,row.outputPath);
    const plan=await require('./pipelineOutputStoreService').buildPipelineOutputDeletionPlan(row.outputPath,{includeIntermediates:false});
    files=plan.deletionPaths;name=row.fileName;
    if(!files.includes(plan.outputPath)||files.some(f=>!f.startsWith(plan.outputsRoot+path.sep)))throw Error('This output requires linked cleanup. Use Outputs to review it.');
  }else throw Error('Choose a kind and exact saved target ID.');
  const stamps=await Promise.all(files.map(file=>fingerprint(root,file)));
  if(!promote)await dependencies(kind,id,files);
  return {kind,id,name,revision,files,stamps,root};
}
async function move(row){
  const dir=path.join(row.root,'hub-recovery',randomUUID());
  await safe(row.root,dir);await fs.ensureDir(dir);await safe(row.root,dir);
  await fs.writeJson(path.join(dir,'restore.json'),row,{flag:'wx'});
  const moved=[];
  try{
    for(const [i,file] of row.files.entries()){
      if(await fingerprint(row.root,file)!==row.stamps[i])throw Error('Target changed. Preview again.');
      const to=path.join(dir,String(i));
      await fs.rename(file,to);moved.push([file,to]);
    }
  }catch(e){
    for(const [file,to] of moved.reverse())if(!await fs.pathExists(file))await fs.rename(to,file);
    throw e;
  }
  return dir;
}
async function expired(days){
  const rows=[],dir=path.join(paths().projectsRoot,'studio-3d');
  if(!days)return rows;
  await safe(paths().projectsRoot,dir);
  for(const item of await entries(dir)){
    if(rows.length>=10)break;
    if(!/^[a-f0-9-]{36}\.json$/.test(item.name)||!item.isFile())continue;
    try{
      const file=path.join(dir,item.name);
      await safe(paths().projectsRoot,file);
      const {disposable:d,revision}=await fs.readJson(file);
      if(d&&d.revision===revision&&d.created>0&&Date.now()-d.created>=days*86400000)
        rows.push(await target({},'studio',item.name.slice(0,-5)));
    }catch{/* Referenced or unverifiable copies stay in place. */}
  }
  return rows;
}
function create(deps){
  const confirmations=new Map();
  return {clear:()=>confirmations.clear(),run:args=>storage.exclusive(async()=>{
    const {action,kind,targetId,days,confirmation}=args;
    if(['paused','running'].includes(deps.execution?.getActiveRunSnapshot?.()?.status))throw Error('Wait for the pipeline to finish.');
    const retention=action==='retention',promote=action==='promote';
    if(retention&&days==null||promote&&kind!=='studio')throw Error('Specify retention days or choose a Studio copy to promote.');
    const rows=retention?await expired(days):[await target(deps,kind,targetId,promote)];
    const plan={action,days,rows,recoverable:true,includesSources:false,includesIntermediates:false};
    const hash=digest(JSON.stringify(plan));
    if(!confirmation){
      const token=randomUUID();
      confirmations.set(token,{hash,expires:Date.now()+300000});
      if(confirmations.size>32)confirmations.delete(confirmations.keys().next().value);
      return {...plan,preview:true,confirmation:token};
    }
    const prior=confirmations.get(confirmation);confirmations.delete(confirmation);
    if(!prior||prior.hash!==hash||prior.expires<Date.now())throw Error('Confirmation expired or target changed. Preview again.');
    if(promote){
      const file=rows[0].files[0],record=await fs.readJson(file);
      delete record.disposable;
      const tmp=file+'.'+randomUUID();
      await fs.writeJson(tmp,record,{flag:'wx'});await fs.rename(tmp,file);
    }else if(retention){
      await safe(paths().configRoot,policy());await fs.writeJson(policy(),{days});
    }
    const recovery=[];
    if(!promote)for(const row of rows)recovery.push(await move(row));
    return {...plan,preview:false,recovery};
  })};
}
async function sweep(){
  await safe(paths().configRoot,policy());
  const days=(await fs.readJson(policy()).catch(()=>null))?.days;
  if(Number.isInteger(days)&&days>=1&&days<=3650)await storage.exclusive(async()=>{
    for(const row of await expired(days))await move(row);
  },()=>{});
}
module.exports={create,sweep};
