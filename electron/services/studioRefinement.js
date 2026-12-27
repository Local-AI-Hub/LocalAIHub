// Static asset artifacts live beside the corresponding Outputs entry. Never
// follow a saved absolute path when reopening a record from disk.
const fs=require('fs-extra'),path=require('path');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const {computeFileSha256:hash}=require('./downloadIntegrityService');
const {media}=require('./studioMedia');
const {check}=require('../shared/performance.cjs');
const valid=id=>typeof id==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const folder=(root,id)=>path.join(root,'pipeline-runs','studio-'+id,'outputs');
async function verifyTexture(file){
  const {model}=await media(file);
  const primitives=model.meshes.flatMap(m=>m.primitives);
  const bytes=Buffer.from(model.buffers[0].uri.split(',')[1],'base64');
  function atlas(image){
    const view=model.bufferViews?.[image?.bufferView];
    if(!view||view.buffer!==0||image.mimeType!=='image/png')return false;
    const start=view.byteOffset??0;
    return view.byteLength>=24&&start+view.byteLength<=bytes.length&&bytes.readUInt32BE(start)===0x89504e47&&
      bytes.readUInt32BE(start+16)===1024&&bytes.readUInt32BE(start+20)===1024;
  }
  function validUV(p){
    const uv=model.accessors[p.attributes.TEXCOORD_0],view=model.bufferViews[uv?.bufferView];
    if(!view||view.buffer!==0||uv.componentType!==5126||uv.type!=='VEC2'||uv.count!==model.accessors[p.attributes.POSITION].count)return false;
    const start=(view.byteOffset??0)+(uv.byteOffset??0),stride=view.byteStride??8;
    if(!uv.count||start+(uv.count-1)*stride+8>bytes.length)return false;
    for(let i=0;i<uv.count;i++){
      const x=bytes.readFloatLE(start+i*stride),y=bytes.readFloatLE(start+i*stride+4);
      if(!(x>=-.0001&&x<=1.0001&&y>=-.0001&&y<=1.0001))return false;
    }
    return true;
  }
  check(primitives.length>0&&primitives.every(p=>{
    const base=model.materials?.[p.material]?.pbrMetallicRoughness;
    const texture=base?.baseColorTexture;
    const image=model.images?.[model.textures?.[texture?.index]?.source];
    return validUV(p)&&p.attributes.COLOR_0==null&&
      (texture?.texCoord??0)===0&&atlas(image)&&
      (!base.baseColorFactor||base.baseColorFactor.every(n=>n===1));
  }),'The exported texture binding could not be verified.');
}
function warnings(info){
  const list=[];
  if(info.nonManifold)list.push(info.nonManifold+' non-manifold edges in the input. Check openings and split seams.');
  if(info.components>1)list.push(info.components+' separate mesh components. Check before keeping only the largest.');
  if(info.degenerate)list.push('Some input faces have nearly zero area.');
  if(info.invalidUV||info.collapsedUV)list.push('Some texture coordinates are invalid or collapsed.');
  if(info.outsideUV)list.push('UV coordinates extend outside the first tile. Check texture wrapping.');
  return list;
}
async function publish({job,dir,source,destination,settings,inputs,started}){
  const raw=path.join(destination,'Raw-'+job.id.slice(0,8)+path.extname(source));
  await fs.copyFile(source,raw,fs.constants.COPYFILE_EXCL);
  job.rawPath=raw;
  if(job.bake?.status==='baked'){
    job.texturedPath=path.join(destination,'Textured-'+job.id.slice(0,8)+'.glb');
    await fs.rename(path.join(dir,'textured.glb'),job.texturedPath);
  }
  if(job.stages){
    for(const [key,name] of Object.entries(files)){
      const local=path.join(dir,name);
      if(!await fs.pathExists(local))continue;
      job[key]=path.join(destination,name);
      await fs.rename(local,job[key]);
    }
  }
  const artifacts={};
  for(const key of ['rawPath','texturedPath','filePath','cutoutPath',...Object.keys(files)]){
    const file=job[key];
    if(file)artifacts[key]={name:path.basename(file),bytes:(await fs.stat(file)).size,sha256:await hash(file)};
  }
  job.recordPath=path.join(destination,'refinement.json');
  job.refinement={version:1,created:started,inputs,settings,artifacts};
  const data={...job,status:'completed',message:'Saved to Outputs',elapsedSeconds:(Date.now()-started)/1000};
  await fs.writeJson(job.recordPath+'.partial',data,{spaces:2});
  await fs.rename(job.recordPath+'.partial',job.recordPath);
}
async function read(root,id,summary=false){
  if(!valid(id))return;
  const base=folder(root,id),file=path.join(base,'refinement.json');
  await safe(root,file);
  if(!await fs.pathExists(file))return;
  check((await fs.stat(file)).size<1024*1024,'The refinement record is too large.');
  const x=await fs.readJson(file);
  check(x.id===id&&x.refinement?.version===1&&['generate','cleanup','turntable'].includes(x.action),'Invalid refinement record.');
  if(summary)return {id,created:x.refinement.created,name:path.basename(x.refinement.inputs[0].path),baked:x.bake?.status==='baked'};
  const out={id,status:'completed',action:x.action,message:'Reopened saved result',recordPath:file};
  for(const key of ['mesh','inspection','benchmark','bake','warnings','preparation','refinement','elapsedSeconds','stages'])out[key]=x[key];
  for(const key of ['filePath','rawPath','cutoutPath','texturedPath',...Object.keys(files)]){
    const item=x.refinement.artifacts[key];
    if(!item)continue;
    check(Object.hasOwn(files,key)?item.name===files[key]:/^(Prop|Raw|Textured|Subject)-[a-f0-9]{8}\.(glb|gltf|png)$/.test(item.name),'Invalid refinement artifact.');
    const asset=path.join(base,item.name);
    await safe(root,asset);
    if(await fs.pathExists(asset)&&(await fs.stat(asset)).size===item.bytes&&await hash(asset)===item.sha256)out[key]=asset;
    else out.warnings=[...(out.warnings||[]),item.name+' is missing or has changed.'];
  }
  return out;
}
async function list(root,offset=0){
  const runs=path.join(root,'pipeline-runs');
  await safe(root,runs);
  if(!await fs.pathExists(runs))return [];
  const ids=(await fs.readdir(runs)).filter(n=>n.startsWith('studio-')&&valid(n.slice(7)));
  const rows=[];
  for(let i=0;i<ids.length;i+=8){
    const page=await Promise.all(ids.slice(i,i+8).map(n=>read(root,n.slice(7),true).catch(()=>null)));
    rows.push(...page.filter(Boolean));
  }
  return rows.sort((a,b)=>b.created-a.created).slice(offset,offset+25);
}
module.exports={verifyTexture,warnings,publish,read,list};

const files={highPath:'High.glb',geometryPath:'Geometry.glb',photoPath:'Photo.glb',detailPath:'Detail.glb',quadPath:'Quad.obj',
  transferColorPath:'TransferColor.png',transferNormalPath:'TransferNormal.png',baseColorPath:'BaseColor.png',
  roughnessPath:'Roughness.png',metallicPath:'Metallic.png',normalPath:'Normal.png',aoPath:'AO.png',ormPath:'ORM.png'};
async function refine({args,o,job,dir,signal,inputs,config,output,blender,worker,helper,python,segment}){
  job.stages=[];
  let source=path.join(dir,files.highPath);
  await fs.copyFile(output,source);
  const settings={target:o.target,transfer:o.transfer,quads:o.quads,preset:o.preset,delight:o.delight};
  async function stage(stage,photos){
    signal.throwIfAborted();
    const start=Date.now(),dest=path.join(dir,stage+'.glb');
    job.message={Geometry:'Fitting calibrated silhouettes',Photo:'Projecting masked source views',Detail:'Protecting features and reducing the mesh',PBR:'Estimating material maps'}[stage];
    await fs.writeJson(config,{...settings,frameSpan:o.frameSpan,stage,source,output:dest,segment,photos});
    const stats=stage==='Detail'?await blender():
      await worker(python,['-I',helper('studio_surface.py'),config],signal);
    signal.throwIfAborted();
    const {model}=await media(dest);
    const primitives=model.meshes.flatMap(m=>m.primitives);
    if(stage==='PBR'){
      const material=model.materials[primitives[0].material];
      check(material.normalTexture&&material.occlusionTexture&&material.occlusionTexture.index===material.pbrMetallicRoughness.metallicRoughnessTexture?.index,'Material map verification failed.');
    }
    if(stage==='Detail'&&o.transfer){
      await verifyTexture(dest);
      check(model.materials[primitives[0].material]?.normalTexture,'The exported tangent normal is missing.');
    }
    const triangles=primitives.reduce((sum,p)=>sum+model.accessors[p.indices??p.attributes.POSITION].count/3,0);
    job.stages.push({stage,...stats,triangles,seconds:(Date.now()-start)/1000,bytes:(await fs.stat(dest)).size});
    job.warnings.push(...stats.warnings);
    source=dest;
  }
  if(o.project||o.views.length){
    const photos=[],seen=new Set();
    const views=o.views.length?o.views:[{filePath:args.filePath,yaw:0,...pickMask(args.reconstruction)}];
    for(const v of views){
      signal.throwIfAborted();
      const {url}=await media(v.filePath);
      check(url,'Choose local photos for projection.');
      const file=path.join(dir,'camera'+photos.length+path.extname(v.filePath));
      await fs.writeFile(file,Buffer.from(url.split(',')[1],'base64'));
      const sha256=await hash(file);
      if(!o.views.length)check(sha256===inputs[0].sha256,'The source photo changed during generation. Retry with the original.');
      check(!seen.has(sha256),'Use different photos for different camera views.');
      seen.add(sha256);
      if(!inputs.some(i=>i.sha256===sha256))inputs.push({path:v.filePath,sha256});
      photos.push({file,sha256,yaw:v.yaw,pitch:v.pitch??0,dx:v.dx??0,dy:v.dy??0,zoom:v.zoom??1,
        single:v.single===true,isolation:v.isolation??'auto',threshold:v.threshold??(v.isolation==='subject'?.5:.18)});
    }
    if(o.geometry){
      await stage('Geometry',photos);
      settings.calibration=job.stages.at(-1).calibration;
    }
    if(!o.geometry||o.project&&settings.calibration)await stage('Photo',photos);
    else if(o.project)job.warnings.push('Skipped color projection because the shared camera frame was unavailable.');
  }
  if(o.target||o.quads||o.transfer)await stage('Detail');
  if(o.preset!=='none')await stage('PBR');
  await fs.copyFile(source,output);
}
function pickMask(r){
  return {isolation:r?.isolation,threshold:r?.threshold,single:r?.single};
}
module.exports.refine=refine;
