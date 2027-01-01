// Tiny offline fixture. The SAM substitution is confined to this test process.
const fs=require('fs-extra'),path=require('path'),os=require('os'),cp=require('child_process');
const assert=require('node:assert/strict'),resources=require('../electron/services/workerResources');
const delay=require('timers/promises').setTimeout;
const {hash}=require('../electron/services/externalQueue');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const helper=path.resolve('electron/helpers/blender_scene.py');
const options={windowsHide:true,env:resources.env(process.env,2),timeout:30000,stdio:'pipe'};
async function fixture(root,app){
  const file=path.join(root,'fixture.py');
  const src=await fs.readFile('scripts/character-fixture.py','utf8');
  await fs.writeFile(file,src+'\n'+[
    'rig.name="Actor"',
    'other=rig.copy();other.data=rig.data.copy();other.name="Second";other.data.bones["hips"].name="Pelvis2";bpy.context.scene.collection.objects.link(other);other.location.x=3',
    'bpy.ops.mesh.primitive_cube_add(size=.2,location=(.8,0,1.5))',
    'block=bpy.context.object;block.name="Block"',
    'block.shape_key_add(name="Basis"); block.shape_key_add(name="Smile").value=0.25',
    'scene=bpy.context.scene;scene.render.fps=30;scene.unit_settings.scale_length=.5',
    'support=bpy.data.objects.new("Support",None);scene.collection.objects.link(support);support.location.z=.08',
    'for i,x in [(1,.8),(2,1.2),(3,.8)]:',
    '    block.location.x=x;block.keyframe_insert(data_path="location",frame=i)',
    'for i,x in [(1,0),(3,0),(4,.25)]:',
    '    support.location.x=x;support.keyframe_insert(data_path="location",frame=i)',
    '    rig.location.x=x',
    '    rig.keyframe_insert(data_path="location",frame=i)',
    '    wrist=rig.pose.bones["leftHand"]',
    '    wrist.rotation_mode="XYZ"',
    '    wrist.rotation_euler.x=2 if i==4 else 0',
    '    wrist.keyframe_insert(data_path="rotation_euler",frame=i)',
    'bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-2])'
  ].join('\n'));
  await resources.shared.schedule({exclusive:true},()=>cp.execFileSync(app.exe,['-b','-t','2','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',file,'--',path.join(root,'test.blend'),path.join(root,'test.glb')],options));
}
function sample(t){
  const xyz=Array.from({length:70},()=>[0,0,3]);
  xyz[0]=[0,-1.68,3];
  for(const [i,s] of [1,-1].entries()){
    for(const [k,x,z] of [[5,.2,1.5],[7,.5,1.4],[9,.11,1],[11,.11,.54],[13,.11,.08]])xyz[k+i]=[x*s+t,-z,3];
    xyz[i?41:62]=[s*.8+t,-1.4,3];
    xyz[i?18:15]=[s*.11+t,0,2.9];xyz[i?20:17]=[s*.11+t,0,3];
    for(let d=0;d<5;d++)for(let n=0;n<4;n++)xyz[(i?21:42)+4*d+n]=[(.98-.035*n)*s+t,-1.4,3+.018*(d-2)];
  }
  return {score:.93,xyz,xy:xyz.map(([x,y,z])=>[.5+x/z,.5+y/z])};
}
function geometryTest(){
  const {solve}=require('../electron/services/samSolve');
  const cams=[-.5,.5].map(x=>({position:[x,0,0],lookAt:[x,1,0],fov:90,aspect:1}));
  const views=cams.map(c=>Array.from({length:6},(_,i)=>{
    const r=sample(i*.002);
    r.xy=r.xyz.map(([x,y,z])=>[.5+(x-c.position[0])/(2*z),.5+y/(2*z)]);
    return r;
  }));
  views[1][3]={missing:'no person'};
  const {samples,stats}=solve(views,cams,{start:0,baselineMeters:1},24);
  assert.ok(Math.abs(samples[2][33].y-3)<.001);
  assert.ok(stats.filled>0&&stats.contacts>0&&stats.metric);
  assert.equal(stats.missing.length,0);
  assert.equal(solve(views,cams,{start:0,baselineMeters:1,selfCalibrate:true},24).stats.levelSource,'sole plane');
  console.log('Stereo rays, gap, scale and ground passed');
}
async function test(root){
  geometryTest();
  const paths={configRoot:root,projectsRoot:root,runtimesRoot:root,toolsRoot:root,tempRoot:root};
  require('../electron/services/configService').getAppPaths=()=>paths;
  const app=await require('../electron/services/blenderService').discover(paths);
  assert.ok(app);
  await fixture(root,app);
  const blend=path.join(root,'test.blend'),source=path.join(root,'test.glb'),original=await hash(blend);
  const video=path.join(root,'tiny.mp4');
  cp.execFileSync(ffmpegPath,['-threads','1','-filter_threads','1','-f','lavfi','-i','color=size=64x64:rate=24','-frames:v','8','-threads','1',video],options);
  const media=require('../electron/services/mediaCompositionService');
  media.resolveFfprobePath=()=>ffprobePath;media.resolveFfmpegPath=()=>ffmpegPath;
  const sam=require('../electron/services/samRuntime');
  await assert.rejects(sam.setup('link',root,false),/authorization|access/);
  await assert.rejects(sam.linked(),/authorization/);
  sam.linked=async()=>({python:process.execPath});
  sam.setup=async()=>({linked:true});
  const originalSpawn=cp.spawn,requests=[];
  cp.spawn=(exe,args,opt)=>{
    if(exe!==process.execPath||!args.includes('-S'))return originalSpawn(exe,args,opt);
    assert.ok(args.includes('-B')&&args.includes('-I'));
    assert.ok(Number(opt.env.OMP_NUM_THREADS)<=4);
    const spec=fs.readJsonSync(args.at(-1));
    const lines=spec.views.flatMap(v=>v.needed.map(i=>[v.index,i,sample(.01*i)]));
    requests.push(lines.length);
    const file=path.join(opt.cwd,'mock.cjs');
    fs.writeFileSync(file,'for(const item of '+JSON.stringify(lines)+')console.log(JSON.stringify(item))');
    return originalSpawn(exe,[file],opt);
  };
  const {createOperations}=require('../electron/agent/operations.cjs'),actions=require('../electron/services/studioActions');
  const {studio}=require('../electron/services/studioService');
  const pool=resources.scheduler({policy:()=>({threads:4,parallel:1,headroom:{},cooldown:0}),gpus:async()=>[{id:0,total:6144,used:100,reserve:768}]});
  const make=()=>require('../electron/services/renderWorkers').attach({worker:helper,paths:()=>paths,ffmpeg:()=>ffmpegPath,scheduler:pool});
  let jobs=make();actions.setJobs(jobs);
  const {dispatch}=createOperations({studio,blender:actions.blender});
  const blender=args=>dispatch('hub_blender',{...args,detail:'full'});
  const wait=async job=>{
    const r=await require('../electron/services/motionWorkers').wait(job,AbortSignal.timeout(25000));
    assert.equal(r.status,'completed',r.message);return r;
  };
  const inspection=await blender({action:'inspect',filePath:blend});
  while(jobs.busy())await delay(25);
  const status=await blender({action:'status',jobId:inspection.id});
  assert.equal(status.status,'ready',status.message);
  const spec={action:'motionQA',selectionId:status.selection.id,scene:status.selection.scenes[0].name,armature:'Actor',start:1,
    qa:{heightMeters:.9,plane:{point:[0,0,.04],normal:[0,0,1]}}};
  const clean=await wait(await blender({...spec,end:3}));
  assert.equal(clean.artifact.summary.issueCount,0);
  const span={start:1,end:4,object:'Block'};
  const extra=await wait(await blender({...spec,end:4,qa:{...spec.qa,actors:[{actor:'Second',map:{hips:'Pelvis2'}}],
    colliders:['Block'],props:[{...span,kind:'door'}],heading:[0,1,0],stanceFraction:.1,
    contacts:[{...span,role:'hips'},{...span,role:'rightHand'}],references:[{...span,role:'head',position:[1,1,1]},{...span,role:'head',direction:[0,0,-1]},{...span,shape:'Smile',value:1}]}}));
  const detailed=await fs.readJson(extra.filePath);
  assert.equal(detailed.actors.length,2);
  const page=await blender({action:'motionReport',jobId:extra.id,offset:1,limit:2});
  assert.deepEqual(page.items,detailed.issues.slice(1,3));
  assert.equal(page.nextOffset,3);
  assert.equal(detailed.peaks.find(p=>p.metric==='face timing').value,.75);
  for(const key of ['door movement','single frame pop','set penetration','contact drift','seat support','grasp','face timing','gaze reference','motion reference','stance width','travel heading'])assert.ok(detailed.issues.some(i=>i.metric===key),key);
  assert.equal(detailed.fps,30);
  assert.equal(detailed.metersPerUnit,.5);
  assert(detailed.issues.some(x=>x.confidence==='nearest evaluated surface normal'));
  const platform=await wait(await blender({...spec,end:4,qa:{heightMeters:.9,surface:'Support',plants:{left:[[1,4]]},
    intentional:[{start:4,end:4,role:'leftHand',metric:'wrist excursion'}]}}));
  const moving=await fs.readJson(platform.filePath);
  assert(!moving.issues.some(i=>['plant drift','wrist excursion'].includes(i.metric)));
  assert.equal(moving.suppressed,1);
  for(const [z,key] of [[-.1,'floating foot'],[.16,'floor penetration']]){
    const res=await wait(await blender({...spec,end:3,qa:{...spec.qa,plane:{normal:[0,0,1],point:[0,0,z]},plants:{left:[[1,3]]}}}));
    assert(res.artifact.summary.issues.some(i=>i.metric===key),key);
  }
  const faulty=await wait(await dispatch('hub_studio_action',{...spec,end:4}));
  const report=await fs.readJson(faulty.filePath);
  assert.equal(clean.artifact.summary.status,'incomplete',JSON.stringify(clean.artifact.summary));
  assert.ok(report.issues.some(r=>r.metric==='plant drift'&&r.frame===4));
  assert.ok(report.issues.some(r=>r.metric==='wrist excursion'&&r.frame===4));
  assert.equal(await hash(blend),original);
  console.log('Evaluated Blender QA',clean.artifact.summary.status,report.issues.filter(x=>x.role.startsWith('left')).map(x=>[x.metric,x.value]));
  const scene=await studio({action:'create',name:'Synthetic'});
  const updated=await studio({action:'update',projectId:scene.id,revision:scene.revision,operations:[{op:'add',type:'skeleton',id:'a',patch:{source,clip:-1}}]});
  const linked=await require('../electron/services/performanceService').action({action:'link',projectId:scene.id,revision:updated.revision,filePath:video});
  const base={projectId:scene.id,revision:linked.revision,objectId:'a'};
  const submit=(id,smoothing)=>dispatch('hub_performance_view',{...base,action:'body',backend:'sam',requestId:id,frame:0,end:3,body:{motion:'capture',smoothing}});
  const first=await wait(await submit('test',.2));
  assert.equal((await submit('test',.2)).id,first.id);
  const planId=first.planId;
  await jobs.shutdown();jobs=make();actions.setJobs(jobs);
  const draft=await dispatch('hub_performance_view',{...base,action:'draft',planId,limit:2});
  assert.equal(draft.total,4);
  assert.equal(draft.plan.keys.length,2);
  assert.ok(draft.diagnostics.mappedFingerJoints>=20);
  await dispatch('hub_performance_view',{...base,action:'check',planId});
  const cache=path.join(root,'motion-jobs','observations',draft.diagnostics.sam.keys[0]);
  await fs.writeFile(path.join(cache,'000002.json'),'corrupt');
  await fs.writeFile(path.join(cache,'000002.json.part'),'junk');
  await wait(await submit('repair',.5));
  const reused=await wait(await submit('resolve',.1));
  assert.deepEqual(requests,[4,1]);assert.equal(reused.artifact.summary.reused,4);
  const applied=await dispatch('hub_performance_edit',{...base,action:'direct',planId});
  assert.equal(applied.revision,base.revision+1);
  await assert.rejects(dispatch('hub_performance_view',{...base,action:'draft',planId}));
  const ref=path.join(root,'ref.json');
  await fs.writeJson(ref,{projectId:base.projectId,revision:applied.revision});
  async function pipeline(type,config){
    return require('../electron/services/studioGraph').execute({node:{type,label:'Tiny',config},dir:path.join(root,'artifacts'),
      input:k=>k==='scene'?{filePath:ref}:k==='video'?{filePath:video}:undefined,signal:AbortSignal.timeout(20000)});
  }
  const out=await pipeline('motionCapture3D',{backend:'sam',objectId:'a',mode:'body',start:0,end:3});
  assert.equal((await fs.readJson(out.outputs.motion.filePath)).plan.keys.length,4);
  const qaOut=await pipeline('blenderMotionQA',{trusted:true,filePath:blend,scene:spec.scene,armature:spec.armature,start:1,end:4,options:spec.qa});
  assert.equal((await fs.readJson(qaOut.outputs.file.filePath)).issueCount,report.issueCount);
  assert.equal(await hash(blend),original);
  console.log('Both pipeline outputs verified');
  console.log('Mock inference, mapped draft, restart, recovery, observation reuse, check, direct and stale revision passed',requests);
  await jobs.shutdown();
}
module.exports={fixture};
if(require.main===module)(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-motion-'));
  try{await test(root);}finally{await fs.remove(root);}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
