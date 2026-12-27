// Only the native folder picker can authorize executable roots. Scene and
// pipeline documents never supply executable paths.
const path=require('path'),fs=require('fs-extra');
const {check}=require('../shared/performance.cjs');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const {computeFileSha256}=require('./downloadIntegrityService');
const layouts={
 colmap:['colmap.exe'],
 openmvs:['InterfaceCOLMAP.exe','DensifyPointCloud.exe','ReconstructMesh.exe','TextureMesh.exe'],
 depth:['Scripts/python.exe','model/depth_anything_v2/dpt.py','model/depth_anything_v2_vits.pth']
};
const depthHash='715fade13be8f229f8a70cc02066f656f2423a59effd0579197bbf57860e1378';
async function record(id){
 check(Object.hasOwn(layouts,id),'Choose a supported Studio integration.');
 const root=require('./configService').getAppPaths().runtimesRoot;
 const file=path.join(root,'studio-'+id+'-link.json');
 await safe(root,file);
 return file;
}
async function verify(id,folder){
 check(typeof folder==='string'&&path.isAbsolute(folder)&&!/^[/\\]{2}/.test(folder),'Select an installed local folder.');
 const files=layouts[id].map(name=>path.join(folder,name));
 for(const file of files){
  await safe(folder,file);
  check((await fs.stat(file).catch(()=>null))?.isFile(),'Select a folder containing '+layouts[id].join(', ')+'.');
 }
 if(id==='depth')check(await computeFileSha256(files[2])===depthHash,'Use the original Depth Anything V2 Small checkpoint.');
 return files;
}
async function link(id,folder){
 const file=await record(id);
 if(folder===null){await fs.remove(file);return {linked:false};}
 await verify(id,folder);
 await fs.outputJson(file,{folder});
 return {linked:true};
}
async function resolve(id){
 const file=await record(id);
 const entry=await fs.readJson(file).catch(()=>null);
 check(entry,'Link the '+id+' folder in Studio first.');
 return verify(id,entry.folder);
}
async function status(){
 const result={};
 for(const id of Object.keys(layouts))result[id]=await resolve(id).then(()=>true,()=>false);
 return result;
}
module.exports={resolve,status,link,layouts};
