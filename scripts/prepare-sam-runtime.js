// Source-side setup for an individually authorized local installation.
// Verification and planning are offline. Only --install-authorized invokes uv.
const path=require('path'),fs=require('fs-extra'),{execFileSync}=require('child_process');
const sam=require('../electron/services/samRuntime');
const {hash}=require('../electron/services/externalQueue');
const safe=require('../electron/services/pathSafetyService').assertNoReparsePointTraversal;
const pins=sam.pins();
function requirements(){
  return pins.packages.map(name=>name.replace(/-(?=\d)/,'=='));
}
async function main(mode,root){
  const packages=requirements();
  if(mode==='--plan'){
    console.log(JSON.stringify({uv:'0.14.0',python:'3.12.16',packages,checksums:{...pins,packages:undefined}},null,2));
    return;
  }
  if(mode==='--verify'){
    await sam.verify(root);
    console.log('Pinned local runtime verified. No authorization or application settings changed.');
    return;
  }
  if(mode!=='--install-authorized'||!root||!path.isAbsolute(root)||!/^([a-z]):[\\/]/i.test(root)||root.slice(2).includes(':')||root.split(/[\\/]/).includes('..'))
    throw Error('See docs/motion-workers.md. Choose --plan, --verify ROOT or --install-authorized ROOT.');
  const p=sam.locations(root);
  const base=path.join(root,'env');
  for(const key of ['model','mhr','config','detector','sam','dino']){
    await safe(path.parse(root).root,p[key]);
    const actual=await (['sam','dino'].includes(key)?sam.tree(p[key]):hash(p[key]));
    if(actual!==pins[key])throw Error('Wrong '+key+' content. Expected '+pins[key]+', found '+actual+'.');
  }
  const env={...process.env,UV_PYTHON_INSTALL_DIR:path.join(base,'_python'),UV_LINK_MODE:'copy',
    UV_CONCURRENT_INSTALLS:'1',UV_CONCURRENT_DOWNLOADS:'1',RAYON_NUM_THREADS:'1',PYTHONDONTWRITEBYTECODE:'1'};
  const run=(...args)=>execFileSync('uv.exe',['--no-config',...args],{env,windowsHide:true,stdio:'inherit'});
  if(!/^uv 0\.14\.0\b/.test(execFileSync('uv.exe',['--version'],{windowsHide:true,encoding:'utf8'})))
    throw Error('Install uv 0.14.0 first.');
  // Exclusive creation protects linked/working installs from accidental replacement.
  await fs.mkdir(base);
  run('python','install','3.12.16','--no-bin');
  run('venv','--managed-python','--python','3.12.16',path.join(base,'venv'));
  for(const gpu of [true,false]){
    const selected=packages.filter(n=>!n.startsWith('antlr4_')&&n.endsWith('+cu126')===gpu);
    run('pip','install','--python',p.python,'--no-deps','--only-binary',':all:',
      '--index-url',gpu?'https://download.pytorch.org/whl/cu126':'https://pypi.org/simple',...selected);
  }
  // This pure Python release only provided a source distribution in the pinned setup.
  run('pip','install','--python',p.python,'--no-deps','--no-build-isolation',
    '--index-url','https://pypi.org/simple',packages.find(n=>n.startsWith('antlr4_')));
  await main('--verify',root);
}
if(require.main===module)main(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={requirements};
