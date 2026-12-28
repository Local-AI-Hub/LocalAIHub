const fs=require('fs-extra'),path=require('path'),assert=require('assert/strict'),os=require('os');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
async function test(root){
 const paths={configRoot:root,projectsRoot:root,toolsRoot:root,runtimesRoot:root,tempRoot:root};
 require('../electron/services/configService').getAppPaths=()=>paths;
 if(process.env.BLENDER_EXE)require('../electron/services/blenderService').discover=async()=>({exe:process.env.BLENDER_EXE});
 const jobs=require('../electron/services/blenderRender').create({paths:()=>paths,worker:path.resolve('electron/helpers/blender_scene.py'),ffmpeg:()=>ffmpegPath});
 require('../electron/services/studioActions').setJobs(jobs);
 const editor=require('../electron/services/editorProjectService');
 Object.assign(editor,editor.createEditorProjectService(()=>paths));
 const video=await editor.create({type:'sceneEditor'});
 const {studio}=require('../electron/services/studioService');
 const {dispatch}=require('../electron/agent/operations.cjs').createOperations({studio});
 let s=await studio({action:'create',name:'Stage QA'});
 async function call(task,p={}){
  const args={entryId:video.id,projectId:s.id,revision:s.revision,action:'production',production:{task,...p}};
  require('../electron/agent/contracts.cjs').validateArguments('hub_studio_action',args);
  const r=await dispatch('hub_studio_action',args);
  s=await studio({action:'open',projectId:s.id});return r;
 }
 // A blocker only crosses the default line of sight at the quarter mark.
 const add=(id,type,position,extra={})=>({op:'add',id,type,patch:{position,...extra}});
 const blocked=require('../electron/shared/studio.cjs').apply(s,[
  add('target','sphere',[0,0,1]),
  add('wall','box',[4,-1.6,1],{scale:[.5,.2,2],tracks:{position:[[0,[4,-1.6,1]],[6,[.45,-1.6,1]],[12,[4,-1.6,1]]]}})
 ]);
 const camera=avoid=>require('../electron/services/studioStage').plan(blocked,{task:'camera',target:'target',duration:24,avoid}).find(op=>op.type==='camera').patch;
 assert(camera(false).position[0]>0 && camera(true).position[0]<0);
 const plan=require('../electron/services/studioStage').plan;
 const options={task:'camera',target:'target',duration:24,rootMotion:'follow'};
 assert(plan(blocked,options).find(op=>op.type==='camera').patch.position[0]<0);
 const actor=structuredClone(blocked.objects.find(o=>o.id==='target'));
 actor.parent='wall';
 actor.rig={keys:[],layers:[{keys:[{frame:0,rotations:{},offset:[0,-1,1]}],enabled:true,start:0,end:24,weight:.5,mode:'add'}]};
 const nested={...blocked,objects:[actor,blocked.objects.find(o=>o.id==='wall')]};
 for(const rootMotion of ['follow','aim']){
  const [target,rig,cam]=plan(nested,{...options,rootMotion});
  assert.equal(cam.patch.aim.target,target.id);
  assert(cam.patch.aim.autoFocus);
  assert.deepEqual(target.patch.tracks.position[6][1].map(x=>+x.toFixed(6)),[.45,-2.1,3]);
  if(rootMotion==='follow')assert.equal(rig.patch.tracks.position[6][1][1],-2.1);
  else assert(!rig.patch.tracks);
 }
 if(process.env.HUB_FOLLOW_SCENE){
  const {scene}=await fs.readJson(process.env.HUB_FOLLOW_SCENE);
  s=await studio({action:'create',portableScene:scene});
  const subject=s.objects.find(o=>o.rig).id;
  const original=structuredClone(s.objects);
  await call('camera',{target:subject,rootMotion:'follow',frame:33,duration:171,span:2.4,height:.9});
  assert.deepEqual(s.objects.slice(0,original.length),original);
  const cam=s.objects.find(o=>o.id===s.camera);
  const {evaluate}=require('../electron/shared/studio.cjs');
  const {world}=require('../electron/services/characterService');
  const T=require('three');
  for(const frame of [33,168,204]){
   const point=evaluate(s.objects.find(o=>o.id===cam.aim.target),frame).position;
   const eye=new T.Vector3().setFromMatrixPosition(world(s,cam,frame));
   assert(Math.abs(eye.y-point[1]-cam.position[1])<1e-6);
   const job=await done(await call('queue',{mode:'sequence',start:frame,end:frame,size:320,samples:2,quality:{threads:2,qc:true,subject}}));
   const [row]=await fs.readJson(job.review.file);
   console.log(frame,point,row.camera);
   assert(row.camera.flags.every(v=>v==='near edge'));
  }
  return;
 }
 const samples=Array.from({length:30},(_,frame)=>({frame,after:{mean:frame===14?.74:.4,spread:.1,clipped:0}}));
 assert.deepEqual(require('../electron/services/studioQuality').detect(samples).map(r=>r.frame),[14]);
 const app=await require('../electron/services/blenderService').discover(paths);
 const hdri=path.join(root,'test.hdr'),source=path.join(root,'prop.glb');
 const fixture=`import bpy,sys
im=bpy.data.images.new('World',width=64,height=32,float_buffer=True)
im.generated_color=(.12,.15,.2,1)
im.file_format='HDR'
im.filepath_raw=sys.argv[-2]
im.save()
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_uv_sphere_add()
o=bpy.context.object
for name in ['One','Two']:o.data.materials.append(bpy.data.materials.new(name))
for p in o.data.polygons:p.material_index=p.index%2
bpy.ops.export_scene.gltf(filepath=sys.argv[-1],export_format='GLB')`;
 require('child_process').execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','--python-expr',fixture,'--',hdri,source],{windowsHide:true});
 const original=s;
 // Optional external rig regression. Read only the saved scene, never its history.
 if(process.env.HUB_TEST_CAMERA_SCENE){
  const {scene}=await fs.readJson(process.env.HUB_TEST_CAMERA_SCENE);
  s=await studio({action:'create',portableScene:scene});
  const subject=s.objects.find(o=>o.rig).id;
  const job=await done(await call('queue',{mode:'sequence',start:0,end:Number(process.env.HUB_TEST_CAMERA_END||0),size:160,samples:2,quality:{qc:true,subject}}));
  for(const row of await fs.readJson(job.review.file))assert(row.camera.flags.every(v=>v==='near edge'));
 }
 s=await studio({action:'create',name:'Framing'});
 const model=require('../electron/shared/studio.cjs'),T=require('three');
 const setup=[add('subject','sphere',[0,0,.5],{tracks:{position:[[0,[0,0,.5]],[47,[.75,0,.5]]]}}),
  add('propBox','box',[2.5,0,.5]),add('floor','plane',[0,0,-.01],{scale:[20,20,1]})];
 const patch=model.threeQuarter(model.apply(s,setup),0,T);
 s=await studio({action:'update',projectId:s.id,revision:s.revision,operations:[...setup,{op:'add',type:'camera',id:'view',patch},{op:'scene',patch:{camera:'view'}}]});
 for(const frame of [0,47]){
  const job=await done(await call('queue',{mode:'sequence',start:frame,end:frame,size:256,samples:2,quality:{qc:true,subject:'subject'}}));
  const [report]=await fs.readJson(job.review.file);
  assert.deepEqual(report.camera.flags,[]);
  const cam=new T.PerspectiveCamera(48,16/9,.01,2000);
  cam.position.fromArray(patch.position);cam.rotation.set(...patch.rotation.map(T.MathUtils.degToRad));cam.updateMatrixWorld();
  const point=new T.Vector3(frame ? .75 : 0,0,.5).project(cam);
  const [x,y,X,Y]=report.camera.bounds;
  assert(Math.abs(x+X-1-point.x)<.03&&Math.abs(y+Y-1-point.y)<.03);
 }
 s=original;
 const a=(await call('table')).added[0],b=(await call('trees',{count:2,position:[2,1,0]})).added[0];
 await call('snap',{ids:[a],step:.5});
 const boxes=await call('array',{ids:[s.objects[1].id],count:3,step:2});
 const originalName=s.objects[1].name;
 const again=await call('array',{ids:[s.objects[1].id],count:3,step:2});
 const clones=[...boxes.added,...again.added].map(id=>s.objects.find(o=>o.id===id));
 assert.equal(new Set([originalName,...clones.map(o=>o.name)]).size,5);
 assert.deepEqual(clones[0].position,clones[2].position);
 await call('align',{ids:boxes.added,axis:'z'});
 await call('collect',{ids:boxes.added});
 const created=await call('set',{steps:[{task:'room'},{task:'table',position:[-2,1,0]}]});
 assert.equal(created.added.length,11);
 const rev=s.revision;
 await assert.rejects(call('set',{steps:[{task:'room'},{task:'building',floors:100}]}));
 assert.equal((await studio({action:'open',projectId:s.id})).revision,rev);
 await call('hardware');
await call('terrain',{count:3,position:[8,0,0]});await call('building',{floors:2,position:[14,0,0]});
 s=await studio({action:'update',projectId:s.id,revision:s.revision,operations:[{op:'add',id:'prop',type:'asset',patch:{source,scale:[.2,.2,.2],position:[0,0,1.1]}}]});
 const texture=path.join(root,'texture.png');
 require('child_process').execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','color=red:s=16x16','-frames:v','1',texture],{windowsHide:true});
 await call('surface',{id:'prop',slot:0,color:'#005599',texture});
 await call('surface',{id:'prop',slot:1,color:'#ffc100',glass:.25});
 if(s.objects.find(x=>x.id==='prop').finishes.length!==1)throw Error('Lost first surface');
 const {library}=require('../electron/services/studioMedia');
 await library({action:'savePreset',kind:'object',objectId:'prop',name:'Two materials',projectId:s.id,revision:s.revision},paths,studio);
 const [entryId]=await fs.readdir(path.join(root,'libraries','studio-presets'));
 const copy=await studio({action:'create',name:'Reuse'});
 const reused=await library({action:'usePreset',entryId,projectId:copy.id,revision:copy.revision},paths,studio);
 const cloned=reused.objects[0];
 assert.equal(cloned.finishes.length,1);
 assert.notEqual(cloned.finishes[0].texture,texture);
 assert.deepEqual(await fs.readFile(cloned.finishes[0].texture),await fs.readFile(texture));
 assert.notEqual(cloned.source,source);
 await call('environment',{settings:{hdri,proxies:true}});
 const {portable}=require('../electron/services/studioMedia');
 const savedFolder=await portable(root,{projectId:s.id,revision:s.revision},studio);
 const copied=await portable(savedFolder.folderPath,{mode:'open'},studio);
 assert(copied.stage.hdri!==hdri&&await fs.pathExists(copied.stage.hdri));
 await call('light',{keys:[[0,250],[2,500]]});
 await call('surface',{id:s.objects[1].id,coat:.4});
 await call('dialogue',{ids:[a,b],turns:[[0,a],[1,b]],height:.65,span:3});
 const saved=await call('save');
 await call('environment',{settings:{style:'toon',contrast:true,glow:true,outline:true}});
 assert((await call('continuity',{key:saved.key})).sceneChanges.includes('stage'));
 assert((await call('restore',{key:saved.key})).openId!==s.id);
 await assert.rejects(call('cuts',{shots:[[1,'missing']]}));
 const temporal=[.38,.8,.38].map((mean,frame)=>({frame,after:{mean,spread:.1,clipped:0}}));
 const detect=require('../electron/services/studioQuality').detect;
 assert.deepEqual(detect(temporal).map(x=>x.frame),[1]);
 assert.deepEqual(detect(temporal,[[1,'other']]),[]);
 const render=(mode,quality)=>call('queue',{mode,quality,size:128,start:0,end:1,samples:2});
 async function done({key}){
  for(let i=0;i<600;i++){
   const row=(await call('list')).rows.find(x=>x.key===key);
   if(row.status==='completed'){console.log(row.options.mode,row.review);return row;}
   assert(['queued','running'].includes(row.status),JSON.stringify(row));await new Promise(r=>setTimeout(r,400));
  }
  throw Error('Queue timeout');
 }
 const x=await render('sequence',{qc:true,subject:a,correct:true,passes:true,lod:.5,textureLimit:128}),y=await render('blend',{});
 const row=await done(x);
 assert(await fs.pathExists(row.review.file));
 const reviewed=await fs.readJson(row.review.file);
 assert.equal(reviewed[0].camera.subject,a);
 assert.equal(reviewed[0].after.tiles.length,16);
 assert.equal(row.review.checked,2);
 const exr=await fs.readFile(path.join(path.dirname(row.folder),'passes','frame-000001.exr'));
 assert(exr.includes(Buffer.from('Normal'))&&exr.includes(Buffer.from('Depth')));
 await done(y);await call('sync',{key:y.key,frame:1});
 const cache=path.join(root,'studio-production',s.id,x.key);
 const frame0=path.join(cache,'frame-000000.png');
 const stamp=(await fs.stat(frame0)).mtimeMs;
 const savedTexture=await fs.readFile(texture);
 await fs.appendFile(texture,'changed');
 await assert.rejects(call('resume',{key:x.key}),/assets changed/);
 await fs.writeFile(texture,savedTexture);
 await done(await call('rerender',{key:x.key,start:1,end:1}));
 assert.equal((await fs.stat(frame0)).mtimeMs,stamp);
 // Simulate an isolated dark frame while keeping the real render cache and scene.
 for(let i=0;i<2;i++){
  const file=path.join(cache,'review-00000'+i+'.json');
  const data=await fs.readJson(file);
  data.camera.flags=[];
  data.after={mean:i?.01:.5,spread:.1,clipped:0};
  await fs.writeJson(file,data);
 }
 const repair=await done(await call('repairFrames',{key:x.key}));
 assert.equal(repair.review.requested,1);
 assert.equal(repair.review.reused,1);
 assert.equal((await fs.stat(frame0)).mtimeMs,stamp);
 const record=await fs.readJson(cache+'.json');
 record.status='running';
 await fs.writeJson(cache+'.json',record);
 await fs.unlink(path.join(cache,'frame-000001.png'));
 assert.equal((await call('list')).rows.find(r=>r.key===x.key).status,'interrupted');
 await done(await call('resume',{key:x.key}));
 assert.equal((await fs.stat(frame0)).mtimeMs,stamp);
 await call('clearCache',{key:x.key});
 assert(!await fs.pathExists(frame0));
 assert(await fs.pathExists(row.review.file));
 await call('environment',{settings:{exposure:5,glow:false,outline:false}});
 const still=await done(await render('still',{qc:true,correct:true}));
 assert.equal(still.review.corrected,1);
 const [measurement]=await fs.readJson(still.review.file);
 console.log('Exposure correction',measurement);
 assert(measurement.stops<=-2 && measurement.stops>=-4);
 assert(measurement.after.clipped<=.2 && measurement.after.mean>=.055);
 await call('environment',{settings:{exposure:0,outline:true}});
 await call('deliver',{key:still.key,append:true});
 const doc=await editor.open(video.id);
 assert.equal(doc.sequence.tracks[0].clips.at(-1).filePath,still.filePath);
 assert.equal(doc.sequence.tracks[0].clips.at(-1).frames,90);
 if(process.env.TEST_CYCLES_DEVICE){
  const gpu=await done(await render('still',{device:process.env.TEST_CYCLES_DEVICE}));
  console.log('Cycles device',gpu.device);assert(gpu.device);
 }
 if(process.env.TEST_EEVEE)await done(await render('still',{engine:'eevee'}));
 console.log('Stage OK');
}
const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-stage-'));
test(root).then(()=>fs.remove(root)).catch(e=>{console.error(e);process.exitCode=1;});
