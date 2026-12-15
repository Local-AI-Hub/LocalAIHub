const fs=require('fs-extra');
const path=require('path');
const {spawn}=require('child_process');
const {computeFileSha256}=require('./downloadIntegrityService');
const {assertNoReparsePointTraversal,resolveManagedToolPaths}=require('./pathSafetyService');

// https://www.audacityteam.org/download/windows/ - x86_64 portable archive
const url='https://github.com/audacity/audacity/releases/download/Audacity-4.0.2/audacity-win-4.0.2-x86_64.7z';
const sha256='6f375602254672b4f0db959e8b1e6fd46a97462aeab85b7ff21e1e9d9a54c5b3';
const config=p=>path.join(p.configRoot,'audio-audacity.json');
const missing='Install Audacity in Store or link the folder containing Audacity.exe.';
async function find(dir){
  if(!dir||!(/^[a-z]:[\\/]/i.test(dir))||dir.slice(2).includes(':'))return null;
  for(const bin of [dir,path.join(dir,'bin')]){
    const exe=path.join(bin,'Audacity.exe');
    if((await fs.stat(exe).catch(()=>null))?.isFile())return {bin,exe};
  }
  return null;
}
async function discover(paths,selected,reconnect=false){
  const saved=await fs.readJson(config(paths)).catch(()=>null);
  if(!selected&&saved?.disconnected&&!reconnect)return null;
  const dirs=selected?[selected]:[saved?.bin,paths.toolsRoot&&path.join(paths.toolsRoot,'audacity','app'),
    process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs','Audacity'),
    ...[process.env.ProgramW6432,process.env.ProgramFiles].filter(Boolean).map(d=>path.join(d,'Audacity'))];
  for(const dir of dirs){
    const result=await find(dir);
    if(result){
      if(selected||reconnect)await fs.outputJson(config(paths),{bin:result.bin});
      return result;
    }
  }
  if(selected)throw Error(missing);
  return null;
}
async function disconnect(paths){
  const item=await discover(paths);
  await fs.outputJson(config(paths),{bin:item?.bin,disconnected:true});
}
async function launch(paths,wav,start=spawn){
  const app=await discover(paths);
  if(!app)throw Error(missing);
  await new Promise((resolve,reject)=>{
    const child=start(app.exe,wav?[wav]:[],{cwd:app.bin,detached:true,stdio:'ignore'});
    child.once('spawn',()=>{child.unref();resolve();});
    child.once('error',()=>reject(Error('Could not launch Audacity. Check the linked installation.')));
  });
}
let busy=false;
async function install({paths,root,download,extract,logger,progress,digest=computeFileSha256}){
  if(busy)throw Error('Audacity is already being installed.');
  busy=true;
  let tmp;
  try{
    const existing=await discover(paths,null,true);
    if(existing)return existing;
    const {appDir}=resolveManagedToolPaths('audacity','.venv',{managedRoot:root});
    const staging=path.join(root,'downloads','audacity');
    for(const dir of [appDir,staging])await assertNoReparsePointTraversal(root,dir);
    if(await find(appDir))return discover(paths,appDir);
    if(await fs.pathExists(appDir)&&(await fs.readdir(appDir)).length)throw Error('Choose an empty Audacity install location or link an existing installation.');
    await fs.ensureDir(staging);
    const space=await fs.promises.statfs(staging);
    if(space.bavail*space.bsize<1024**3)throw Error('Free at least 1 GB on the selected drive for Audacity.');
    tmp=await fs.mkdtemp(path.join(staging,'setup-'));
    const archive=path.join(tmp,path.basename(url)),target=path.join(tmp,'app');
    await download(url,archive,progress,logger,'audacity');
    progress({toolId:'audacity',stage:'installing',percent:70,message:'Verifying the Audacity archive.'});
    if(await digest(archive)!==sha256)throw Error('Audacity failed the download checksum check. Retry the installation.');
    await extract(archive,target,logger);
    if(!await find(target))throw Error('Audacity.exe is missing from the extracted archive.');
    await fs.ensureDir(path.dirname(appDir));
    await assertNoReparsePointTraversal(root,appDir);
    if(await fs.pathExists(appDir))await fs.rmdir(appDir);
    await fs.rename(target,appDir);
    const app=await discover(paths,appDir);
    progress({toolId:'audacity',stage:'installing',percent:100,message:'Audacity is ready in Library.'});
    return app;
  }finally{
    if(tmp)await fs.remove(tmp).catch(()=>{});
    busy=false;
  }
}
module.exports={discover,disconnect,launch,install,missing};
