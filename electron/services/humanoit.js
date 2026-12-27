const fs=require('fs-extra'),path=require('path'),{spawn}=require('child_process');
const {randomUUID}=require('crypto');
const {assertNoReparsePointTraversal,resolveManagedToolPaths}=require('./pathSafetyService');
const url='https://codeload.github.com/azakhary/humanoit/zip/36021fae83065b0112b2a4b4ccc165bb79826857';
const hash='62bb8387c2531367b04876cc9fdeec2d4e31fa43f35b3ae78865c7225f4fa8f3';
const address='http://127.0.0.1:5848/editor';
const config=()=>path.join(require('./configService').getAppPaths().configRoot,'humanoit.json');
let editor,setup,busy=false;
function node(){
  const exe=(process.env.PATH||'').split(path.delimiter).filter(path.isAbsolute)
    .map(dir=>path.join(dir,'node.exe')).find(p=>fs.existsSync(p));
  if(!exe)throw Error('Install Node.js 22.18 or newer with npm and restart Local AI Hub.');
  return exe;
}
async function status(){
  const {bin}=await fs.readJson(config()).catch(()=>({}));
  if(!bin)return {};
  const configured=await fs.pathExists(path.join(bin,'.env.local'));
  return {bin,configured,running:!!editor};
}
async function link(bin){
  const pkg=await fs.readJson(path.join(bin,'package.json')).catch(()=>null);
  if(pkg?.name!=='humanoit-editor'||pkg.version!=='1.3.0'||
    !['scripts/start-editor.mjs','scripts/local-setup.mjs','node_modules/esbuild/package.json','node_modules/three/package.json']
     .every(f=>fs.existsSync(path.join(bin,f))))throw Error('Choose a trusted Humanoit 1.3.0 checkout with dependencies installed.');
  node();
  await fs.outputJson(config(),{bin});
  return status();
}
function run(bin,args,env,input,signal,timeout=180000){
  return new Promise((resolve,reject)=>{
    const child=spawn(node(),args,{cwd:bin,windowsHide:true,env:{...process.env,...env},signal,timeout});
    let stdout='';
    child.stdout.on('data',b=>{stdout=(stdout+b).slice(-2048);});
    child.stderr.resume();
    child.stdin.on('error',()=>{}).end(input);
    const fail=()=>reject(Error(input?'Humanoit could not load or export the character. Verify Node, dependencies and official asset setup in Library.':'Humanoit dependencies failed. Check npm and the network.'));
    child.once('error',fail);
    child.once('close',code=>code===0?resolve(stdout.trim()):fail());
  });
}
async function install({root,download,extract,logger,progress}){
  if((await status()).bin)throw Error('Humanoit is already linked.');
  const {appDir}=resolveManagedToolPaths('humanoit','.venv',{managedRoot:root});
  const staging=path.join(path.dirname(appDir),randomUUID());
  await assertNoReparsePointTraversal(root,appDir,'Use a local installation folder without links.');
  if(await fs.pathExists(appDir))throw Error('Humanoit already exists here. Use Link existing install.');
  const npm=path.join(path.dirname(node()),'node_modules/npm/bin/npm-cli.js');
  if(!fs.existsSync(npm))throw Error('Install Node.js with npm first.');
  await fs.ensureDir(staging);
  try{
    const archive=path.join(staging,'source.zip'),src=path.join(staging,'source');
    await download(url,archive,progress,logger,'humanoit');
    if((await require('./downloadIntegrityService').computeFileSha256(archive)).toLowerCase()!==hash)
      throw Error('The Humanoit source checksum changed. Installation stopped.');
    await extract(archive,src,logger);
    progress?.({toolId:'humanoit',stage:'installing',percent:80,message:'Installing pinned Humanoit dependencies.'});
    await run(src,[npm,'ci','--ignore-scripts','--no-audit','--no-fund'],{},undefined,undefined,600000);
    await fs.move(src,appDir);
    return await link(appDir);
  }finally{await fs.remove(staging);}
}
async function worker(bin,filePath='',c={},signal){
  const helper=name=>fs.readFileSync(path.join(__dirname,'../helpers',name+'.mjs'),'utf8');
  const out=await run(bin,['--input-type=module','-'],{HUB_SOURCE:helper('humanoit'),HUB_OUTPUT:filePath,
    HUMANOIT_PREVIEW_HOME:undefined,HUB_FIT:JSON.stringify(c)},helper('humanoit-worker'),signal);
  if(filePath)return JSON.parse(out.split('\n').pop());
}
function stop(){
  if(editor){editor.kill();editor=null;}
}
async function launch(bin){
  if(editor)return;
  await worker(bin);
  // Keep Vite's peak memory separate from loading character data. The
  // publisher's preview server verifies the private data on every launch.
  const vite=path.join(bin,'node_modules/vite/bin/vite.js');
  for(const dir of ['output','output/web'])await assertNoReparsePointTraversal(bin,path.join(bin,dir),'Use an editor folder without output links.');
  const web=path.join(bin,'output/web');
  if(!['editor.html','pack-worker.js'].every(f=>fs.existsSync(path.join(web,f)))){
    if(await fs.pathExists(web)&&(await fs.readdir(web)).length)throw Error('The Humanoit web build is incomplete. Move output/web aside before launching again.');
    // A direct build into output/web also stages Companion updates in the
    // user's home. Build a standalone editor only, then promote it on success.
    const stage=path.join(bin,'output','hub-'+randomUUID());
    try{
      await run(bin,[vite,'build','--mode','web','--outDir',stage],{HUMANOIT_EDITOR_ORIGIN:''},undefined,undefined,300000);
      if(await fs.pathExists(web))await fs.rmdir(web);
      await fs.rename(stage,web);
    }catch{throw Error('Humanoit could not build its local editor. Check Node.js, available memory and write access.');}
    finally{await fs.remove(stage);}

  }
  const child=spawn(node(),['scripts/start-editor.mjs','--preview','--port','5848'],{cwd:bin,windowsHide:true,stdio:['ignore','pipe','ignore'],
    env:{...process.env,HUMANOIT_HOME:'',HUMANOIT_PREVIEW_HOME:undefined}});
  editor=child;
  child.once('exit',()=>{if(editor===child)editor=null;});
  await new Promise((resolve,reject)=>{
    const fail=()=>{clearTimeout(timer);if(editor===child){stop();editor=null;}reject(Error('Humanoit could not start on local port 5848. Check for another editor and verify setup.'));};
    const timer=setTimeout(fail,180000);
    child.once('error',fail).once('exit',fail);
    child.stdout.on('data',data=>{
      if(String(data).includes('Humanoit Editor at')){
        clearTimeout(timer);child.removeListener('exit',fail);resolve();
      }
    });
  });
}
async function exclusive(fn){
  if(busy||setup)throw Error('Wait for the current Humanoit operation to finish.');
  busy=true;
  try{return await fn();}finally{busy=false;}
}
async function action(task,arg){
  if(task==='status')return status();
  return exclusive(async()=>{
    const {bin}=await status();
    if(editor&&['disconnect','link','setup','install'].includes(task))throw Error('Stop Humanoit in Library settings first.');
    if(task==='link')return link(arg);
    if(task==='install')return install(arg);
    if(!bin)throw Error('Install or link Humanoit in Store first.');
    if(task==='disconnect')await fs.remove(config());
    else if(task==='setup'){
      // The publisher reads consent from the user's own terminal.
      const powershell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
      setup=spawn(powershell,['-NoProfile','-NonInteractive','-Command',
        "Start-Process -FilePath $env:HUB_SETUP_NODE -ArgumentList 'scripts/local-setup.mjs' -WorkingDirectory (Get-Location).Path -Wait"],
        {cwd:bin,env:{...process.env,HUB_SETUP_NODE:node()},stdio:'ignore',windowsHide:true});
      setup.once('exit',()=>{setup=null;});
      await new Promise((ok,fail)=>setup.once('spawn',ok).once('error',()=>{setup=null;fail(Error('Could not open official setup.'));}));
    }else if(task==='check'){await worker(bin);return {...await status(),ready:true};}
    else if(task==='launch')await launch(bin);
    else if(task==='stop')stop();
    else throw Error('Choose a Humanoit action.');
    return status();
  });
}
async function exportCharacter(dir,c,signal){
  return exclusive(async()=>{
    const {bin}=await status();
    if(!bin)throw Error('Install or link Humanoit and finish official setup in Library.');
    const filePath=path.join(dir,randomUUID()+'.glb');
    const {heightCm,shouldersCm,muscularity,pose,color,face}=c;
    const fit=await worker(bin,filePath,{heightCm,shouldersCm,muscularity,pose,color,face},signal);
    return {filePath,fit};
  });
}
module.exports={action,stop,address,exportCharacter};
