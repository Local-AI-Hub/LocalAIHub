const path=require('path'),fs=require('fs-extra');
const {randomUUID}=require('crypto');
const godot=require('./godotService');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {runCommand}=require('./commandService');
const media=/\.(glb|png|jpe?g|webp|wav|ogg|mp3)$/i;
const safeName=/^[\w][\w .-]{0,119}$/;
function need(value,message){if(!value)throw Error(message);}
async function local(file){
 need(godot.local(file),'Choose a local drive path.');
 await assertNoReparsePointTraversal(path.parse(file).root,file,'Choose a local file or folder without links or junctions.');
}
async function readText(file){
 need((await fs.stat(file)).size<=4*1024**2,'Use a smaller text project or scene.');
 const s=await fs.readFile(file,'utf8');
 need(!s.includes('\0')&&!s.includes('\ufffd'),'Use UTF-8 text resources.');
 return s;
}
// Only reconstruct a narrow data-only profile. Never pass through project
// settings, import hooks, editor metadata or custom export options.
function mainScene(text,scenes){
 need(/^config_version\s*=\s*5\s*$/m.test(text)&&!/\[(autoload|editor_plugins|global_group_plugins)\]|main_loop_type|\.gdextension|\.gdscript|\.gd["']/i.test(text),'Choose a script-free Godot 4 project without plugins or autoloads.');
 const uid=text.match(/^run\/main_scene\s*=\s*"(uid:\/\/[a-z0-9]+)"\s*$/m)?.[1];
 if(uid){
  const matches=scenes.filter(s=>s.uid===uid);
  need(matches.length===1,'Set the main scene to a unique local scene UID.');
  return matches[0].file;
 }
 const main=text.match(/^run\/main_scene\s*=\s*"res:\/\/([\w .\/-]+\.tscn)"\s*$/m)?.[1];
 need(main&&main.split('/').every(n=>safeName.test(n)),'Set the main scene to a local res:// path ending in .tscn.');
 return main;
}
function preset(text,name){
 need(/^[\w][\w .()-]{0,79}$/.test(name),'Enter an existing Windows Desktop preset name.');
 const sections=[...text.matchAll(/^\[preset\.(\d+)\]\s*$([^[]*)/gm)];
 const list=sections.filter(m=>m[2].match(/^name="([^"]+)"/m)?.[1]===name);
 need(list.length===1&&/^platform="Windows Desktop"\s*$/m.test(list[0][2])&&/^export_filter="all_resources"\s*$/m.test(list[0][2]),'Choose one Windows Desktop preset that exports all resources.');
 const options=text.split('[preset.'+list[0][1]+'.options]')[1]?.split('[')[0]||'';
 need(!/^(?:custom_template\/\w+="[^"]|codesign\/enable=true|binary_format\/embed_pck=true|binary_format\/architecture="(?!x86_64")|ssh_remote_deploy\/enabled=true)/m.test(options)&&
 !/^(?:(?:include_filter|exclude_filter|custom_features)="[^"]|encrypt_\w+=true|patches=PackedStringArray\(")/m.test(list[0][2]),'Use a standard unsigned x86_64 preset without filters, encryption, embedding or custom templates.');
 return ['[preset.0]','name="'+name+'"','platform="Windows Desktop"','runnable=true','custom_features=""','export_filter="all_resources"','include_filter=""','exclude_filter=""','export_path=""','script_export_mode=2','[preset.0.options]','binary_format/architecture="x86_64"','binary_format/embed_pck=false','application/modify_resources=false','debug/export_console_wrapper=0',''].join('\n');
}
function glb(buffer){
 need(buffer.length>20&&buffer.readUInt32LE()===0x46546c67&&buffer.readUInt32LE(4)===2&&buffer.readUInt32LE(8)===buffer.length&&buffer.readUInt32LE(16)===0x4e4f534a,'Choose a valid GLB 2 model.');
 const json=buffer.toString('utf8',20,20+buffer.readUInt32LE(12));
 let model;
 try{model=JSON.parse(json);}catch{throw Error('The model has invalid GLB metadata.');}
 need(model.meshes?.length&&model.buffers?.length&&![...model.buffers,...(model.images||[])].some(x=>x.uri!=null)&&!model.extensionsUsed?.some(x=>/^GODOT/i.test(x)),'Use a self-contained GLB with embedded textures and no Godot extensions.');
 const parts=model.meshes.flatMap(m=>m.primitives);
 return {colors:parts.filter(p=>p.attributes.COLOR_0!=null).length,
  textures:parts.filter(p=>model.materials?.[p.material]?.pbrMetallicRoughness?.baseColorTexture).length,
  shapes:Math.max(...parts.map(p=>p.targets?.length||0)),skinned:!!model.skins?.length,
  arm:model.nodes?.some(n=>['LeftUpperArm','LeftArm','upperarm_l'].includes(n.name))};
}
function verify(rows,expected){
 need(Array.isArray(rows)&&rows.length===expected.size,'Godot did not inspect every resource.');
 for(const [file,want] of expected){
  const r=rows.find(row=>row.file===file);
  need(r,'Godot could not reload an imported asset.');
  if(want)need(r.meshes>0&&r.colors>=want.colors&&r.textures>=want.textures&&r.shapes>=want.shapes&&(!want.skinned||r.skins&&r.bones)&&(!want.arm||r.arm),
   'Godot lost mesh geometry, vertex-color albedo, textures, skin or motion controls. Check the GLB and editor version.');
  else if(/\.tscn$/i.test(file))need(r.type==='PackedScene','Godot could not instantiate the scene.');
  else if(/\.(wav|ogg|mp3)$/i.test(file))need(r.seconds>0,'Godot did not decode the audio.');
  else need(r.width>0&&r.height>0,'Godot did not decode the texture.');
 }
}
async function stage(folder,project,assets,signal){
 await local(folder);
 need(!path.resolve(project).toLowerCase().startsWith(path.resolve(folder).toLowerCase()+path.sep),'Choose a project separate from the pipeline runtime.');
 const expected=new Map(),scenes=[];
 let bytes=0,count=0;
 async function copy(src,rel){
  signal?.throwIfAborted();
  await local(src);
  const stat=await fs.stat(src);
  need(stat.isFile()&&stat.size>0&&stat.size<=256*1024**2&&(bytes+=stat.size)<=512*1024**2,'Use nonempty files up to 256 MB each and 512 MB total.');
  const dest=path.join(project,rel);
  await fs.ensureDir(path.dirname(dest));
  await fs.copyFile(src,dest,fs.constants.COPYFILE_EXCL);
  if(/\.tscn$/i.test(rel)){
   const scene=await readText(dest);
   scenes.push({file:rel,uid:scene.split('\n',1)[0].match(/\buid="(uid:\/\/[a-z0-9]+)"/)?.[1]});
   const types=new Set(('Node Node2D Node3D Camera2D Camera3D Sprite2D Sprite3D MeshInstance3D DirectionalLight3D OmniLight3D SpotLight3D WorldEnvironment Environment StandardMaterial3D BoxMesh SphereMesh CylinderMesh PlaneMesh QuadMesh CanvasLayer ColorRect TextureRect Control Label Panel Marker2D Marker3D AudioStreamPlayer AudioStreamPlayer2D AudioStreamPlayer3D PackedScene Texture2D AudioStream').split(' '));
   need([...scene.matchAll(/\btype\s*=\s*"([^"]*)"/g)].every(m=>types.has(m[1])),'Use simple built-in scene, mesh, lighting and media nodes.');
   need(/^\[gd_scene\b/.test(scene)&&!/(?:script|extension|plugin|shader|object\(|callable|connection\b|animation|audioStreamPlayer.*autoplay|\\|(?:file|user):|\.\/\.|\.\.\/|[a-z]:[\\/](?!\/))/i.test(scene)
    &&[...scene.matchAll(/\bpath\s*=\s*"([^"]*)"/g)].every(m=>/^res:\/\/[\w .\/-]+\.(tscn|glb|png|jpe?g|webp|wav|ogg|mp3)$/i.test(m[1])),
    'Use simple text scenes with local resources and no scripts, signals, shaders or animation tracks.');
  }
  expected.set(rel,/\.glb$/i.test(rel)?glb(await fs.readFile(dest)):null);
 }
 async function walk(dir,prefix=''){
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){
   signal?.throwIfAborted();
   const n=entry.name,src=path.join(dir,n);
   need(++count<=512&&prefix.length<180&&!entry.isSymbolicLink(),'Use a small project without links or junctions.');
   if(!prefix&&n==='icon.svg'&&entry.isFile())continue; // Default editor icon is not used by the regenerated project.
   if(['.godot','.git','.gitignore','.gitattributes','.editorconfig'].includes(n)||/\.(import|uid)$/i.test(n))continue;
   if(!prefix&&['project.godot','export_presets.cfg'].includes(n)){await local(src);continue;}
   need(safeName.test(n)&&!['addons','hub_assets'].includes(n.toLowerCase()),'Use a project without addons, hidden files or an existing hub_assets directory.');
   if(entry.isDirectory()){await local(src);await walk(src,prefix+n+'/');continue;}
   need(media.test(n)||/\.tscn$/i.test(n),'Only text scenes, embedded GLB, images and audio are supported. Remove scripts and plugins from the input copy.');
   await copy(src,prefix+n);
  }
 }
 await walk(folder);
 const main=mainScene(await readText(path.join(folder,'project.godot')),scenes);
 need(expected.has(main),'The configured main scene is missing.');
 for(const [key,pattern] of Object.entries({model:/\.glb$/i,texture:/\.(png|jpe?g|webp)$/i,audio:/\.(wav|ogg|mp3)$/i})){
  const src=assets[key];
  if(!src)continue;
  need(pattern.test(src),'Check the format of the connected '+key+'.');
  await copy(src,'hub_assets/'+key+path.extname(src).toLowerCase());
 }
 await fs.writeFile(path.join(project,'project.godot'),['config_version=5','[application]','config/name="Hub Preview"','run/main_scene="res://'+main+'"','[rendering]','renderer/rendering_method="gl_compatibility"',''].join('\n'));
 return expected;
}
async function bundle(dir,zip,signal){
 const archive=require('archiver')('zip',{store:true});
 const output=fs.createWriteStream(zip,{flags:'wx'});
 const pipe=require('stream/promises').pipeline(archive,output,{signal});
 // Keep Godot's machine-local editor metadata and import cache out of handoffs.
 archive.directory(dir,false,entry=>entry.name.split('/')[0]==='.godot'?false:entry);
 archive.finalize().catch(e=>archive.destroy(e));
 await pipe;
}
async function run({app,config,assets={},dir,signal,progress=()=>{}}){
 signal?.throwIfAborted();
 need(config.trusted===true,'Confirm that you trust this local project.');
 need(['validate','export'].includes(config.task),'Choose validation or export.');
 await local(config.projectFolder);
 need(!path.resolve(dir).toLowerCase().startsWith(path.resolve(config.projectFolder).toLowerCase()+path.sep)&&path.resolve(dir).toLowerCase()!==path.resolve(config.projectFolder).toLowerCase(),'Keep the source folder separate from pipeline outputs.');
 const info=await godot.check(app,signal);
 const exporting=config.task==='export';
 need(!exporting||info.windowsRelease,'Install the matching Windows release template in Godot first.');
 const base=await fs.mkdtemp(path.join(dir,'godot-')),project=path.join(base,'project'),build=path.join(base,'build');
 const log=path.join(base,'godot.log'),script=path.join(base,'check.gd'),manifest=path.join(base,'assets.json');
 const zip=path.join(dir,'godot-'+randomUUID()+'.zip');
 async function cli(cwd,args,label){
  signal?.throwIfAborted();
  progress(label);
  const result=await runCommand(app.exe,['--headless','--path',cwd,'--rendering-method','gl_compatibility',...args],
   {cwd,signal,timeoutMs:180000,timeoutMessage:'Godot timed out. Try a smaller project.',outputTailLimit:262144,allowFailure:true});
  signal?.throwIfAborted();
  const output=result.stdout+'\n'+result.stderr;
  await fs.appendFile(log,label+'\n'+output+'\n');
  // Some headless Windows builds emit these even for valid imports. The
  // independent probe still has to decode every texture and check materials.
  const errors=output.split(/\r?\n/).filter(line=>/^(?:SCRIPT )?ERROR:/i.test(line)&&!/^ERROR: (Failed to read the root certificate store\.|Parameter "t" is null\.)\s*$/.test(line));
  need(result.code===0&&!errors.length,'Godot failed during '+label+'. Check the project resources and godot.log in the run folder.');
  return result.stdout;
 }
 try{
  progress('Copying trusted Godot resources');
  await fs.ensureDir(project);
  const expected=await stage(config.projectFolder,project,assets,signal);
  if(exporting){
   const presets=path.join(config.projectFolder,'export_presets.cfg');
   need(await fs.pathExists(presets),'Configure a Windows Desktop export preset in Godot first.');
   await fs.writeFile(path.join(project,'export_presets.cfg'),preset(await readText(presets),config.preset));
  }
  await fs.writeFile(script,require('./godotProbe'));
  await fs.writeJson(manifest,[...expected.keys()]);
  await cli(project,['--import'],'resource import');
  async function probe(folder,pack){
   const output=await cli(folder,['--script',script,'--',manifest,...(pack?[pack]:[])],pack?'exported resource verification':'scene and asset verification');
   const line=output.match(/^HUB_GODOT:(.+)$/m);
   need(line,'Godot returned no resource inspection.');
   const rows=JSON.parse(line[1]);
   verify(rows,expected);
   return rows;
  }
  const resources=await probe(project);
  const report={version:info.version,project,log,resources,scope:'Compatibility copy with regenerated imports and settings. The default project icon is omitted. Scene instantiation only. Gameplay has not been tested.'};
  if(exporting){
   await fs.ensureDir(build);
   const exe=path.join(build,'game.exe'),pack=path.join(build,'game.pck');
   await cli(project,['--export-release',config.preset,exe],'Windows release export');
   const binary=await fs.readFile(exe);
   need(binary.length>1024*1024&&binary.toString('ascii',0,2)==='MZ'&&binary.readUInt32LE(binary.readUInt32LE(60))===0x4550&&binary.readUInt16LE(binary.readUInt32LE(60)+4)===0x8664,'The Windows x64 executable is missing or invalid.');
   const template=path.join(await godot.templateDir(app,info.version),'windows_release_x86_64.exe');
   const {computeFileSha256}=require('./downloadIntegrityService');
   const executableSha256=await computeFileSha256(exe);
   need(executableSha256===await computeFileSha256(template),'The exported executable differs from the expected unmodified Windows release template.');
   const empty=path.join(base,'inspect');
   await fs.outputFile(path.join(empty,'project.godot'),'config_version=5\n');
   await probe(empty,pack);
   report.build={preset:config.preset,executableSha256,exeBytes:binary.length,packBytes:(await fs.stat(pack)).size,resourcesVerified:true};
  }
  signal?.throwIfAborted();
  progress('Packaging verified Godot files');
  await bundle(exporting?build:project,zip,signal);
  return {report,zip};
 }catch(e){
  await fs.remove(zip).catch(()=>{});
  if(signal?.aborted)await fs.remove(base).catch(()=>{});
  else if(e.code==='EEXIST')throw Error('The project contains duplicate filenames. Use unique local names.');
  else if(e.code==='ENOENT')throw Error('A required Godot file is missing. Check the project, editor and export templates.');
  throw e;
 }
}
module.exports={bundle,run,stage,preset,verify};
