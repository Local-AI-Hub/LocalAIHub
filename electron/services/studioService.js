const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {apply,title,validate}=require('../shared/studio.cjs');

function createStudio(root){
  let queue=Promise.resolve();
  const dir=path.join(root,'studio-3d');
  async function run({action,projectId,revision,name,operations,portableScene}){
    await assertNoReparsePointTraversal(root,dir);
    await fs.ensureDir(dir);
    if(action==='list'){
      const rows=[];
      for(const file of await fs.readdir(dir)){
        if(!/^[a-f0-9-]{36}\.json$/.test(file))continue;
        try{
          const {id,name,revision}=await run({action:'summary',projectId:file.slice(0,-5)});
          rows.push({id,name,revision});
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
    }else{
      try{record=await fs.readJson(file);validate(record.scene);}
      catch{throw Error('Could not open this 3D project. Check that it exists and is readable.');}
      if(action==='summary')return {id,name:record.scene.name,revision:record.revision};
      if(action!=='open'){
        if(record.revision!==revision)throw Error('The scene changed. Reload before editing.');
        const {past,future,scene}=record;
        if(action==='update'){
          const next=apply(scene,operations);
          for(const operation of operations){
            if(!operation.patch||!('rig' in operation.patch||'source' in operation.patch))continue;
            const o=next.objects.find(v=>v.id===operation.id);
            if(o?.rig)await require('./characterService').inspect(next,o.id);
          }
          past.push(scene); if(past.length>25)past.shift();
          record.scene=next;future.length=0;
        }else if(action==='undo'&&past.length){future.push(scene);record.scene=past.pop();}
        else if(action==='redo'&&future.length){past.push(scene);record.scene=future.pop();}
        else throw Error('That scene operation is unavailable.');
        validate(record.scene);
        record.revision++;
      }
    }
    if(action!=='open'){
      const tmp=file+'.'+randomUUID();
      try{await fs.writeJson(tmp,record,{flag:'wx'});await fs.rename(tmp,file);}
      catch{await fs.unlink(tmp).catch(()=>{});throw Error('Could not save the scene. Check project storage and free space.');}
    }
    const missing=[];
    for(const o of record.scene.objects){
      for(const src of [o.source,o.texture])if(src&&(!path.isAbsolute(src)||/^[\\/]{2}/.test(src)||!(await fs.stat(src).catch(()=>null))?.isFile())){missing.push(o.id);break;}
    }
    return {...record.scene,id,revision:record.revision,missing,canUndo:!!record.past.length,canRedo:!!record.future.length};
  }
  return args=>{
    const result=queue.then(()=>run(args));
    queue=result.catch(()=>{});
    return result;
  };
}
let service,location;
function studio(args){
  const root=require('./configService').getAppPaths().projectsRoot;
  if(location!==root){service=createStudio(root);location=root;}
  return service(args);
}
module.exports={studio,createStudio};
