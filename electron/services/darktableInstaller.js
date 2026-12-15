const fs=require('fs-extra');
const path=require('path');
const {computeFileSha256}=require('./downloadIntegrityService');
const {assertNoReparsePointTraversal,resolveManagedToolPaths}=require('./pathSafetyService');
const {runCommand}=require('./commandService');
const camera=require('./cameraPhoto');

// Update the asset and its upstream release checksum together.
const url='https://github.com/darktable-org/darktable/releases/download/release-5.6.2/darktable-5.6.2-win64.exe';
const sha256='7f7a1eabcd0a1b548dcfacac842c8203fc85a4175697fb09f90bb891c8931edd';
let installing=false;
async function install({paths,root,download,logger,progress,run=runCommand,digest=computeFileSha256}){
  if(installing)throw Error('A darktable installation is already running.');
  installing=true;
  let temp;
  const report=(percent,message)=>progress({toolId:'darktable',stage:'installing',percent,message});
  try{
    if(!/^[a-z]:[\\/]/i.test(root)||/[{}]/.test(root))throw Error('Choose a local Windows drive for darktable.');
    const {appDir}=resolveManagedToolPaths('darktable','.venv',{managedRoot:root});
    const staging=path.join(root,'downloads','darktable');
    for(const dir of [appDir,staging])await assertNoReparsePointTraversal(root,dir,'Choose a normal folder without links for darktable.');
    const existing=await camera.discover(paths,null,{reconnect:true});
    if(existing)return existing;
    if(await camera.binaries(appDir))return camera.discover(paths,appDir);
    await fs.ensureDir(staging);
    const space=await fs.promises.statfs(staging);
    if(space.bavail*space.bsize<1024**3)throw Error('Free at least 1 GB on the chosen drive before installing darktable.');
    temp=await fs.mkdtemp(path.join(staging,'setup-'));
    const exe=path.join(temp,path.basename(url));
    try{await download(url,exe,progress,logger,'darktable');}
    catch{throw Error('Could not download darktable from GitHub. Check your connection and available disk space, then retry.');}
    report(52,'Checking the official darktable checksum.');
    if(await digest(exe)!==sha256)throw Error('The darktable download failed its checksum check. It was not run. Try installing again.');
    report(65,'Installing darktable for your Windows account.');
    await fs.ensureDir(path.dirname(appDir));
    await assertNoReparsePointTraversal(root,appDir,'Choose a normal installation folder without links.');
    await run(exe,['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-','/CURRENTUSER','/DIR='+appDir],
      {cwd:temp,timeoutMs:900000,timeoutMessage:'darktable setup timed out. Check the installation folder before retrying.',
       errorMessage:'darktable setup could not finish. Close darktable and choose a writable Store folder.'});
    report(95,'Checking the desktop app and RAW developer.');
    if(!await camera.binaries(appDir))throw Error('Could not find darktable and darktable-cli in '+appDir+'. If Windows installed them elsewhere, choose Link existing install.');
    const result=await camera.discover(paths,appDir);
    await logger.info('Installed darktable and connected the photo editor.',{appDir});
    report(100,'darktable is ready in Camera & print.');
    return result;
  }finally{
    if(temp)await fs.remove(temp).catch(()=>{});
    installing=false;
  }
}
module.exports={install};
