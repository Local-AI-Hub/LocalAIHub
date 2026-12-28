const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {apply,title,validate}=require('../shared/studio.cjs');

const {promisify}=require('util');
const zip=promisify(require('zlib').gzip),unzip=promisify(require('zlib').gunzip);
async function pack(scene){
  return (await zip(JSON.stringify(scene),{level:1})).toString('base64');
}
async function restore(entry){
  if(typeof entry!=='string')return entry;
  return JSON.parse((await unzip(Buffer.from(entry,'base64'),{maxOutputLength:32*1024*1024})).toString());
}
const pipelineCopy=new (require('async_hooks').AsyncLocalStorage)();
function createStudio(root){
  const summaries=new Map();
  let queue=Promise.resolve();
  const dir=path.join(root,'studio-3d');
  async function run({action,projectId,revision,name,operations,portableScene}){
    const owned=pipelineCopy.getStore();
    await assertNoReparsePointTraversal(root,dir);
    await fs.ensureDir(dir);
    if(action==='list'){
      const rows=[];
      for(const file of await fs.readdir(dir)){
        if(!/^[a-f0-9-]{36}\.json$/.test(file))continue;
        try{
          const {id,name,revision,disposable}=await run({action:'summary',projectId:file.slice(0,-5)});
          rows.push({id,name,revision,...(disposable?{disposable}: {})});
        }catch{ /* One damaged project must not hide the rest. */ }
      }
      return rows.sort((a,b)=>a.name.localeCompare(b.name));
    }
    const fresh=action==='create';
    const id=fresh?randomUUID():projectId;
    if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))throw Error('Choose a saved 3D project.');
    const file=path.join(dir,id+'.json');
    await assertNoReparsePointTraversal(root,file);
    let record;
    if(fresh){
      const scene=validate(portableScene?{...portableScene,version:1}:{version:1,name:title(name||'Untitled scene'),objects:[],camera:null,fps:24});
      record={scene,revision:1,past:[],future:[]};
      if(owned)record.disposable={revision:1,created:Date.now()};
    }else{
      const stat=await fs.stat(file).catch(()=>null);
      const stamp=stat&&[stat.ino,stat.size,stat.mtimeMs].join(':');
      if(action==='summary'&&stamp&&summaries.get(id)?.stamp===stamp)return {...summaries.get(id).row};
      try{record=await fs.readJson(file);validate(record.scene);}
      catch{throw Error('Could not open this 3D project. Check that it exists and is readable.');}
      if(action==='summary'){
        const row={id,name:record.scene.name,revision:record.revision,disposable:record.disposable};
        summaries.set(id,{stamp,row});return {...row};
      }
      if(action!=='open'){
        if(record.revision!==revision)throw Error('The scene changed. Reload before editing.');
        if(owned&&record.disposable)record.disposable.revision=revision+1;
        else delete record.disposable;
        const {past,future,scene}=record;
        if(action==='update'){
          const next=apply(scene,operations);
          if(next.objects.some(o=>o.links||o.constraintFrames||o.rig?.directions?.some(d=>d.studioInteraction))){
            await require('./studioInteractions').resolve(next);
            validate(next);
          }
          const checked=new Set();
          for(const operation of operations){
            if(!operation.patch||!('rig' in operation.patch||'source' in operation.patch||operation.patch.channel==='pose'))continue;
            const o=next.objects.find(v=>v.id===operation.id);
            if(!o?.rig||checked.has(o.id))continue;
            checked.add(o.id);
            await require('./characterService').inspect(next,o.id);
          }
          past.push(await pack(scene));
          while(past.length>1&&(past.length>25||past.reduce((n,e)=>n+(typeof e==='string'?e.length:JSON.stringify(e).length),0)>16*1024*1024))past.shift();
          record.scene=next;future.length=0;
        }else if(action==='undo'&&past.length){future.push(await pack(scene));record.scene=await restore(past.pop());}
        else if(action==='redo'&&future.length){past.push(await pack(scene));record.scene=await restore(future.pop());}
        else throw Error('That scene operation is unavailable.');
        validate(record.scene);
        record.revision++;
      }
    }
    // Earlier saves cached jumps between held interactions. Refresh those samples
    // in memory on open (also for portable scenes and history), without rewriting
    // the user's file or making missing character assets block relinking.
    const scene=record.scene;
    if(scene.interactionVersion!==2 && scene.objects.some(o=>o.links?.length>1 && !o.rig)){
      const updated=structuredClone(scene);
      try{
        await require('./studioInteractions').resolve(updated);
        record.scene=validate(updated);
      }catch{
        // Keep the saved animation available when its solver inputs are unavailable.
      }
    }
    if(action!=='open'){
      const tmp=file+'.'+randomUUID();
      try{await fs.writeJson(tmp,record,{flag:'wx'});await fs.rename(tmp,file);summaries.delete(id);}
      catch{await fs.unlink(tmp).catch(()=>{});throw Error('Could not save the scene. Check project storage and free space.');}
    }
    const missing=[];
    const exists=new Map();
    if(record.scene.stage?.hdri&&!await fs.pathExists(record.scene.stage.hdri))missing.push('environment');
    for(const o of record.scene.objects){
      for(const src of [o.source,o.texture,...(o.finishes||[]).map(v=>v.texture)]){
        if(!src)continue;
        if(!exists.has(src))exists.set(src,path.isAbsolute(src)&&!/^[/\\\\]{2}/.test(src)&&!!(await fs.stat(src).catch(()=>null))?.isFile());
        if(!exists.get(src)){missing.push(o.id);break;}
      }
    }
    return {...record.scene,id,revision:record.revision,missing,canUndo:!!record.past.length,canRedo:!!record.future.length};
  }
  return require("./storageOperations").writer(args=>{
    const result=queue.then(()=>run(args));
    queue=result.catch(()=>{});
    return result;
  });
}
let service,location;
function studio(args){
  const root=require('./configService').getAppPaths().projectsRoot;
  if(location!==root){service=createStudio(root);location=root;}
  return service(args);
}
module.exports={studio,createStudio,restore,pipelineStudio:args=>pipelineCopy.run(true,()=>studio(args)),withPipelineCopies:fn=>pipelineCopy.run(true,fn)};
