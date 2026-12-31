const fs = require('fs-extra');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const { runCommand } = require('./commandService');
const { computeFileSha256 } = require('./downloadIntegrityService');
const { assertNoReparsePointTraversal, resolveManagedToolPaths } = require('./pathSafetyService');

const config = paths => path.join(paths.configRoot, 'blender.json');
const local = dir => typeof dir === 'string' && /^[a-z]:[\\/]/i.test(dir) && !dir.slice(2).includes(':');
const missing = 'Choose the folder containing blender.exe and its versioned scripts folder.';
const versionOrder = (a,b) => b.localeCompare(a,'en',{numeric:true});

async function find(bin) {
  if (!local(bin)) return null;
  const exe = path.join(bin,'blender.exe');
  if (!(await fs.stat(exe).catch(()=>null))?.isFile()) return null;
  const folders = await fs.readdir(bin).catch(()=>[]);
  for (const version of folders.filter(n=>/^\d+\.\d+$/.test(n)).sort(versionOrder)) {
    if (await fs.pathExists(path.join(bin,version,'scripts','startup'))) return {bin,exe};
  }
  return null;
}

let steamRegistry;
async function steamRoots(env) {
  const roots = new Set([env['ProgramFiles(x86)'],env.ProgramFiles].filter(Boolean).map(d=>path.join(d,'Steam')));
  if (env.SystemRoot) {
    steamRegistry ??= promisify(execFile)(path.join(env.SystemRoot,'System32','reg.exe'),
      ['query','HKCU\\Software\\Valve\\Steam','/v','SteamPath'],{windowsHide:true,timeout:3000})
      .then(({stdout})=>stdout.match(/SteamPath\s+REG_SZ\s+(.+)/i)?.[1].trim()).catch(()=>null);
    const steam = await steamRegistry;
    if (local(steam)) roots.add(path.normalize(steam));
  }
  for (const root of [...roots]) {
    const data = await fs.readFile(path.join(root,'steamapps','libraryfolders.vdf'),'utf8').catch(()=>'');
    for (const match of data.matchAll(/^\s*"(?:path|\d+)"\s+"([^"]+)"/gmi)) {
      const dir = match[1].replace(/\\\\/g,'\\');
      if (local(dir)) roots.add(path.normalize(dir));
    }
  }
  return [...roots];
}

async function discover(paths, env=process.env, rescan=false) {
  const saved = rescan ? null : await fs.readJson(config(paths)).catch(()=>null);
  if (saved?.disconnected) return null;
  if (saved?.bin) return find(saved.bin);
  if (paths.toolsRoot) {
    const managed = await find(path.join(paths.toolsRoot,'blender','app'));
    if (managed) return managed;
  }
  for (const root of await steamRoots(env)) {
    const app = await find(path.join(root,'steamapps','common','Blender'));
    if (app) return app;
  }
  for (const dir of new Set([env.ProgramW6432,env.ProgramFiles,env.LOCALAPPDATA && path.join(env.LOCALAPPDATA,'Programs')].filter(Boolean))) {
    const base = path.join(dir,'Blender Foundation');
    const folders = await fs.readdir(base).catch(()=>[]);
    for (const name of folders.filter(n=>/^Blender \d/i.test(n)).sort(versionOrder)) {
      const app = await find(path.join(base,name));
      if (app) return app;
    }
  }
  return null;
}

async function link(paths,bin) {
  const app = await find(bin);
  if (!app) throw Error(missing);
  await fs.outputJson(config(paths),{bin:app.bin});
  return app;
}
const disconnect = paths => fs.outputJson(config(paths),{disconnected:true});

async function launch(app,start=spawn) {
  await new Promise((resolve,reject)=>{
    const child=start(app.exe,[],{cwd:app.bin,detached:true,stdio:'ignore'});
    child.once('spawn',()=>{child.unref();resolve();});
    child.once('error',()=>reject(Error('Could not launch Blender. Check the linked installation.')));
  });
}

// Only run Hub-owned code, never a script or expression supplied by the renderer.
const probe = [
  'import bpy, json',
  'caps = {"version": bpy.app.version_string, "cycles": bpy.app.build_options.cycles, "gltf": hasattr(bpy.types, "IMPORT_SCENE_OT_gltf")}',
  'print("HUB_BLENDER:" + json.dumps(caps))'
].join('\n');
async function check(app,signal,run=runCommand) {
  const message = 'Blender could not complete its background check. Verify the installation and try again.';
  const result = await run(app.exe,['--background','--factory-startup','--disable-autoexec',
    '--python-exit-code','1','--python-expr',probe],{cwd:app.bin,signal,timeoutMs:60000,errorMessage:message});
  const line = result.stdout.match(/^HUB_BLENDER:(.+)$/m);
  if (!line) throw Error(message);
  const info = JSON.parse(line[1]);
  if (!/^\d+\.\d+/.test(info.version)) throw Error(message);
  return info;
}

let installing=false;
async function install({paths,root,download,extract,progress,logger,freshOnly,digest=computeFileSha256}) {
  if (installing) throw Error('Blender setup is already running.');
  installing=true;
  let tmp;
  try {
    const {appDir}=resolveManagedToolPaths('blender','.venv',{managedRoot:root});
    const staging=path.join(root,'downloads','blender');
    for (const dir of [appDir,staging]) await assertNoReparsePointTraversal(root,dir);
    if (freshOnly && (await discover(paths)||await fs.pathExists(appDir))) throw Error('Manage existing Blender on the PC.');
    if (await find(appDir)) return link(paths,appDir);
    if (await fs.pathExists(appDir)) throw Error('Choose a different install location. The Blender app folder already exists.');
    await fs.ensureDir(staging);
    const space=await fs.promises.statfs(staging);
    if (space.bavail*space.bsize<4*1024**3) throw Error('Free at least 4 GB on the selected drive for Blender.');
    tmp=await fs.mkdtemp(path.join(staging,'setup-'));
    const directory='https://download.blender.org/release/Blender5.2/';
    const index=path.join(tmp,'versions.html');
    await download(directory,index,()=>{},logger,'blender');
    const versions=[...(await fs.readFile(index,'utf8')).matchAll(/href=["']blender-(5\.2\.\d+)-windows-x64\.zip["']/gi)];
    const version=versions.map(m=>m[1]).sort(versionOrder)[0];
    if (!version) throw Error('Could not find a Blender 5.2 LTS Windows build. Try again later or link an existing installation.');
    const base=directory+'blender-'+version;
    const archive=path.join(tmp,'blender-'+version+'-windows-x64.zip');
    const checks=path.join(tmp,'checks.sha256'),target=path.join(tmp,'app');
    await download(base+'.sha256',checks,()=>{},logger,'blender');
    const hash=(await fs.readFile(checks,'utf8')).split(/\r?\n/)
      .map(line=>line.trim().match(/^([a-f0-9]{64})\s+\*?(\S+)$/i))
      .find(match=>match?.[2]===path.basename(archive))?.[1];
    if (!hash) throw Error('Could not verify the Windows Blender download. Try again later.');
    await download(base+'-windows-x64.zip',archive,progress,logger,'blender');
    progress({toolId:'blender',stage:'installing',percent:70,message:'Checking and unpacking Blender.'});
    if (await digest(archive)!==hash.toLowerCase()) throw Error('The Blender download failed its checksum check. Retry setup.');
    await extract(archive,target,logger);
    if (!await find(target)) throw Error(missing);
    await fs.ensureDir(path.dirname(appDir));
    await assertNoReparsePointTraversal(root,appDir);
    if(freshOnly){
      const info=await check(await find(target));
      if(info.version!==version||await discover(paths))throw Error('Blender setup verification failed.');
    }
    await fs.rename(target,appDir);
    return link(paths,appDir);
  } finally {
    if (tmp) await fs.remove(tmp).catch(()=>{});
    installing=false;
  }
}
module.exports={discover,link,disconnect,launch,check,install};
