const fs=require('fs-extra'),path=require('path'),crypto=require('crypto');
const {hash}=require('./externalQueue');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const {check}=require('../shared/performance.cjs');
const paths=()=>require('./configService').getAppPaths();
const config=()=>path.join(paths().configRoot,'sam-runtime.json');
const pins=()=>require('./samRuntime.lock.json');
const files={
  python:'env/venv/Scripts/python.exe',pythonConfig:'env/venv/pyvenv.cfg',
  model:'models/sam3dbody/model.ckpt',mhr:'models/sam3dbody/assets/mhr_model.pt',
  config:'models/sam3dbody/model_config.yaml',
  detector:'models/torch/hub/checkpoints/fasterrcnn_mobilenet_v3_large_fpn-fb6a3cc7.pth'
};
function locations(root){
  return {root,site:path.join(root,'env/venv/Lib/site-packages'),sam:path.join(root,'third_party/sam-3d-body'),
    dino:path.join(root,'models/torch/hub/facebookresearch_dinov3_main'),
    ...Object.fromEntries(Object.entries(files).map(([k,f])=>[k,path.join(root,f)]))};
}
async function tree(root){
  const sum=crypto.createHash('sha256');
  async function scan(dir){
    for(const name of (await fs.readdir(dir)).sort()){
      if(['__pycache__','.git'].includes(name))continue;
      const f=path.join(dir,name),s=await fs.lstat(f);
      check(!s.isSymbolicLink(),'Remove links inside the model source folder.');
      if(s.isDirectory())await scan(f);
      else if(/\.(py|pyw|pyd|dll|so|zip|pth|yaml|json)$/i.test(name))
        sum.update(path.relative(root,f).replaceAll('\\','/')+'\0'+await hash(f));
    }
  }
  await scan(root);return sum.digest('hex');
}
async function dependencies(site){
  return (await fs.readdir(site)).filter(f=>f.endsWith('.dist-info')).sort().map(f=>f.slice(0,-10));
}
async function verify(root){
  check(typeof root==='string'&&/^[a-z]:[\\/]/i.test(root)&&!root.slice(2).includes(':')&&!root.split(/[\\/]/).includes('..'),'Choose a trusted local capture runtime folder.');
  const p=locations(root),lock=pins();
  for(const f of Object.values(p))await safe(path.parse(root).root,f);
  for(const k of ['python','model','mhr','config','detector']){
    check(await hash(p[k])===lock[k],'The '+k+' checksum differs from the supported release. Restore the authorized version.');
  }
  check((await fs.readFile(p.pythonConfig,'utf8')).includes('version_info = 3.12')&&
    JSON.stringify(await dependencies(p.site))===JSON.stringify(lock.packages),'Use the pinned Python 3.12 environment and package versions.');
  check(await tree(p.sam)===lock.sam&&await tree(p.dino)===lock.dino,'SAM or DINOv3 code differs from the supported source. Restore the pinned revision.');
  const home=(await fs.readFile(p.pythonConfig,'utf8')).match(/^home\s*=\s*(.+)$/m)?.[1]?.trim();
  check(home&&/^[a-z]:[\\/]/i.test(home)&&!home.slice(2).includes(':'),'Check the local Python home.');
  p.home=await fs.realpath(home);
  check(/^[a-z]:[\\/]/i.test(p.home)&&await hash(path.join(p.home,'python.exe'))===lock.basePython&&
    await hash(path.join(p.home,'python312.dll'))===lock.pythonDLL,'This Python build does not match the pinned 3.12.16 runtime.');
  return p;
}
async function managed(p,install){
  const base=paths().runtimesRoot,folder=path.join(base,'sam-worker',pins().venv.slice(0,12));
  const launcher=path.join(folder,'Scripts','python.exe');
  await safe(base,launcher);await safe(base,path.join(folder,'pyvenv.cfg'));
  const config='home = '+p.home+'\ninclude-system-site-packages = false\nversion = 3.12.16\n';
  if(install){
    // Only the Python venv launcher is installed. Models and third-party modules stay linked.
    const src=path.join(p.home,'Lib','venv','scripts','nt','python.exe');
    check(await hash(src)===pins().venv,'Restore the pinned Python launcher.');
    await fs.ensureDir(path.dirname(launcher));
    const tmp=launcher+'.'+crypto.randomUUID();
    await fs.copyFile(src,tmp,fs.constants.COPYFILE_EXCL);
    await fs.rename(tmp,launcher);
    const cfg=path.join(folder,'pyvenv.cfg'),part=cfg+'.'+crypto.randomUUID();
    await fs.writeFile(part,config,{flag:'wx'});await fs.rename(part,cfg);
  }
  check(await hash(launcher)===pins().venv&&await fs.readFile(path.join(folder,'pyvenv.cfg'),'utf8')===config,'Repair the managed SAM launcher.');
  return {...p,python:launcher};
}
async function linked(){
  const s=await fs.readJson(config()).catch(()=>null);
  check(s?.authorized===true&&s.lock===require('./workerJobs').digest(pins()),'Confirm your authorization and link SAM 3D Body in Capture setup.');
  const p=await verify(s.root);
  return s.managed?managed(p,false):p;
}
async function setup(action,root,authorized){
  if(action==='status')return {linked:await fs.pathExists(config()),revision:pins().revision};
  if(action==='disconnect'){await fs.remove(config());return {linked:false};}
  if(action==='check'){await linked();return {linked:true,verified:true};}
  check(['install','link','repair'].includes(action)&&authorized===true,'Confirm individual access before linking an authorized local installation.');
  const p=await verify(root);
  const install=action==='install'||action==='repair'&&(await fs.readJson(config()).catch(()=>null))?.managed===true;
  if(install)await managed(p,true);
  const tmp=config()+'.'+crypto.randomUUID();
  await fs.outputJson(tmp,{authorized:true,managed:install,root,lock:require('./workerJobs').digest(pins())},{flag:'wx'});
  await fs.rename(tmp,config());
  return {linked:true,verified:true};
}
module.exports={setup,linked,verify,tree,locations,dependencies,pins};
