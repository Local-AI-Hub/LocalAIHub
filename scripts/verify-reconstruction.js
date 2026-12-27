const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
async function test(root){
  const paths={configRoot:root,projectsRoot:root,toolsRoot:root,runtimesRoot:root,tempRoot:root};
  require('../electron/services/configService').getAppPaths=()=>paths;
  if(process.env.HUB_GENERATION_TEST_HOME){paths.toolsRoot=path.join(process.env.HUB_GENERATION_TEST_HOME,"tools");paths.cacheRoot=path.join(process.env.HUB_GENERATION_TEST_HOME,"cache");}
  const app=await require('../electron/services/blenderService').discover(paths);
  assert(app);
  const jobs=require('../electron/services/blenderRender').create({paths:()=>paths,worker:path.resolve('electron/helpers/blender_scene.py')});
  const actions=require('../electron/services/studioActions');
  actions.setJobs(jobs);
  const {studio}=require('../electron/services/studioService');
  const {dispatch:handle}=require('../electron/agent/operations.cjs').createOperations({studio,blender:actions.blender});
  const descriptorPath=path.join(root,'agent-connection.json');
  const bridge=require('../electron/agent/bridge.cjs').createBridge({dispatch:handle,descriptorPath,sanitizeError:e=>e.message});
  await bridge.start();
  const client=require('node:child_process').spawn(process.execPath,[require.resolve('../electron/agent/server.cjs')],{
    windowsHide:true,env:{...process.env,LOCALAIHUB_AGENT_CONNECTION:descriptorPath}
  });
  try{
    const lines=require('node:readline').createInterface({input:client.stdout})[Symbol.asyncIterator]();
    let id=0;
    async function rpc(method,params){
      client.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
      const reply=JSON.parse((await lines.next()).value);
      assert.equal(reply.id,id);
      if(reply.error)throw Error(reply.error.message);
      if(reply.result.isError)throw Error(reply.result.content[0].text);
      return reply.result;
    }
    await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'reconstruction-test',version:'1'}});
    client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const dispatch=async(name,args)=>(await rpc('tools/call',{name,arguments:args})).structuredContent.result;
    await roundTrip(dispatch);
  }finally{client.kill();await bridge.stop();}
  async function roundTrip(dispatch){
  let scene=await dispatch('hub_studio_edit',{action:'create',name:'Reconstruction QA'});
  const stage=await dispatch('hub_studio_edit',{action:'create',name:'Stage bridge QA'});
  const production=async p=>{
    const r=await dispatch('hub_studio_action',{action:'production',projectId:stage.id,revision:stage.revision,production:p});
    if(r.revision)stage.revision=r.revision;
    return r;
  };
  const table=await production({task:'table'});
  assert.equal(table.added.length,6);
  await production({task:'camera',target:table.added[0],height:.5,travel:1});
  await production({task:'save',name:'Snapshot'});
  assert.equal((await production({task:'list'})).rows.length,1);
  const action=args=>dispatch('hub_studio_generation',args);
  async function run(options,fail=false){
    let job=await action(options);
    while(['running','publishing','canceling'].includes(job.status)){
      await new Promise(resolve=>setTimeout(resolve,200));
      job=await action({action:'status',jobId:job.id});
    }
    console.log(options.action,options.skeleton?.type||options.reconstruction?.engine||'',job.status,job.message,JSON.stringify(job.benchmark||job.mesh||job.rig?.warnings||{}));
    assert.equal(job.status,fail?'failed':'completed');
    if(job.filePath){
      scene=await action({action:'import',projectId:scene.id,revision:scene.revision,jobId:job.id,acceptWarnings:true});
      assert(!scene.missing.length);
      if(job.rig){
        const id=scene.objects.at(-1).id;
        const rig=await dispatch('hub_studio_action',{action:'rig',objectId:id,projectId:scene.id,frame:0});
        assert.equal(rig.bones.length,job.rig.joints);
      }
    }
    return job;
  }
  if(process.argv.includes('--human-only'))return require('./verify-human')({root,run,action,dispatch,blender:app.exe,current:()=>scene});
  const filePath=path.join(root,'a.glb'),script=path.join(root,'fixture.py');
  await fs.writeFile(script,`import bpy,bmesh,sys
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
def limb(a,b,r):
    a,b=Vector(a),Vector(b)
    bpy.ops.mesh.primitive_cylinder_add(radius=r,depth=(a-b).length,location=(a+b)/2)
    bpy.context.object.rotation_euler=(b-a).to_track_quat('Z','Y').to_euler()
limb((0,0,.86),(0,0,1.62),.19)
limb((0,0,1.6),(0,0,2),.12)
for s in [-1,1]:
    limb((s*.12,0,0),(s*.12,0,1),.078)
    limb((s*.12,0,1.56),(s*.77,0,1.08),.065)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.join()
obj=bpy.context.object
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
obj.data.remesh_voxel_size=.028
bpy.ops.object.voxel_remesh()
bpy.ops.export_scene.gltf(filepath=sys.argv[-1],export_format='GLB')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add()
bm=bmesh.new()
bm.from_mesh(bpy.context.object.data)
bm.faces.remove(next(iter(bm.faces)))
bm.to_mesh(bpy.context.object.data)
bpy.ops.export_scene.gltf(filepath=sys.argv[-1]+'.glb',export_format='GLB')
bpy.ops.wm.read_factory_settings(use_empty=True)
for i in range(3):
    bpy.ops.mesh.primitive_cube_add(size=.8,location=(0,0,i))
bpy.ops.export_scene.gltf(filepath=sys.argv[-1]+'machine.glb',export_format='GLB')
bpy.ops.wm.read_factory_settings(use_empty=True)
limb((0,-.6,.65),(0,.6,.65),.2)
limb((0,-.5,.65),(0,-.85,1),.12)
limb((0,.55,.65),(0,.92,.65),.045)
for x in [-.14,.14]:
    for y in [-.48,.48]:limb((x,y,0),(x,y,.65),.065)
bpy.ops.export_scene.gltf(filepath=sys.argv[-1]+'animal.glb',export_format='GLB')
`);
  execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',script,'--',filePath],{windowsHide:true});
  const before=await fs.readFile(filePath);
  const avatar=await run({action:'avatar',name:'Modular QA',avatar:{hair:'buns'},character:{outfit:'short',top:'#ff0000',roughness:.34}});
  assert.equal(avatar.rig.joints,16);
  assert(avatar.profile.faceControls.jawOpen&&avatar.profile.faceControls.eyeBlinkLeft);
  const top=avatar.avatar.materials.indexOf('top');
  assert(top>=0);
  const generated=await fs.readJson(avatar.filePath);
  assert.deepEqual(generated.materials[top].pbrMetallicRoughness.baseColorFactor,[1,0,0,1]);
  assert(Math.abs(generated.materials[top].pbrMetallicRoughness.roughnessFactor-.34)<.001);
  assert.deepEqual(generated.meshes.flatMap(m=>m.weights||[]),[0,0,0,0,0]);
  const variants=[{name:'Blue',colors:{[top]:'#0000ff'},appearance:{jawOpen:.25}}];
  const variant=await run({action:'packageCharacter',projectId:scene.id,revision:scene.revision,objectId:scene.objects.at(-1).id,avatar:{variants,look:'Blue'}});
  const copy=path.join(root,'portable.gltf');
  await fs.copy(variant.filePath,copy);
  const corrupt=await fs.readJson(copy);
  corrupt.extras.localAIHubCharacter.look='Deleted';
  const broken=path.join(root,'broken.gltf');
  await fs.writeJson(broken,corrupt);
  await run({action:'openPackage',filePath:broken},true);
  const opened=await run({action:'openPackage',filePath:copy});
  assert.equal(opened.filePath,copy);
  const actor={objectId:scene.objects.at(-1).id,projectId:scene.id,revision:scene.revision};
  const expression=await dispatch('hub_facial_animation',{...actor,action:'expression',frame:0,end:12,weights:{jawOpen:.8,eyeBlinkLeft:1}});
  assert.equal(expression.plan.keys[0].weights.eyeBlinkLeft,1);
  const restored=await run({action:'packageCharacter',filePath:copy});
  assert.equal(scene.objects.at(-1).rig.appearance.jawOpen,.25);
  assert.deepEqual((await fs.readJson(restored.filePath)).materials[top].pbrMetallicRoughness.baseColorFactor,[0,0,1,1]);
  assert.equal((await action({action:'packages'})).packages.length,3);
  const reset=await run({action:'packageCharacter',filePath:copy,avatar:{look:''}});
  assert.deepEqual((await fs.readJson(reset.filePath)).materials[top].pbrMetallicRoughness.baseColorFactor,avatar.avatar.baseColors[top]);
  assert.equal(reset.profile.appearance.jawOpen,undefined);
  await run({action:'packageCharacter',filePath:copy,avatar:{look:'unknown'}},true);
  await run({action:'packageCharacter',filePath:copy,avatar:{faceControls:{jawOpen:'missing'}}},true);
  const garment=path.join(root,'tunic.glb');
  const inspect=path.join(root,'inspect.py');
  await fs.writeFile(inspect,`import bpy,sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-2])
body=next(o for o in bpy.context.scene.objects if o.name=='Tunic')
rig=body.find_armature()
assert len(rig.data.bones)==16
mouth=next(o for o in bpy.context.scene.objects if o.name=='Mouth')
key=mouth.data.shape_keys.key_blocks['jawOpen']
assert abs(key.value-.25)<.001
for name in ['mouthSmileLeft','mouthSmileRight']:
    smile=mouth.data.shape_keys.key_blocks[name]
    assert min(a.co.z-b.co.z for a,b in zip(smile.data,mouth.data.vertices))>-.0001
assert max((a.co-b.co).length for a,b in zip(key.data,mouth.data.vertices))>.02
if sys.argv[-1]=='verify':
    cloth=next(o for o in bpy.context.scene.objects if o.name=='Jacket')
    assert cloth.find_armature()==rig
    assert all(abs(sum(g.weight for g in v.groups)-1)<.001 for v in cloth.data.vertices)
    def points():
        bpy.context.view_layer.update()
        obj=cloth.evaluated_get(bpy.context.evaluated_depsgraph_get())
        return [obj.matrix_world@v.co for v in obj.data.vertices]
    start=points()
    rig.pose.bones['spine'].rotation_mode='XYZ'
    rig.pose.bones['spine'].rotation_euler.x=.4
    assert max((a-b).length for a,b in zip(start,points()))>.05
else:
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    body.modifiers.clear()
    body.parent=None
    body.vertex_groups.clear()
    body.name='Jacket'
    for v in body.data.vertices:
        v.co.x*=1.035
        v.co.y*=1.035
    bpy.ops.export_scene.gltf(filepath=sys.argv[-1],use_selection=True,export_animations=False)
`);
  const inspectCopy=(input,target)=>execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',inspect,'--',input,target],{windowsHide:true});
  inspectCopy(copy,garment);
  const jacket=await run({action:'packageCharacter',filePath:copy,avatar:{garment}});
  assert(jacket.rig.passed);
  const original=await run({action:'packageCharacter',filePath:jacket.filePath,avatar:{look:''}});
  assert.deepEqual((await fs.readJson(original.filePath)).meshes.flatMap(m=>m.weights||[]),[0,0,0,0,0]);
  inspectCopy(jacket.filePath,'verify');
  const dress=await run({action:'packageCharacter',filePath:avatar.filePath,avatar:{garment:filePath+'.glb'}});
  assert(dress.avatar.garments&&dress.avatar.maxDistance>.15&&!dress.rig.passed);
  assert(!(await run({action:'openPackage',filePath:dress.filePath})).rig.passed);
  const analysis=await run({action:'analyze',filePath});
  assert.equal(analysis.rig.pose,'A');assert(analysis.rig.marks.elbowZ>analysis.rig.marks.wristZ);
  for(const marks of [{wristZ:-1.5},{elbowZ:1,wristZ:1.9},{armDepth:1}]){
    const bad=await run({action:'fit',filePath,marks},true);
    assert(!bad.message.includes('dependencies'));
  }
  const fit=await run({action:'fit',filePath,pose:'A',marks:analysis.rig.marks});assert.equal(fit.rig.joints,15);
  const imported=await run({action:'packageCharacter',filePath:fit.filePath});
  assert.equal(imported.rig.joints,15);
  const clean=await run({action:'cleanup',filePath:filePath+'.glb',repair:{holes:8,smoothing:1,uv:true}});
  assert(clean.mesh.holesFilled&&clean.mesh.uvLayers&&clean.mesh.nonManifold===0);
  for(const type of ['chain','quadruped','creature','mechanical','custom']){
    const skeleton={type,segments:3};
    if(type==='custom'){
      skeleton.bones=[{name:'Base',head:[.5,.5,0],tail:[.5,.5,.55]},{name:'Top',parent:'Base',head:[.5,.5,.55],tail:[.5,.5,1]}];
      skeleton.weights=[{bone:'Top',center:[.5,.5,.9],radius:.3,strength:1}];
    }
    const mesh=type==='mechanical'?filePath+'machine.glb':['quadruped','creature'].includes(type)?filePath+'animal.glb':filePath;
    const output=await run({action:'skeleton',filePath:mesh,skeleton});
    if(type==='mechanical')assert(output.rig.passed);
    assert(output.rig.samples.length);
    assert.equal(output.rig.unweighted,0);
    assert.equal(Object.keys(output.rig.deformations).length,output.rig.joints);
    if(type==='custom')assert.equal(output.rig.corrections,1);
  }
  await run({action:'skeleton',filePath,skeleton:{type:'custom',bones:[]}},true);
  assert(before.equals(await fs.readFile(filePath)));
  if(!process.env.HUB_GENERATION_TEST_HOME)return;
  await require('./verify-human')({root,run,action,dispatch,blender:app.exe,current:()=>scene});
  const ffmpeg=require('ffmpeg-ffprobe-static').ffmpegPath;
  const images=['front','side'].map(n=>path.join(root,n+'.png'));
  const video=path.join(root,'spin.mp4');
  for(const [i,out] of [...images,video].entries()){
    const w=i===1?60:104;
    execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','color=white:s=192x192:d=2','-vf',
      'drawbox=x='+(96-w/2)+':y=42:w='+w+':h=132:c=blue:t=fill,drawbox=x=76:y=18:w=40:h=42:c=red:t=fill',
      ...(i===2?[]:['-frames:v','1']),out],{windowsHide:true});
  }
  const blank=path.join(root,'blank.png');
  execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','color=white@0:s=128x128,format=rgba','-frames:v','1',blank]);
  const empty=await run({action:'generate',filePath:blank,environment:'triposr'},true);
  assert.match(empty.message,/^No clear subject.*transparent images$/);
  if(process.env.HUB_SEGMENT_IMAGE)await run({action:'generate',filePath:process.env.HUB_SEGMENT_IMAGE,environment:'triposr',resolution:64,reconstruction:{engine:'rounded',isolation:'subject'}});
  for(const engine of ['rounded','relief','hull','triposr','video']){
    const turn=engine==='video';
    const r=await run({action:turn?'turntable':'generate',filePath:turn?(process.env.HUB_TURN_VIDEO||video):images[0],resolution:96,
      environment:process.env.HUB_TEST_ENV||'triposr',reconstruction:{engine:turn?'hull':engine,images,count:4,duration:2}});
    assert(r.mesh.faces&&await fs.pathExists(r.cutoutPath));
  }
  }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'mesh-'));try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
