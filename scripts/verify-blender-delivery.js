const fs=require('fs-extra'),path=require('path'),os=require('os'),cp=require('child_process');
const assert=require('node:assert/strict'),resources=require('../electron/services/workerResources');
const {hash}=require('../electron/services/externalQueue');
async function test(root){
 const paths={configRoot:root,projectsRoot:root,runtimesRoot:root,toolsRoot:root,tempRoot:root};
 require('../electron/services/configService').getAppPaths=()=>paths;
 require('../electron/services/configService').ensureStorage=async()=>{};
 const schema=require('../electron/shared/pipelineSchema.cjs');
 require('../electron/services/configService').readConfig=async()=>({});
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
 let execution;
 try{execution=require('../electron/services/pipelineExecutionService');}finally{Module._load=load;}
 const app=await require('../electron/services/blenderService').discover(paths);
 const file=path.join(root,'fixture.blend');
 function launch(script,...args){
  const r=cp.spawnSync(app.exe,['-b','-t','2','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',path.resolve('scripts',script),'--',...args],{windowsHide:true,env:resources.env(process.env,2),timeout:25000,encoding:'utf8'});
  assert.equal(r.status,0,r.stdout+r.stderr);
  if(script==='soft-review.py')console.log(r.stdout.split('\n').filter(x=>x.startsWith('Relocated')).join('\n'));
 }
 await resources.shared.schedule({exclusive:true},()=>launch('soft-fixture.py',file));
 const original=await hash(file);
 const stage=require('../electron/services/studioActions');
 const pool=resources.scheduler({policy:()=>({threads:2,parallel:1,headroom:{},cooldown:1})});
 const jobs=require('../electron/services/renderWorkers').attach({worker:path.resolve('electron/helpers/blender_scene.py'),paths:()=>paths,scheduler:pool});
 stage.setJobs(jobs);

 const store=require('../electron/services/pipelineOutputStoreService');
 const service=require('../electron/services/pipelineArtifactService');
 async function bake(type,filePath,target,options,copies){
   const source=schema.createNode(type,{config:{filePath,trusted:true,target,options,scene:'Scene',start:2,end:8}});
   const outputs=Array.from({length:copies},()=>schema.createNode('fileOutput',{config:{title:'File Result'}}));
   const pipeline=schema.createEmptyPipeline({name:'Delivery QA',nodes:[source,...outputs],
     edges:outputs.map(n=>schema.createEdge(source.id,'file',n.id,'file'))});
   assert.deepEqual(schema.buildPipelineGraph(pipeline).errors,[]);
   const init=await execution.runPipeline(pipeline);
   for(let i=0;i<600;i++){
     const snapshot=execution.getActiveRunSnapshot();
     assert.equal(snapshot.runId,init.runId);
     if(snapshot.status==='completed'){
       assert.equal(snapshot.terminalResults.length,copies);
       for(const r of snapshot.terminalResults){
         assert.ok(outputs.some(n=>n.id===r.nodeId));
         const outputsDir=path.join(root,'pipeline-runs',init.runId,'outputs');
         assert.equal(path.dirname(r.directoryPath),outputsDir);
         assert.equal(r.destinationPath,r.directoryPath);
         assert.equal(r.filePath,path.join(r.directoryPath,'scene.blend'));
         assert.equal(r.manifestPath,path.join(r.directoryPath,'manifest.json'));
         assert.equal(r.artifact.outputNodeId,r.nodeId);
         const files=r.artifact.blenderBake.files;
         assert.deepEqual((await fs.readdir(r.directoryPath)).sort(),Object.keys(files).sort());
         assert.deepEqual(r.supportingPaths.slice().sort(),Object.keys(files).filter(n=>n!=='scene.blend').map(n=>path.join(r.directoryPath,n)).sort());
         for(const [n,h] of Object.entries(files))assert.equal(await hash(path.join(r.directoryPath,n)),h);
       }
       return snapshot.terminalResults;
     }
     assert.ok(!['failed','cancelled','canceled'].includes(snapshot.status),snapshot.error||snapshot.message);
     await require('timers/promises').setTimeout(100);
   }
   throw Error('Pipeline timeout');
 }
 const [first]=await bake('clothBake',file,'Sheet',{colliders:['Support']},1);
 const [second,third]=await bake('hairBake',first.filePath,'Locks',{rig:'Performer',head:'Crown',colliders:['Sheet'],twoSided:['Sheet']},2);
 const cloth=first.artifact,hair=second.artifact;
 const outputsDir=path.dirname(second.directoryPath),artifactsDir=path.join(path.dirname(outputsDir),'artifacts');
 const directories={outputsDir,artifactsDir};
 const deliver=artifact=>service.copyArtifactToOutput(artifact,directories,{title:'File Result'});
 assert.equal(hair.blenderBake.files['layer0.pc2'],cloth.blenderBake.files['motion.pc2']);
 assert.equal(new Set([first.directoryPath,second.directoryPath,third.directoryPath]).size,3);
 const plain=await deliver(await service.buildFileArtifact(file,{kind:'file'}));
 assert.equal(await hash(plain.filePath),original);
 assert.ok(!plain.supportingPaths?.length);
 const list=()=>store.listPipelineOutputs();
 const records=await list();
 const {dispatch}=require('../electron/agent/operations.cjs').createOperations({
   listOutputs:(runId,outputId)=>store.listPipelineOutputs({runId,outputId})});
 const reported=await dispatch('hub_outputs',{runId:hair.runId});
 assert.deepEqual(reported.find(x=>x.outputPath===second.directoryPath).supportingPaths,second.supportingPaths);
 assert.equal(records.length,4);
 for(const r of [first,second,third]){
   const entry=records.find(e=>e.outputPath===r.directoryPath);
   assert.ok(entry?.isDirectory);
   assert.deepEqual(entry.supportingPaths,r.supportingPaths);
   assert.equal(entry.manifestPath,r.manifestPath);
   assert.equal(entry.filePath,r.filePath);
 }
 console.log('Delivered and rediscovered',records.map(x=>x.fileName));
 const before=await fs.readdir(outputsDir);
 for(const name of ['motion.pc2','layer0.pc2','manifest.json','scene.blend']){
   const f=path.join(path.dirname(hair.filePath),name);
   const bytes=await fs.readFile(f);
   await fs.unlink(f);
   await assert.rejects(deliver(hair),/Blender bundle/);
   const broken=Buffer.from(bytes);
   broken[broken.length-1]^=1;
   await fs.writeFile(f,broken);
   await assert.rejects(deliver(hair),/Blender bundle/);
   await fs.writeFile(f,bytes);
 }
 // Simulate a damaged input layer already present when the worker recorded its hashes.
 const folder=path.dirname(hair.filePath);
 const layer=path.join(folder,'layer0.pc2'),manifest=path.join(folder,'manifest.json');
 const originalLayer=await fs.readFile(layer),originalManifest=await fs.readFile(manifest);
 const forged=JSON.parse(JSON.stringify(hair)),data=JSON.parse(originalManifest);
 const bad=Buffer.from(originalLayer);
 bad.writeInt32LE(0,28);
 await fs.writeFile(layer,bad);
 data.layers['layer0.pc2']=forged.blenderBake.files['layer0.pc2']=await hash(layer);
 await fs.writeJson(manifest,data);
 forged.blenderBake.files['manifest.json']=await hash(manifest);
 await assert.rejects(deliver(forged),/layer0.pc2/);
 await fs.writeFile(layer,originalLayer);
 data.cache='//../motion.pc2';
 await fs.writeJson(manifest,data);
 forged.blenderBake.files['manifest.json']=await hash(manifest);
 await assert.rejects(deliver(forged),/manifest.json/);
 await fs.writeFile(manifest,originalManifest);
 const unsafe=JSON.parse(JSON.stringify(hair));
 unsafe.blenderBake.files['../escape.pc2']='0'.repeat(64);
 await assert.rejects(deliver(unsafe),/Blender bundle/);
 assert.deepEqual(await fs.readdir(outputsDir),before);
 assert.ok(!(await fs.readdir(artifactsDir)).some(n=>n.startsWith('bake-')));
 await assert.rejects(store._test.buildPipelineOutputDeletionSet(third.filePath,outputsDir),/complete Blender/);
 await fs.appendFile(path.join(third.directoryPath,'layer0.pc2'),'!');
 assert.equal((await list()).length,3);
 await store.deletePipelineOutput(third.directoryPath,{deleteMode:'permanent',includeIntermediates:false});
 assert.ok(!await fs.pathExists(third.directoryPath));
 console.log('Missing and corrupt files, traversal, cleanup and deletion isolation passed');
 const collection=await service.copyArtifactToOutput(service.createArtifactCollection([cloth,hair],{itemKind:'file'}),
   directories,{title:'Bundles'});
 assert.equal(collection.items.length,2);
 for(const {artifact} of collection.items){
   assert.ok(artifact.filePath.startsWith(collection.directoryPath+path.sep));
   for(const [n,h] of Object.entries(artifact.blenderBake.files))assert.equal(await hash(path.join(artifact.directoryPath,n)),h);
 }
 await fs.rename(collection.directoryPath,path.join(root,'offline-collection'));
 await jobs.shutdown();
 await fs.rename(path.join(root,'physics'),path.join(root,'offline'));
 assert.equal(await hash(file),original);
 await fs.rename(file,file+'.offline');
 const moved=[];
 for(const r of [first,second]){
   const dest=path.join(root,'moved-'+r.artifact.blenderBake.engine);
   await fs.rename(r.directoryPath,dest);
   assert.ok(!await fs.pathExists(r.filePath));
   moved.push(dest);
 }
 for(const a of [cloth,hair])assert.ok(!await fs.pathExists(a.filePath));
 for(const dest of moved)await pool.schedule({exclusive:true},()=>launch('soft-review.py',dest));
}
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-delivery-'));
 try{await test(root);}finally{await fs.remove(root);}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
