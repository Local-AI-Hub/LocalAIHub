const path=require('path'),fs=require('fs-extra'),assert=require('node:assert/strict');
const {execFileSync}=require('child_process');
async function test(root){
  const paths={configRoot:root,runtimesRoot:root,projectsRoot:root,toolsRoot:path.join(root,'tools'),cacheRoot:path.join(root,'cache')};
  if(process.env.HUB_GENERATION_TEST_HOME){
    paths.toolsRoot=path.join(process.env.HUB_GENERATION_TEST_HOME,'tools');
    paths.cacheRoot=path.join(process.env.HUB_GENERATION_TEST_HOME,'cache');
  }
  require('../electron/services/configService').getAppPaths=()=>paths;
  const action=args=>require('../electron/agent/operations.cjs').createOperations({studio}).dispatch('hub_studio_generation',args);
  const {studio}=require('../electron/services/studioService');
  const scene=await studio({action:'create',name:'Props'});
  const blender=await require('../electron/services/blenderService').discover(paths);
  async function wait(job){
    while(['running','publishing','canceling'].includes(job.status)){
      await new Promise(r=>setTimeout(r,250));
      job=await action({action:'status',jobId:job.id});
    }
    console.log(job.action,job.status,job.message,job.elapsedSeconds,job.rig?.height,job.rig?.warnings);
    return job;
  }
  const source=path.join(root,'cube.glb');
  execFileSync(blender.exe,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','--python-expr',
    'import bpy; bpy.ops.export_scene.gltf(filepath='+JSON.stringify(source)+',export_format="GLB",export_cameras=False,export_lights=False)'],{windowsHide:true});
  const before=await fs.readFile(source);
  const job=await action({action:'cleanup',filePath:source,material:'solid',largest:true});
  await assert.rejects(action({action:'cleanup',filePath:source}),/current/);
  assert.equal((await wait(job)).status,'completed');
  assert(before.equals(await fs.readFile(source)));
  await assert.rejects(action({action:'import',jobId:job.id,projectId:scene.id,revision:2}),/changed|Reload/);
  const added=await action({action:'import',jobId:job.id,projectId:scene.id,revision:scene.revision});
  assert.equal(added.objects.length,1);
  assert.deepEqual(added.missing,[]);
  const cancel=await action({action:'cleanup',filePath:source});
  await action({action:'cancel',jobId:cancel.id});
  assert.equal((await wait(cancel)).status,'canceled');
  assert.equal((await action({action:'status',jobId:job.id})).status,'completed');
  await assert.rejects(action({action:'cancel',jobId:job.id}),/running/);
  const saved=await action({action:'saveCharacter',name:'Fixture',character:{height:.63,muscle:.7,top:'#5511bb',outfit:'short'}});
  assert.deepEqual((await action({action:'characters'})).templates,[saved]);
  await assert.rejects(action({action:'saveCharacter',name:'Bad',character:{height:2}}),/sliders/);
  let revision=added.revision,count=added.objects.length;
  async function character(args){
    const j=await wait(await action(args));
    assert.equal(j.status,'completed',j.message);
    if(args.action==='analyze')return j.rig;
    const request={action:'import',jobId:j.id,projectId:scene.id,revision};
    if(!j.rig.passed)await assert.rejects(action(request),/warnings/);
    const next=await action({...request,acceptWarnings:true});
    revision=next.revision;
    assert.equal(next.objects.length,++count);
    assert.equal(next.objects.at(-1).type,'skeleton');
    if(args.action==='imageRig')assert(await fs.pathExists(j.unriggedPath));
    assert(next.objects.at(-1).rig.map.leftHand!=null);
    return j.rig;
  }
  if(process.env.HUB_TEST_MPFB){
    const info=await action({action:'discover'});
    console.log(info);
    assert(info.mpfb);
    assert((await require('../electron/services/blenderService').check(blender)).version.startsWith(info.mpfb.blender+'.'));
    const rig=await character({action:'character',character:saved.character});
    assert.equal(rig.joints,52);
    const generated=await action({action:'status'});
    const packed=await character({action:'packageCharacter',filePath:generated.filePath,name:'Template copy'});
    assert.equal(packed.joints,52);
    assert.equal(rig.outfit,'short');
    assert(rig.passed&&rig.materials.length===4);
    const other=await character({action:'character',character:{height:.32,outfit:'long'}});
    assert(other.passed&&other.materials.length===4&&Math.abs(other.height-rig.height)>.01);
  }
  if(process.env.HUB_TEST_BIPED){
    const filePath=process.env.HUB_TEST_BIPED;
    const analysis=await character({action:'analyze',filePath});
    assert(analysis.after.crossings>0&&analysis.front.length>0);
    assert.equal((await character({action:'fit',filePath,marks:analysis.marks})).passed,false);
    assert.equal((await wait(await action({action:'fit',filePath,gap:.016}))).status,'failed');
    const fixed=await character({action:'fit',filePath,gap:.016,confirmRepair:true});
    assert.equal(fixed.after.crossings,0);
    assert(fixed.passed);
  }
  if(process.env.HUB_TEST_IMAGE_RIG){
    const rig=await character({action:'imageRig',environment:'forge',filePath:process.env.HUB_TEST_IMAGE_RIG,resolution:96});
    assert(rig.after.crossings>0);
  }
  if(process.env.HUB_GENERATION_TEST_IMAGE){
    const state=await action({action:'discover'});
    console.log(state);
    assert(state.modelReady&&state.blenderReady);
    const generated=await wait(await action({action:'generate',environment:state.environments[0].id,mode:'lowVram',resolution:96,ratio:.6,filePath:process.env.HUB_GENERATION_TEST_IMAGE}));
    assert.equal(generated.status,'completed');
    assert(generated.mesh.faces<generated.mesh.before);
    const result=await action({action:'import',jobId:generated.id,projectId:scene.id,revision});
    assert.equal(result.objects.length,count+1);
    assert.deepEqual(result.missing,[]);

  }
}
(async()=>{const dir=await fs.mkdtemp(path.join(require('os').tmpdir(),'studio-props-'));try{await test(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e);process.exitCode=1;});
