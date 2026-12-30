const fs=require('fs-extra'),path=require('path'),{randomUUID}=require('crypto');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const {title}=require('../shared/studio.cjs');
const images={'.png':'image/png','.jpeg':'image/jpeg','.jpg':'image/jpeg','.webp':'image/webp'};
const ext=file=>path.extname(file).toLowerCase();
function local(file){
  if(!file||!path.isAbsolute(file)||/^[\\/]{2}/.test(file)||file.slice(2).includes(':')||file.includes('\0'))throw Error('Choose a local asset.');
}
async function media(file,dependencies,retainBinary=false){
  local(file);
  let remaining=128*1024*1024;
  async function bytes(f){
    dependencies?.add(f);
    const stat=await fs.stat(f);
    if(!stat.isFile()||(remaining-=stat.size)<0)throw Error('Use a model or image under 128 MB including textures.');
    return fs.readFile(f);
  }
  function image(data,mime){
    if(!(mime==='image/png'&&data.readUInt32BE(0)===0x89504e47||mime==='image/jpeg'&&data.readUInt16BE(0)===0xffd8||mime==='image/webp'&&data.toString('ascii',8,12)==='WEBP'))throw Error('This image is damaged or has the wrong extension.');
    return 'data:'+mime+';base64,'+data.toString('base64');
  }
  const kind=ext(file);
  if(images[kind])return {url:image(await bytes(file),images[kind])};
  if(!['.glb','.gltf'].includes(kind))throw Error('Choose a GLB or glTF 2 model.');
  const data=await bytes(file);
  let doc,bin;
  if(kind==='.glb'){
    if(data.toString('ascii',0,4)!=='glTF'||data.readUInt32LE(4)!==2||data.readUInt32LE(8)!==data.length)throw Error('Invalid GLB 2 header.');
    const end=20+data.readUInt32LE(12);
    doc=JSON.parse(data.toString('utf8',20,end));
    if(end<data.length)bin=data.subarray(end+8,end+8+data.readUInt32LE(end));
  }else doc=JSON.parse(data.toString('utf8'));
  if(doc.asset?.version!=='2.0'||!doc.nodes?.length)throw Error('Use a glTF 2 scene with objects.');
  const allowed=['KHR_materials_unlit','KHR_texture_transform','KHR_mesh_quantization','KHR_materials_specular','KHR_materials_ior','KHR_materials_transmission','KHR_materials_clearcoat','KHR_materials_emissive_strength','KHR_materials_sheen','KHR_materials_volume','KHR_materials_iridescence','KHR_materials_anisotropy'];
  if(doc.extensionsRequired?.some(e=>!allowed.includes(e)))throw Error('Export an uncompressed GLB with standard materials.');
  for(const [list,isImage] of [[doc.buffers||[],false],[doc.images||[],true]]){
    for(const item of list){
      if(item.uri==null){
        if(isImage&&Number.isInteger(item.bufferView)&&Object.values(images).includes(item.mimeType))continue;
        if(!isImage&&bin){item.uri='data:application/octet-stream;base64,'+bin.toString('base64');bin=null;continue;}
        throw Error('Missing glTF data.');
      }
      if(typeof item.uri!=='string')throw Error('Invalid resource name.');
      if(/^data:(image\/(png|jpeg|webp)|application\/(octet-stream|gltf-buffer));base64,[A-Za-z0-9+/=]+$/i.test(item.uri))continue;
      const relative=decodeURIComponent(item.uri);
      if(/[:\\?#\0]/.test(relative)||path.isAbsolute(relative)||relative.split('/').includes('..'))throw Error('Keep glTF resources beside the model or in subfolders.');
      const root=path.dirname(file),f=path.resolve(root,relative);
      await safe(root,f);
      if(isImage? !images[ext(f)] : ext(f)!=='.bin')throw Error('Use local PNG, JPEG, WebP and BIN resources.');
      const body=await bytes(f);
      item.uri=isImage?image(body,images[ext(f)]):'data:application/octet-stream;base64,'+body.toString('base64');
    }
  }
  return {model:doc,...(retainBinary&&kind==='.glb'?{binary:data}:{})};
}
async function bundle(file,dir,clip,pose,slots=[]){
  const m=await media(file);
  if(pose)await require('./characterService').bake(m.model,pose);
  else if(m.model&&clip!==undefined){
    const animation=m.model.animations?.[clip];
    if(clip>=0&&!animation)throw Error('Choose a motion clip available in the current model.');
    if(animation)m.model.animations=[animation];
    else delete m.model.animations;
  }
  const output=path.join(dir,randomUUID()+(m.model?'.gltf':ext(file)));
  for(const slot of slots){
    if(!m.model?.materials?.[slot])throw Error('Choose an existing glTF material index.');
    m.model.materials[slot].name='StudioSlot_'+slot+'_'+randomUUID();
  }
  if(m.model)await fs.writeJson(output,m.model);
  else await fs.writeFile(output,Buffer.from(m.url.split(',')[1],'base64'));
  return output;
}
async function validateEnvironment(file) {
  local(file);
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || !stat.size || stat.size > 128*1024*1024 || !/^\.(hdr|exr)$/i.test(ext(file))) throw Error();
    // Decode one frame with the selected codec. A signature alone accepts truncated skies.
    const ffmpeg = require('./mediaCompositionService').resolveFfmpegPath();
    await require('util').promisify(require('child_process').execFile)(ffmpeg,
      ['-nostdin','-filter_threads','1','-threads','1','-v','error','-xerror','-protocol_whitelist','file','-max_pixels','67108864',
        '-f','image2','-pattern_type','none','-c:v',ext(file).slice(1),'-i',file,'-frames:v','1','-threads','1','-f','null','-'],
      {windowsHide:true,timeout:15000,maxBuffer:65536});
  } catch {
    throw Error('Studio could not read the environment ' + path.basename(file) +
      '. Restore a valid HDR or EXR image up to 128 MB and 64 megapixels before opening this handoff.');
  }
}

async function prepare(scene,dir,render=false,settings,signal){
  if(scene.stage?.hdri){
    const src=scene.stage.hdri;
    local(src);
    const stat=await fs.stat(src);
    if(!stat.isFile()||stat.size>128*1024*1024)throw Error('Choose a local HDR or EXR file under 128 MB.');
    const dest=path.join(dir,randomUUID()+path.extname(src));
    await fs.copyFile(src,dest);
    scene.stage.hdri=dest;
  }
  const paths=new Map();
  for(const o of scene.objects.flatMap(o=>[o,...(o.finishes||[])])){
    if(['layer','asset','skeleton'].includes(o.type)&&!o.source)throw Error('Relink empty media references before rendering.');
    for(const key of ['texture','source'])if(o[key]){
      const clip=render&&key==='source'&&o.type!=='layer'?o.clip:undefined;
      const pose=clip===-1&&o.rig?{scene,o,settings,signal}:null;
      const slot=clip!==undefined?[o.surface?.slot,...(o.finishes||[]).map(v=>v.surface.slot)].filter(i=>i>=0):[];
      const ref=JSON.stringify([o[key],clip,pose?o.id:null,slot]);
      if(!paths.has(ref))paths.set(ref,await bundle(o[key],dir,clip,pose,slot));
      o[key]=paths.get(ref);
    }
  }
}
function standaloneLamp(scene,o){
  return o.lamp&&!o.parent&&!o.links?.length&&!scene.objects.some(child=>child.parent===o.id);
}
async function library(args,paths,studio,editors){
  const base=paths.librariesRoot||path.join(paths.managedRoot||paths.projectsRoot,'libraries');
  const root=path.join(base,'studio-presets');
  await safe(base,root);await fs.ensureDir(root);
  const production=async()=> (await require('./productionAssets').manage({},{production:{mode:'list'}},paths)).entries;
  if(args.action==='library'){
    const presets=[];
    for(const id of await fs.readdir(root)){
      if(!/^[a-f0-9-]{36}$/.test(id))continue;
      const file=path.join(root,id,'preset.json');
      await safe(root,file);
      const p=await fs.readJson(file).catch(()=>null);
      if(p)presets.push({id,name:p.name,kind:p.kind});
    }
    return {presets,entries:(await production()).filter(e=>images[ext(e.filePath)]||/\.gl(tf|b)$/i.test(e.filePath)),
      photos:(await editors.list()).filter(e=>e.type==='photoEditor'),videos:(await editors.list()).filter(e=>e.type==='sceneEditor')};
  }
  const scene=await studio({action:'open',projectId:args.projectId});
  if(args.revision!==scene.revision)throw Error('Reload the current scene first.');
  const obj=scene.objects.find(o=>o.id===args.objectId);
  const update=operations=>studio({projectId:scene.id,revision:scene.revision,action:'update',operations});
  const add=(type,patch)=>update([{op:'add',id:randomUUID(),type,patch}]);
  if(args.action==='photo'){
    const photo=await editors.sharedPhoto({projectId:args.entryId});
    return add('layer',{source:photo.filePath,name:photo.name.slice(0,120),position:[0,0,1]});
  }
  if(args.action==='attach'){
    const row=(await production()).find(e=>e.id===args.entryId);
    if(!row)throw Error('Choose a production asset.');
    return add(images[ext(row.filePath)]?'layer':'asset',{source:row.filePath,name:row.name.slice(0,120)});
  }
  if(args.action==='publish'){
    if(!obj?.source)throw Error('Select a model or image layer.');
    const dir=path.join(base,'production-assets',randomUUID());
    await safe(base,dir);await fs.ensureDir(dir);
    try{
      const src=await bundle(obj.source,dir),file='media'+ext(src);
      await fs.rename(src,path.join(dir,file));
      const meta=require('./productionAssets').metadata({name:obj.name,role:obj.type==='layer'?'background':'prop'});
      await fs.writeJson(path.join(dir,'asset.json'),{version:1,file,...meta});
    }catch(e){await fs.remove(dir);throw e;}
    return scene;
  }
  async function snapshot(){
    if(!obj||obj.clip!==-1)throw Error('Select a character in pose mode first.');
    const data=await require('./characterService').inspect(scene,obj.id,args.frame??0);
    const signature=JSON.stringify(data.bones.map(b=>[b.id,b.name,b.parent]));
    return {signature,pose:data.solvedPose,rig:obj.rig||{skin:data.skin,map:data.suggested}};
  }
  if(args.action==='savePreset'){
    const kind=args.kind;
    if(!['object','material','lighting','pose','action','profile'].includes(kind)||(!obj&&kind!=='lighting'))throw Error('Select a preset type and object.');
    const dir=path.join(root,randomUUID());
    await fs.mkdir(dir);
    try{
      const data={name:title(args.name),kind};
      if(kind==='profile'){
        const {signature,rig}=await snapshot();
        const {map={},limits={},appearance={},lengths={},poses=[]}=rig;
        data.signature=signature;
        data.patch={map,limits,appearance,lengths,poses,scale:obj.scale};
      }else if(kind==='action'){
        const {signature,rig}=await snapshot();
        data.signature=signature;
        data.fps=scene.fps;
        data.patch=await require('./animationAction').sample(scene,obj,rig,{name:data.name,start:args.start,end:args.end});
      }else if(kind==='pose'){
        const {signature,pose}=await snapshot();
        data.signature=signature;data.patch=pose;
      }else if(kind==='lighting'){
        data.patch={light:scene.light,background:scene.background};
        const {hdri,ambient}=scene.stage||{};
        data.environment={ambient:ambient??1,hdri:''};
        if(hdri){
          local(hdri);
          if((await fs.stat(hdri)).size>128*1024*1024)throw Error('Choose a smaller environment.');
          data.environment.hdri='sky'+ext(hdri);
          await fs.copyFile(hdri,path.join(dir,data.environment.hdri));
        }
        data.lamps=scene.objects.filter(o=>standaloneLamp(scene,o)).map(o=>{
          const {id,type,links,constraintFrames,parent,...settings}=o;
          return settings;
        });
      }
      else{
        const {id,parent,type,links,constraintFrames,aim,...patch}=obj;
        data.type=type;
        data.patch=kind==='material'?{color:obj.color,material:obj.material||{metalness:0,roughness:.65},texture:obj.texture,opacity:obj.opacity}:patch;
        // A standalone object has no other participant. Keep the sampled pose.
        if(data.patch.rig?.directions)data.patch.rig={...data.patch.rig,directions:data.patch.rig.directions.map(({sharedWith,studioInteraction,...d})=>d)};
        for(const part of [data.patch,...(data.patch.finishes||[])]){
          for(const k of ['source','texture'])if(part[k])part[k]=path.basename(await bundle(part[k],dir));
        }
      }
      await fs.writeJson(path.join(dir,'preset.json'),data);
    }catch(e){await fs.remove(dir);throw e;}
    return scene;
  }
  if(args.action==='usePreset'&&/^[a-f0-9-]{36}$/.test(args.entryId)){
    const dir=path.join(root,args.entryId),file=path.join(dir,'preset.json');
    await safe(root,file);
    const {kind,patch,type,signature,fps,environment,lamps}=await fs.readJson(file);
    if(kind==='lighting'&&environment){
      if(environment.hdri){
        environment.hdri=path.join(dir,path.basename(environment.hdri));
        await safe(dir,environment.hdri);
      }
      const ops=[{op:'scene',patch:{...patch,stage:{...scene.stage,...environment}}}];
      const previous=scene.objects.filter(o=>standaloneLamp(scene,o));
      for(const [i,settings] of lamps.entries()){
        if(previous[i])ops.push({op:'edit',id:previous[i].id,patch:settings});
        else ops.push({op:'add',id:randomUUID(),type:'group',patch:settings});
      }
      for(const o of previous.slice(lamps.length))ops.push({op:'edit',id:o.id,patch:{visible:false}});
      return update(ops);
    }
    if(kind==='action'){
      const current=await snapshot();
      if(current.signature!==signature||fps!==scene.fps)throw Error('Select a matching skeleton and frame rate for this action.');
      const start=args.frame??0,delta=start-patch.start;
      const plan={...patch,start,end:patch.end+delta,keys:patch.keys.map(k=>({...k,frame:k.frame+delta}))};
      await require('./performanceService').action({action:'direct',projectId:scene.id,revision:scene.revision,objectId:obj.id,plan});
      return studio({action:'open',projectId:scene.id});
    }
    if(kind==='profile'){
      const current=await snapshot();
      if(signature!==current.signature)throw Error('Select a matching skeleton for this character profile.');
      const {map,limits,appearance,lengths,poses,scale}=patch;
      const rig={...current.rig,map,limits,appearance,lengths,poses};
      return update([{op:'edit',id:obj.id,patch:{rig,scale,clip:-1}}]);
    }
    if(kind==='pose'){
      const current=await snapshot();
      if(signature!==current.signature)throw Error('Select a matching skeleton for this pose.');
      const rig=require('../shared/character.cjs').keyed(current.rig,{...patch,frame:args.frame??0});
      return update([{op:'edit',id:obj.id,patch:{rig,clip:-1}}]);
    }
    for(const part of [patch,...(patch.finishes||[])])for(const k of ['source','texture'])if(part[k]){
      part[k]=path.join(dir,path.basename(part[k]));await safe(dir,part[k]);
    }
    if(kind==='object')return add(type,patch);
    return update([kind==='lighting'?{op:'scene',patch}:{op:'edit',id:args.objectId,patch}]);
  }
  throw Error('Select an available library entry.');
}
async function portable(folder,args,studio){
  local(folder);
  if(args.mode==='open'){
    const file=path.join(folder,'manifest.json');
    const directory = await fs.stat(folder).catch(() => null);
    if (!directory?.isDirectory()) throw Error('Choose an existing, readable portable Studio folder.');
    await safe(folder,file);
    const manifest = await fs.stat(file).catch(() => null);
    if (!manifest?.isFile()) throw Error('Choose the handoff folder containing manifest.json.');
    if (manifest.size > 32000000) throw Error('Choose a smaller scene manifest.');
    let data;
    try { data = await fs.readJson(file); }
    catch { throw Error('Studio could not read manifest.json. Restore the original file or export the handoff again.'); }
    const {format,name,objects,camera,light,background,fps}=data ?? {};
    if(format!=='studio-1'||!Array.isArray(objects)||objects.length>1000)throw Error('Choose a portable Studio scene.');
    if (objects.some(o => !o || typeof o !== 'object' || Array.isArray(o)))
      throw Error('The scene contains an invalid object. Export the handoff again.');
    for(const item of objects)if(item.finishes!=null&&(!Array.isArray(item.finishes)||item.finishes.some(v=>!v||typeof v!=='object')))throw Error('Invalid portable surfaces.');
    for(const o of objects.flatMap(o=>[o,...(o.finishes||[])]))for(const key of ['source','texture'])if(o[key]){
      if(!/^[0-9a-f-]{36}\.(gltf|png|jpg|jpeg|webp)$/i.test(o[key]))throw Error('Invalid portable file reference.');
      o[key]=path.join(folder,o[key]);await safe(folder,o[key]);
      try { await media(o[key]); }
      catch (error) {
        if (['ENOENT','ENOTDIR'].includes(error.code))
          throw Error('A portable scene asset is missing. Restore ' + path.basename(o[key]) + ' and its resources from the handoff.');
        if (error.code || error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError)
          throw Error('Studio could not read ' + path.basename(o[key]) + '. Check access or restore the original asset.');
        throw error;
      }
    }
    const stage=data.stage;
    if(stage?.hdri){
      if(!/^[0-9a-f-]{36}[.](hdr|exr)$/i.test(stage.hdri))throw Error('Invalid environment file.');
      stage.hdri=path.join(folder,stage.hdri);await safe(folder,stage.hdri);
      await validateEnvironment(stage.hdri);
    }
    const scene=require('../shared/studio.cjs').validate({name,objects,camera,light,background,fps,stage});
    // Create only after validating all references and transforms.
    return studio({action:'create',name:scene.name,portableScene:scene});
  }
  const scene=await studio({action:'open',projectId:args.projectId});
  if(scene.revision!==args.revision)throw Error('Reload the scene before collecting.');
  const target=path.join(folder,'Studio-'+randomUUID());
  await fs.mkdir(target);
  try{
    await prepare(scene,target);
    const {name,objects,camera,light,background,fps}=scene;
    for(const o of objects.flatMap(o=>[o,...(o.finishes||[])]))for(const k of ['texture','source'])if(o[k])o[k]=path.basename(o[k]);
    if(scene.stage?.hdri)scene.stage.hdri=path.basename(scene.stage.hdri);
    await fs.writeJson(path.join(target,'manifest.json'),{format:'studio-1',stage:scene.stage,name,objects,camera,light,background,fps});
    return {folderPath:target};
  }catch(e){await fs.remove(target);throw e;}
}
module.exports={media,prepare,library,portable};

require('./storageOperations').protect(module.exports, ['portable']);
