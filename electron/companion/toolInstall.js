// Closed list of portable editors with checksum and independent runtime checks.
const catalog=[
  {id:'godot',scope:'toolInstall',name:'Godot 4 stable (MIT)',bytes:768*1024**2,ram:4096},
  {id:'blender',scope:'blenderInstall',name:'Blender 5.2 LTS (GPL)',bytes:4*1024**3,ram:8192}
];
function managedTools({hardware,paths,installer,godot,blender,disk,platform=process.platform,arch=process.arch}){
  async function check(id){
    const {name,bytes,ram}=catalog.find(t=>t.id===id);
    if(await (id==='godot'?godot:blender).discover(paths()))return {reason:'Already installed. Manage '+name+' in Library on the PC.'};
    const h=await hardware();
    if(platform!=='win32'||arch!=='x64'||!(h.systemRamMb>=ram)||!h.gpuModel)
      return {reason:'Check Windows x64, graphics support and at least '+ram/1024+' GB of RAM on the PC.'};
    const root=await installer.resolvePreferredInstallRoot();
    if(!godot.local(root))return {reason:'Choose a local installation drive on the PC.'};
    const space=await disk(root,bytes);
    if(space.blocked||!(space.availableBytes>=bytes))return {reason:'Check the installation drive and free at least '+bytes/1024**2+' MB on the PC.'};
    return {root,bytes,free:space.availableBytes,low:!!space.requiresConfirmation};
  }
  async function install(root,id,progress){
    if(id==='blender'){
      const app=await installer.installBlender(root,progress,true);
      const saved=await blender.discover(paths());
      if(!saved||saved.exe!==app.exe)throw Error();
      const result=await blender.check(saved);
      if(!/^5\.2\.\d+$/.test(result.version))throw Error();
      return result.version;
    }
    if(id!=='godot')throw Error();
    const app=await installer.installGodot(root,progress,false,true);
    const saved=await godot.discover(paths());
    if(!saved||saved.missing||saved.exe!==app.exe||saved.version!==app.version||!/^4\.\d+(\.\d+)?$/.test(app.version))throw Error();
    const result=await godot.check(saved);
    if(!result.ready||result.version!==app.version)throw Error();
    return app.version;
  }
  async function list(scopes){
    return Promise.all(catalog.map(async t=>{
      const app=await (t.id==='godot'?godot:blender).discover(paths());
      return {id:t.id,name:t.name,eligible:!app&&scopes.includes(t.scope),
        status:app?(app.missing?'Relink in desktop Library':'Installed'):scopes.includes(t.scope)?'Not installed':'Not installed. Enable installation in desktop Settings.'};
    }));
  }
  return {check,install,list};
}
module.exports={managedTools,catalog};
