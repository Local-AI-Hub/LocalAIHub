const fs=require('fs-extra'),path=require('path'),crypto=require('crypto');
const {runCommand}=require('./commandService');
const {assertNoReparsePointTraversal,resolveManagedToolPaths}=require('./pathSafetyService');
const config=p=>path.join(p.configRoot,'godot.json');
const local=p=>typeof p==='string'&&/^[a-z]:[\\/]/i.test(p)&&!p.slice(2).includes(':');
const versionPattern=/^(4\.\d+(?:\.\d+)?)\.stable\.official\.[a-f0-9]+$/i;
const filename=/^godot(?!.*(?:mono|console))[\w.-]*\.exe$/i;
const fail='Choose a trusted folder with one standard official Godot 4 stable Windows editor.';
async function inspect(bin){
 if(!local(bin))throw Error(fail);
 const names=(await fs.readdir(bin)).filter(n=>filename.test(n));
 if(names.length!==1)throw Error(fail);
 const exe=path.join(bin,names[0]);
 await assertNoReparsePointTraversal(path.parse(bin).root,exe);
 const app={bin,exe};
 return {...app,version:await version(app)};
}
async function version(app,signal){
 if(!app||app.missing)throw Error('Install Godot or relink the editor folder in Library.');
 await assertNoReparsePointTraversal(path.parse(app.bin).root,app.exe);
 const opts={cwd:app.bin,timeoutMs:15000,outputTailLimit:32768,signal,errorMessage:fail};
 const value=(await runCommand(app.exe,['--headless','--version'],opts)).stdout.trim().match(versionPattern);
 if(!value)throw Error(fail);
 return value[1];
}
async function check(app,signal){
 const v=await version(app,signal);
 const {stdout}=await runCommand(app.exe,['--headless','--help'],{cwd:app.bin,signal,timeoutMs:15000,outputTailLimit:65536,errorMessage:fail});
 if(!stdout.includes('--import')||!stdout.includes('--export-release'))throw Error(fail);
 const templates=await templateDir(app,v);
 const windowsRelease=await fs.pathExists(path.join(templates,'windows_release_x86_64.exe'));
 return {ready:true,status:'ready',version:v,windowsRelease,message:'Godot '+v+' supports import and export. Windows x64 release template '+(windowsRelease?'found.':'missing. Install matching templates in Godot to export.')};
}
async function templateDir(app,v){
 const portable=await fs.pathExists(path.join(app.bin,'_sc_'))||await fs.pathExists(path.join(app.bin,'._sc_'));
 return path.join(portable?path.join(app.bin,'editor_data'):path.join(process.env.APPDATA,'Godot'),'export_templates',v+'.stable');
}
async function discover(paths){
 const app=await fs.readJson(config(paths)).catch(()=>null);
 if(!app||!local(app.bin)||!filename.test(app.name||'')||path.basename(app.name)!==app.name)return null;
 const exe=path.join(app.bin,app.name);
 return {bin:app.bin,exe,version:app.version,missing:!await fs.pathExists(exe)};
}
async function save(paths,app){
 await fs.outputJson(config(paths),{name:path.basename(app.exe),bin:app.bin,version:app.version});
 return app;
}
async function link(paths,bin){
 const app=await inspect(bin);
 await check(app);
 return save(paths,app);
}
const disconnect=paths=>fs.remove(config(paths));
async function launch(app,start=require('child_process').spawn){
 await version(app);
 await new Promise((resolve,reject)=>{
  const child=start(app.exe,['--project-manager'],{cwd:app.bin,detached:true,stdio:'ignore'});
  child.once('spawn',()=>{child.unref();resolve();});
  child.once('error',()=>reject(Error('Could not start the Godot project manager.')));
 });
}
let installing=false;
async function install({paths,root,download,progress=()=>{},logger,update,freshOnly}){
 if(installing)throw Error('Godot setup is already running.');
 installing=true;
 let tmp;
 try{
  if(freshOnly&&await fs.pathExists(config(paths)))throw Error('Manage the existing Godot entry on the PC.');
  if(!local(root))throw Error('Choose a local drive for Godot.');
  const {appDir}=resolveManagedToolPaths('godot','.venv',{managedRoot:root});
  await assertNoReparsePointTraversal(root,appDir);
  await fs.ensureDir(appDir);
  const space=await fs.promises.statfs(appDir);
  if(space.bavail*space.bsize<768*1024**2)throw Error('Free at least 768 MB for Godot setup.');
  tmp=await fs.mkdtemp(path.join(appDir,'setup-'));
  const get=async(url,name,cb=()=>{})=>{
   const dest=path.join(tmp,name);
   await download(url,dest,cb,logger,'godot');
   return dest;
  };
  const meta=await fs.readJson(await get('https://api.github.com/repos/godotengine/godot-builds/releases/latest','release.json'));
  const v=/^(4\.\d+(?:\.\d+)?)-stable$/.exec(meta.tag_name)?.[1];
  if(!v||meta.prerelease||meta.draft)throw Error('No supported stable Godot 4 release was found. Link a local editor instead.');
  const old=await discover(paths);
  if(update&&old&&!old.missing&&(await version(old)).localeCompare(v,'en',{numeric:true})>=0)return old;
  const base='https://github.com/godotengine/godot-builds/releases/download/'+v+'-stable/';
  const exe='Godot_v'+v+'-stable_win64.exe',zip=exe+'.zip';
  const sums=await fs.readFile(await get(base+'SHA512-SUMS.txt','checks.txt'),'utf8');
  const hash=sums.split(/\r?\n/).map(s=>s.trim().match(/^([a-f0-9]{128})\s+\*?(\S+)$/i)).find(m=>m?.[2]===zip)?.[1];
  if(!hash)throw Error('The official Godot Windows checksum is missing.');
  const archive=await get(base+zip,zip,progress);
  progress({stage:'installing',toolId:'godot',percent:75,message:'Checking the Godot download.'});
  const digest=crypto.createHash('sha512');
  for await(const chunk of fs.createReadStream(archive))digest.update(chunk);
  if(digest.digest('hex')!==hash.toLowerCase())throw Error('Godot failed its SHA-512 checksum check. Retry installation.');
  const target=path.join(tmp,'editor');
  await require('extract-zip')(archive,{dir:target,onEntry(entry){
   const mode=(entry.externalFileAttributes>>>16)&0xf000;
   if(![exe,exe.replace('.exe','_console.exe')].includes(entry.fileName)||mode&&mode!==0x8000||entry.uncompressedSize>512*1024**2)
    throw Error('Unexpected file in the Godot archive.');
  }});
  const app=await inspect(target);
  if(app.version!==v)throw Error('The Godot editor version did not match the release.');
  await check(app);
  const bin=path.join(appDir,v+'-'+crypto.randomUUID().slice(0,8));
  await assertNoReparsePointTraversal(root,bin);
  await fs.rename(target,bin);
  if(freshOnly&&await fs.pathExists(config(paths)))throw Error('Godot was linked during installation. Check Library.');
  return save(paths,{bin,exe:path.join(bin,exe),version:v});
 }finally{
  if(tmp)await fs.remove(tmp).catch(()=>{});
  installing=false;
 }
}
module.exports={templateDir,local,discover,link,disconnect,check,launch,install};
