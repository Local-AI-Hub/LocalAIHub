// node scripts/verify-godot.js [trusted editor folder] [optional dressed GLB]
// Set HUB_TEST_GODOT_EXPORT=1 to use matching installed Windows templates.
const assert=require('node:assert/strict'),path=require('path'),fs=require('fs-extra');
const {createHash}=require('crypto');
const godot=require('../electron/services/godotService'),project=require('../electron/services/godotProject');
const schema=require('../electron/shared/pipelineSchema.cjs');
const studio=require('../electron/shared/studioNodes.cjs');
const {catalog}=require('../electron/shared/darktableCatalog.cjs');
const {describeNode}=require('../electron/agent/nodeConfiguration.cjs');
async function test(root){
 const paths={configRoot:root,projectsRoot:root,runtimesRoot:root,toolsRoot:root,tempRoot:root};
 require('../electron/services/configService').getAppPaths=()=>paths;
 const folder=path.join(root,'original'),dir=path.join(root,'artifacts');
 const config={trusted:true,projectFolder:folder,task:'validate',preset:'Windows Desktop'};
 const node=schema.createNode('godotProject',{config});
 assert(!studio.validate(node));
 const sink=schema.createNode('fileOutput'),actor=schema.createNode('humanoitCharacter');
 const graph=schema.buildPipelineGraph({nodes:[actor,node,sink],edges:[schema.createEdge(actor.id,'character',node.id,'model'),schema.createEdge(node.id,'file',sink.id,'file')]});
 assert.deepEqual(graph.errors,[]);
 assert(studio.validate({...node,config:{...config,trusted:false}}));
 const desc=describeNode(schema,schema.getNodeTypeDefinition(node.type),config);
 assert.deepEqual(desc.configSchema.properties.task.enum,['validate','export']);
 assert.deepEqual(desc.configuredPorts.inputs[0].allowedKinds,['mesh','character']);
 assert(catalog([],[]).store.some(t=>t.id==='godot'));
 assert.equal(catalog([],[],null,null,null,null,root).library[0].id,'godot');
 const files={'project.godot':'config_version=5\n[application]\nconfig/name="Original"\nrun/main_scene="res://main.tscn"\n',
 'main.tscn':'[gd_scene format=3]\n\n[node name="Main" type="Node3D"]\n',
 'export_presets.cfg':'[preset.0]\nname="Windows Desktop"\nplatform="Windows Desktop"\nexport_filter="all_resources"\n[preset.0.options]\nbinary_format/architecture="x86_64"\n'};
 for(const [file,text] of Object.entries(files))await fs.outputFile(path.join(folder,file),text);
 const presets=files['export_presets.cfg'];
 assert.throws(()=>project.preset(presets,'Missing'));
 assert.throws(()=>project.preset(presets+'custom_template/release="D:/anything.exe"',config.preset));
 assert.throws(()=>project.verify([],new Map([['asset.glb',{}]])));
 assert.throws(()=>project.verify([{file:'x.glb',meshes:1,colors:0}],new Map([['x.glb',{colors:1}]])));
 for(const unsafe of ['tool.gd','addons/plugin.cfg','native.gdextension']){
  await fs.outputFile(path.join(folder,unsafe),'unsafe');
  await assert.rejects(project.stage(folder,path.join(root,'copy-'+Math.random()),{}),/scripts|addons/);
  await fs.remove(path.join(folder,unsafe.split('/')[0]));
 }
 const cancel=new AbortController();cancel.abort();
 await assert.rejects(project.stage(folder,dir,{},cancel.signal),{name:'AbortError'});
 await assert.rejects(godot.link(paths,folder),/trusted/);
 let version='4.4.1',hash='0'.repeat(128),archive=Buffer.from('corrupt');
 const options={root,paths,download:async(url,dest)=>{
  const filename='Godot_v'+version+'-stable_win64.exe.zip';
  if(url.endsWith('/latest'))return fs.writeJson(dest,{tag_name:version+'-stable'});
  if(url.endsWith('SHA512-SUMS.txt'))return fs.writeFile(dest,hash+'  '+filename+'\n');
  assert(url.endsWith('/'+filename));
  await fs.writeFile(dest,archive);
 }};
 await assert.rejects(godot.install(options),/checksum/);
 assert.equal(await godot.discover(paths),null);
 if(!process.argv[2])return;
 const app=await godot.link(paths,path.resolve(process.argv[2]));
 version=app.version;
 assert((await require('../electron/services/agentEditorTools').diagnose('godot')).ready);
 await godot.launch(app,(exe,args,opts)=>{
  assert.deepEqual(args,['--project-manager']);assert.equal(exe,app.exe);assert(opts.detached);
  const child=new (require('events').EventEmitter)();child.unref=()=>{};
  process.nextTick(()=>child.emit('spawn'));return child;
 });
 const zip=require('archiver')('zip',{store:true}),chunks=[];
 zip.on('data',c=>chunks.push(c));
 zip.file(app.exe,{name:'Godot_v'+version+'-stable_win64.exe'});
 await zip.finalize();
 archive=Buffer.concat(chunks);
 hash=createHash('sha512').update(archive).digest('hex');
 const installed=await godot.install(options);
 assert.notEqual(installed.bin,app.bin);
 assert.equal((await godot.install({...options,update:true})).bin,installed.bin);
 version='4.99.9';
 await assert.rejects(godot.install({...options,update:true}),/Unexpected file/);
 assert.equal((await godot.discover(paths)).bin,installed.bin);
 assert(await fs.pathExists(app.exe));
 await godot.link(paths,app.bin);
 await fs.ensureDir(dir);
 const texture=path.join(root,'image.png'),audio=path.join(root,'test.wav');
 const exec=require('child_process').execFileSync;
 for(const [spec,target] of [['color=red:s=64x64',texture],['sine=frequency=440:duration=1',audio]])
  exec(require('ffmpeg-ffprobe-static').ffmpegPath,['-loglevel','error','-f','lavfi','-i',spec,'-frames:v','1',target]);
 const inputs={texture,audio};
 if(process.argv[3])inputs.model=path.resolve(process.argv[3]);
 if(process.env.HUB_TEST_GODOT_EXPORT==='1')node.config.task='export';
 const result=await require('../electron/services/studioGraph').execute({node,input:k=>inputs[k]?{filePath:inputs[k]}:null,dir,progress:console.log});
 const report=JSON.parse(result.outputs.report.text);
 console.log(report.resources,report.build);
 assert.equal(report.resources.length,Object.keys(inputs).length+1);
 assert.equal(Boolean(report.build),node.config.task==='export');
 assert((await fs.stat(result.outputs.file.filePath)).size>100);
 for(const [file,text] of Object.entries(files))assert.equal(await fs.readFile(path.join(folder,file),'utf8'),text);
 assert.deepEqual((await fs.readdir(folder)).sort(),Object.keys(files).sort());
 await godot.disconnect(paths);
 assert.equal(await godot.discover(paths),null);
 assert(await fs.pathExists(installed.exe));
}
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'godot-qa-'));
test(root).then(()=>console.log('Godot verification passed')).catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.remove(root));
