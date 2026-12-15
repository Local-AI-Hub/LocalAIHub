const assert=require('node:assert/strict');
const fs=require('fs-extra'),path=require('node:path'),os=require('node:os');
const {install}=require('../electron/services/darktableInstaller');
const camera=require('../electron/services/cameraPhoto');

async function verify(dir){
  const root=path.join(dir,'Store folder'),paths={configRoot:path.join(dir,'config'),toolsRoot:path.join(dir,'other','tools')};
  for(const key of ['LOCALAPPDATA','ProgramW6432','ProgramFiles'])process.env[key]=dir;
  const app=path.join(root,'tools','darktable','app'),bin=path.join(app,'bin'),events=[];
  let runs=0;
  const args={paths,root,progress:e=>events.push(e),logger:{info:async()=>{}},
    download:async(url,file)=>{
      assert.equal(url,'https://github.com/darktable-org/darktable/releases/download/release-5.6.2/darktable-5.6.2-win64.exe');
      await fs.writeFile(file,'invalid download');
    },
    run:async(file,flags)=>{
      runs++;
      assert.deepEqual(flags,['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-','/CURRENTUSER','/DIR='+app]);
      await fs.outputFile(path.join(bin,'darktable.exe'),'fixture');
      if(runs>1)await fs.outputFile(path.join(bin,'darktable-cli.exe'),'fixture');
    }};
  await assert.rejects(install(args),/checksum/);
  assert.equal(runs,0);
  args.digest=async()=>'7f7a1eabcd0a1b548dcfacac842c8203fc85a4175697fb09f90bb891c8931edd';
  await assert.rejects(install(args),/darktable-cli/);
  const pending=install(args);
  await assert.rejects(install(args),/already running/);
  assert.equal((await pending).bin,bin);
  assert.equal(events.at(-1).percent,100);
  assert.equal((await camera.discover(paths)).bin,bin);
  assert.equal((await install(args)).bin,bin);
  assert.equal(runs,2);
  assert.deepEqual(await fs.readdir(path.join(root,'downloads','darktable')),[]);
  const linked=path.join(dir,'External');
  for(const name of ['darktable.exe','darktable-cli.exe'])await fs.outputFile(path.join(linked,name),'fixture');
  await camera.discover(paths,linked);
  assert.equal((await install(args)).bin,linked);
  assert.equal(runs,2);
  const {catalog}=require('../electron/shared/darktableCatalog.cjs');
  async function verifyCatalog(expected){
    const bin=(await camera.discover(paths))?.bin;
    const {library,store}=catalog([{id:'other'},{id:'darktable'}],[{id:'darktable'}],bin);
    assert.equal(library.filter(t=>t.id==='darktable').length,expected?1:0);
    assert.equal(store.filter(t=>t.id==='darktable').length,expected?0:1);
    if(expected)assert.equal(library.find(t=>t.id==='darktable').installDir,expected);
  }
  await verifyCatalog(linked);
  await camera.disconnect(paths);
  await verifyCatalog(null);
  assert(await camera.binaries(linked));
  await install(args);
  await verifyCatalog(linked);
  assert.equal(runs,2);
  await camera.discover(paths,app);
  await verifyCatalog(bin);
  await fs.remove(path.join(bin,'darktable-cli.exe'));
  await verifyCatalog(null);
  console.log('Passed simulated silent install, checksum rejection, incomplete install, duplicate guard, custom folder, persistence, linking and cleanup.');
}
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-darktable-'));
  try{await verify(dir);}finally{await fs.remove(dir);}
})().catch(e=>{console.error(e);process.exitCode=1;});
