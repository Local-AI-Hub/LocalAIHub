const assert=require('node:assert/strict');
const fs=require('fs-extra'),os=require('os'),path=require('path');
const {EventEmitter}=require('events');
const b=require('../electron/services/blenderService');
const {catalog}=require('../electron/shared/darktableCatalog.cjs');
async function fixture(dir){
  await fs.outputFile(path.join(dir,'blender.exe'),'test');
  await fs.ensureDir(path.join(dir,'5.2','scripts','startup'));
}
async function verify(root){
  const dir=(...parts)=>path.join(root,...parts);
  const paths={configRoot:dir('config'),toolsRoot:dir('tools')};
  const env={ProgramFiles:dir('Programs')};
  const other=dir('Second drive');
  const steam=path.join(other,'steamapps','common','Blender');
  const manual=dir('Custom copy');
  await fs.outputFile(dir('Programs','Steam','steamapps','libraryfolders.vdf'),
    '"libraryfolders"\n{\n "1"\n {\n  "path" '+JSON.stringify(other)+'\n }\n}');
  assert.equal(await b.discover(paths,env),null);
  await fixture(steam);
  const app=await b.discover(paths,env);
  assert.equal(app.bin,steam);
  assert.equal(catalog([],[],null,null,steam).library[0].installDir,steam);
  assert.equal(catalog([],[]).store.filter(x=>x.id==='blender').length,1);
  await fixture(manual);
  await b.link(paths,manual);
  await assert.rejects(b.link(paths,root),/folder/);
  assert.equal((await b.discover(paths,env)).bin,manual);
  await b.launch(app,(exe,args,opts)=>{
    assert.equal(exe,path.join(steam,'blender.exe'));
    assert.deepEqual(args,[]);assert.equal(opts.detached,true);
    const child=new EventEmitter();child.unref=()=>{};
    process.nextTick(()=>child.emit('spawn'));return child;
  });
  await b.disconnect(paths);
  assert.equal(await b.discover(paths,env),null);
  assert.equal((await b.discover(paths,env,true)).bin,steam);
  assert.ok(await fs.pathExists(app.exe));
  const hash='a'.repeat(64);
  const options={paths,root,progress:()=>{},download:async(url,dest)=>{
    if(url.endsWith('/'))return fs.outputFile(dest,['5.2.9','5.2.10','5.3.1'].map(v=>'<a href="blender-'+v+'-windows-x64.zip">').join('\n'));
    assert.ok(url.includes('blender-5.2.10'));
    return fs.outputFile(dest,url.endsWith('.sha256')?hash+'  blender-5.2.10-windows-x64.zip':'archive');
  },extract:async(_,dest)=>fixture(dest),digest:async()=>hash};
  await assert.rejects(b.install({...options,digest:async()=>''}),/checksum/);
  assert.deepEqual(await fs.readdir(dir('downloads','blender')),[]);
  assert.equal((await b.install(options)).bin,dir('tools','blender','app'));
  assert.equal((await b.discover(paths,env)).bin,dir('tools','blender','app'));
  if(process.argv.includes('--probe')){
    const real=await b.discover({configRoot:dir('real-check')});
    assert.ok(real);console.log(real.exe,await b.check(real));
  }
  console.log('Blender discovery, selection, launch contract, disconnect, portable setup and checksum rejection passed.');
}
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-blender-'));
  try{await verify(root);}finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
