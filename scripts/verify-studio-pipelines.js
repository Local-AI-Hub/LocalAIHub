const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const schema=require('../electron/shared/pipelineSchema.cjs');
const templates=require('../electron/shared/pipelineTemplates.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function test(root){
 const paths={projectsRoot:root,toolsRoot:root,cacheRoot:root,runtimesRoot:root,configRoot:root,tempRoot:root};
 const home=process.env.HUB_GENERATION_TEST_HOME;
 if(home)Object.assign(paths,{toolsRoot:path.join(home,'tools'),cacheRoot:path.join(home,'cache')});
 const config=require('../electron/services/configService');
 Object.assign(config,{getAppPaths:()=>paths,readConfig:async()=>({}),ensureStorage:async()=>{}});
 const Module=require('module'),load=Module._load;
 Module._load=function(name,parent,...rest){
  if(parent?.filename.endsWith('pipelineExecutionService.js')){
   if(name==='./providerRegistry')return {initializeProviderRegistry:async()=>{}};
   if(name==='./providerService')return {listProviderConnections:async()=>[]};
   if(name==='./toolRegistry')return {getToolCatalog:()=>[]};
   if(name==='./toolStateService')return {buildMergedToolStateList:async()=>[]};
  }
  return load.call(this,name,parent,...rest);
 };
 const execution=require('../electron/services/pipelineExecutionService');
 Module._load=load;
 const blender=require('../electron/services/blenderService');
 if(process.env.BLENDER_EXE)blender.discover=async()=>({exe:process.env.BLENDER_EXE});
 const app=await blender.discover(paths);assert(app);
 const jobs=require('../electron/services/blenderRender').create({paths:()=>paths,worker:path.resolve('electron/helpers/blender_scene.py'),ffmpeg:()=>ffmpegPath});
 require('../electron/services/studioActions').setJobs(jobs);
 const {studio}=require('../electron/services/studioService');
 const {dispatch}=require('../electron/agent/operations.cjs').createOperations({studio,schema,execution});
 const draft=id=>templates.instantiatePipelineTemplate(id).pipeline;
 const {definitions}=require('../electron/shared/studioNodes.cjs');
 const types=await dispatch('hub_node_types',{});
 for(const type of Object.keys(definitions)){
  assert(types.some(n=>n.type===type));
  const desc=await dispatch('hub_node_types',{type});
  assert.equal(desc.type,type);
 }
 for(const t of templates.BUILT_IN_PIPELINE_TEMPLATES.filter(t=>t.category==='3D Studio')){
  assert.deepEqual(schema.buildPipelineGraph(draft(t.id)).errors.filter(e=>!e.includes('Choose')),[]);
 }
 const make=(types,connections)=>{const nodes=types.map(v=>schema.createNode(...(Array.isArray(v)?[v[0],{config:v[1]}]:[v])));
  return schema.createEmptyPipeline({name:'Graph QA',nodes,edges:connections.map(([a,out,b,input=out])=>schema.createEdge(nodes[a].id,out,nodes[b].id,input))});};
 async function run(p,decision='pass'){
  for(const n of p.nodes)if(['studioPreview','studioRender'].includes(n.type))Object.assign(n.config,{size:128,samples:1,end:2,denoise:false});
  const graph=schema.buildPipelineGraph(p);assert.deepEqual(graph.errors,[]);
  const init=await execution.runPipeline(p);
  for(let i=0;i<2400;i++){
   const s=execution.getActiveRunSnapshot();assert.equal(s.runId,init.runId);
   if(s.pendingValidation)await execution.resumePipelineValidation(init.runId,{requestId:s.pendingValidation.requestId,nodeId:s.pendingValidation.nodeId,decision});
   if(['failed','cancelled','completed','canceled'].includes(s.status)){
    console.log(p.nodes.map(n=>n.type).join(' '),s.status,s.message||'');
    if(s.status==='failed')console.log(s.error,JSON.stringify(s.nodeStates).slice(-950));
    if(decision==='pass')assert.equal(s.status,'completed');else assert.match(s.status,/cancel/);
    return s;
   }
   await sleep(200);
  }
  throw Error('Test timeout');
 }
 if(process.env.HUB_HUMANOIT_TEST){
  const hu=require('../electron/services/humanoit');
  await hu.action('link',process.env.HUB_HUMANOIT_TEST);
  assert((await hu.action('check')).ready);
  const s=await run(make(['humanoitCharacter','meshOutput','studioAssembly','textOutput'],
    [[0,'character',1,'mesh'],[0,'character',2,'actor'],[2,'report',3,'text']]));
  const encoded=JSON.stringify(s);
  assert(encoded.includes('jawOpen')&&encoded.includes('leftThigh'));
  await hu.action('disconnect');
  assert(!(await hu.action('status')).bin);
  return;
 }
 if(process.env.HUB_GEOMETRY_FIXTURE){
  const {source,photos,frameSpan}=await fs.readJson(process.env.HUB_GEOMETRY_FIXTURE);
  const views=photos.map(({file,...v})=>({...v,filePath:file}));
  const graph=make([['meshInput',{filePath:source}],['meshCleanup',{geometry:true,frameSpan,views,project:true,
   target:15000,transfer:true,preset:'plastic'}],'meshOutput'],[[0,'mesh',1],[1,'mesh',2]]);
  const result=await run(graph);
  const encoded=JSON.stringify(result);
  assert(encoded.includes('Geometry')&&encoded.includes('weightedGain')&&encoded.includes('PBR'));
  return;
 }
 const prop=path.join(root,'sample.glb'),actor=path.join(root,'rig.glb');
 function python(code,out){execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','--python-expr',code,'--',out],{windowsHide:true});}
 python("import bpy,sys; bpy.ops.export_scene.gltf(filepath=sys.argv[-1],export_format='GLB',export_cameras=False,export_lights=False)",prop);
 const mesh=['meshInput',{filePath:prop}];
 await run(make([mesh,'meshCleanup','meshOutput'],[[0,'mesh',1],[1,'mesh',2]]));
 await run(make([mesh,'studioFile','fileOutput'],[[0,'mesh',1,'asset'],[1,'file',2]]));
 await run(draft('studio-fall'));
 const spin=draft('model-turntable');spin.nodes[0].config.filePath=prop;await run(spin);
 const scene=await studio({action:'create',name:'Review fixture'});
 await studio({action:'update',revision:1,projectId:scene.id,operations:[{op:'add',type:'box',id:'box'},{op:'add',type:'camera',id:'cam',patch:{position:[0,0,4]}},{op:'scene',patch:{camera:'cam'}}]});
 const movie=draft('studio-shot');movie.nodes[0].config.projectId=scene.id;await run(movie);
 assert.equal((await studio({action:'open',projectId:scene.id})).revision,2);
 await run(movie,'fail');
 python((await fs.readFile('scripts/character-fixture.py','utf8')).replace('bpy.ops.export_scene.gltf',`head=rig.pose.bones['head']
head.rotation_mode='XYZ'
for f in (0,2):
    head.rotation_euler.x=f*.1
    head.keyframe_insert(data_path='rotation_euler',frame=f)
bpy.context.scene.frame_start=0
bpy.context.scene.frame_end=2
bpy.ops.export_scene.gltf`).replace('export_animations=False','export_animations=True'),actor);
 const speech=draft('studio-speech'),audio=path.join(root,'voice.wav');
 execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','sine=frequency=330:duration=1',audio],{windowsHide:true});
 speech.nodes[0].config.filePath=actor;speech.nodes.find(n=>n.type==='audioInput').config.filePath=audio;
 await run(speech);
 await run(make([['meshInput',{filePath:actor}],'characterPreparation','studioAssembly',['bodyMotion',{motion:'walk',end:240,options:{distance:10,steps:18}}],'applyMotion','textOutput'],
  [[0,'mesh',1],[1,'character',2,'actor'],[2,'scene',3],[2,'scene',4],[3,'motion',4],[4,'report',5,'text']]));
 await run(make([['meshInput',{filePath:actor}],'characterPreparation','studioAssembly',['retargetMotion',{sourceId:'actor',objectId:'extra',clip:0,end:2}],'textOutput'],
  [[0,'mesh',1],[1,'character',2,'actor'],[1,'character',2,'extra'],[2,'scene',3],[3,'report',4,'text']]));
 if(home){
  const p=draft('image-to-3d');
  p.nodes[0].config.filePath=process.env.HUB_GENERATION_TEST_IMAGE;
  if(process.env.HUB_TEST_BAKE){
    const imageNode=p.nodes.find(n=>n.type==='imageTo3D');
    Object.assign(imageNode.config,{bake:true,engine:'triposr',resolution:96,mode:'lowVram',isolation:'alpha'});
    if(process.env.HUB_TEST_REFINEMENT){
      imageNode.config.project=true;
      Object.assign(p.nodes.find(n=>n.type==='meshCleanup').config,{target:8000,transfer:true,preset:'ceramic',delight:.35});
    }
  }
  const before=new Set(await fs.readdir(root,{recursive:true}));
  await run(p);
  const outputs=(await fs.readdir(root,{recursive:true})).filter(f=>!before.has(f)&&/outputs[\\/].*\.glb$/i.test(f));
  assert(outputs.length);
  if(process.env.HUB_TEST_BAKE){
   for(const file of outputs.filter(f=>!/^Raw-/i.test(path.basename(f)))){
     await require('../electron/services/studioRefinement').verifyTexture(path.join(root,file));
     if(process.env.HUB_TEST_REFINEMENT){
       const {model}=await require('../electron/services/studioMedia').media(path.join(root,file));
       assert(model.materials[0].normalTexture&&model.materials[0].occlusionTexture);
     }
   }
  }
  python(`import bpy,sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
assert any(o.type=='MESH' and len(o.data.polygons)>0 and max(o.dimensions)>0 for o in bpy.context.scene.objects)`,path.join(root,outputs.at(-1)));
  const images=[];
  for(const w of [36,72]){
   const filePath=path.join(root,w+'.png');
   execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','color=white:s=128x128,drawbox=x='+(64-w/2)+':y=12:w='+w+':h=104:c=blue:t=fill','-frames:v','1',filePath],{windowsHide:true});
   images.push({id:'img'+w,filePath});
  }
  const collection=['collectionInput',{itemType:'image',items:images}];
  await run(make([collection,['batchImageTo3D',{engine:'rounded',resolution:64}],'collectionOutput'],[[0,'collection',1,'images'],[1,'models',2,'collection']]));
  await run(make([collection,'multiView3D','meshOutput'],[[0,'collection',1,'images'],[1,'mesh',2]]));
  const video=path.join(root,'rotation.mp4');
  execFileSync(ffmpegPath,['-v','error','-loop','1','-i',images[0].filePath,'-t','2','-pix_fmt','yuv420p',video],{windowsHide:true});
  await run(make([['videoInput',{filePath:video}],['turntable3D',{count:4}],'meshOutput'],[[0,'video',1],[1,'mesh',2]]));
 }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-graphs-'));try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
