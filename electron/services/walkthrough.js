const fs=require('fs-extra'),path=require('path'),os=require('os');
const {randomUUID}=require('crypto');
const {digest,uuid}=require('./workerJobs');
const {run,environment}=require('./motionWorkers');
const {runCommand}=require('./commandService');
const {hash}=require('./externalQueue');
const safe=require('./pathSafetyService').assertNoReparsePointTraversal;
const godot=require('./godotService');
const {valid,propose}=require('../agent/walkthrough.cjs');
const need=(v,message)=>{if(!v)throw Error(message);};
const projectText='config_version=5\n[application]\nconfig/name="Studio Walkthrough"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.8", "Forward Plus")\n[rendering]\nrenderer/rendering_method="forward_plus"\n';
const preset='[preset.0]\nname="Windows Desktop"\nplatform="Windows Desktop"\nrunnable=true\ninclude_filter=""\nexclude_filter=""\nexport_filter="all_resources"\n[preset.0.options]\nbinary_format/architecture="x86_64"\nbinary_format/embed_pck=false\napplication/modify_resources=false\n';
function bakeFiles(plan){
 const channels=['BaseColor','Roughness','Metallic','Normal','Light'];
 if(plan.switchedLights.length)channels.push('Off');
 return ['geometry.json','geometry.bin','lights.json',...[...new Set(plan.pages)].flatMap(p=>channels.map(k=>p+'_'+k+'.png'))];
}
async function generate({app,signal,dir,plan,pages,helpers,progress}){
 const folder=path.join(dir,'delivery'),project=path.join(folder,'project'),build=path.join(folder,'windows');
 await fs.ensureDir(project);
 const file=n=>path.join(project,n);
 const records=await fs.readJson(path.join(pages,'geometry.json'));
 need(records.length===plan.include.length,'Missing converted geometry.');
 for(const name of bakeFiles(plan))if(!name.endsWith('.json'))await fs.copyFile(path.join(pages,name),file(name));
 await fs.writeJson(file('stage.json'),{plan,records,lights:await fs.readJson(path.join(pages,'lights.json'))});
 await fs.writeFile(file('project.godot'),projectText.replace(/run\/main_scene=.*\n/,''));
 await fs.writeFile(file('export_presets.cfg'),preset);
 await fs.copyFile(helpers.player,file('player.gd'));
 const script=path.join(dir,'assemble.gd');
 await fs.copyFile(helpers.build,script);
 const proof='HUB_VERIFIED '+records.length+' '+plan.interactions.length;
 async function cli(label,args,verify=false,exe=app.exe){
  signal.throwIfAborted();
  const cwd=exe===app.exe?project:build;
  const log=path.join(dir,label+'.log');
  const result=await runCommand(exe,['--headless','--log-file',log,...(cwd===project?['--path',project]:[]),...args],
   {cwd,signal,timeoutMs:180000,outputTailLimit:65536,allowFailure:true});
  signal.throwIfAborted();
  const output=result.stdout+'\n'+result.stderr+'\n'+await fs.readFile(log,'utf8').catch(()=>'');

  const bad=output.split(/\r?\n/).some(line=>/^(SCRIPT )?ERROR:/.test(line)&&!/^ERROR: (Failed to read the root certificate store\.|Could not open 'user:\/\/' directory: 'user:\/\/'.|Condition "p_image.is_null\(\)" is true\.|Parameter "t" is null\.)/.test(line));
  need(result.code===0&&!bad&&(!verify||output.includes(proof)),'Godot failed during '+label+'. Check player start, floor collision, maps and interaction settings.');
 }
 progress({completed:2,total:5,message:'Importing texture pages and assembling editable scene.'});
 await cli('import',['--import']);
 await cli('assembly',['--script',script]);
 await fs.writeFile(file('project.godot'),projectText);
 await fs.remove(file('stage.json'));
 await fs.remove(file('geometry.bin'));
 await cli('project',['--','--hub-test'],true);
 progress({completed:3,total:5,message:'Verified player, geometry, materials and interaction state changes.'});
 const report={objects:records.length,interactions:plan.interactions.length,pages:new Set(plan.pages).size,renderer:'Forward Plus',projectTest:true,windowsTest:false,
  limits:['Static snapshot and diffuse lighting. Shadows stay baked when objects move.','Review contact, start position, texture seams and artistic appearance in the editor.']};
 if(plan.windows){
  await fs.ensureDir(build);
  const exe=path.join(build,'Walkthrough.exe'),pck=path.join(build,'Walkthrough.pck');
  await cli('export',['--export-release','Windows Desktop',exe]);
  const template=path.join(await godot.templateDir(app,app.version),'windows_release_x86_64.exe');
  need(await hash(exe)===await hash(template)&&(await fs.stat(pck)).size>512,'Windows template or exported data verification failed.');
  await fs.copyFile(file('GODOT-LICENSE.txt'),path.join(build,'GODOT-LICENSE.txt'));
  await cli('standalone',['--','--hub-test'],true,exe);
  report.windowsTest=true;
  report.pckSha256=await hash(pck);
 }
 await fs.remove(file('.godot'));
 await fs.writeJson(path.join(folder,'report.json'),{...report,plan},{spaces:2});
 return {folder,report};
}
function create({paths,worker,discover}){
 const helpers=Object.fromEntries(Object.entries({probe:'walkthrough.py',build:'walkthrough_build.gd',player:'walkthrough_player.gd'}).map(([k,n])=>[k,path.join(path.dirname(worker),n)]));
 const root=()=>path.join(paths().projectsRoot,'walkthroughs');
 async function tools(input){
  const blender=await discover();
  need(blender?.exe,'Link Blender first.');
  if(!input.plan)return {blender};
  const app=await godot.discover(paths());
  const info=await godot.check(app);
  need(/^4\.8(?:\.|$)/.test(info.version),'Link a standard Godot 4.8 editor for Forward Plus conversion. Your linked version was left unchanged.');
  need(!input.plan.windows||info.windowsRelease,'Install matching Windows release templates in Godot first.');
  return {app:{...app,version:info.version},blender};
 }
 async function identity(input){
  const {source,scene,frame,plan}=input;
  need(typeof source==='string'&&/^[a-z]:[\\/][^:]+\.blend$/i.test(source)&&!source.split(/[\\/]/).includes('..')&&typeof scene==='string'&&scene.length&&scene.length<=255&&Number.isInteger(frame)&&Math.abs(frame)<=1048574,'Choose a local trusted .blend, scene and frame.');
  need(!plan||valid(plan)&&scene===plan.scene&&frame===plan.frame,'Check the reviewed conversion plan, floor, atlas pages and interactions.');
  await safe(path.parse(source).root,source);
  const sourceHash=await hash(source);
  need(!plan||plan.sourceHash===sourceHash,'Source changed. Inspect it again before converting.');
  const {app,blender}=await tools(input);
  const files=[blender.exe,...Object.values(helpers),require.resolve('./walkthrough'),require.resolve('../agent/walkthrough.cjs')];
  if(app)files.push(app.exe);
  if(plan?.windows){
   const template=path.join(await godot.templateDir(app,app.version),'windows_release_x86_64.exe');
   await safe(path.parse(template).root,template);
   files.push(template);
  }
  return {input,sourceHash,versions:await Promise.all(files.map(f=>hash(f)))};
 }
 async function inventory(dir,plan){
  const names=bakeFiles(plan);
  need((await fs.readdir(dir)).length===names.length,'Unexpected bake contents.');
  const sums=[];
  for(const n of names){
   const f=path.join(dir,n);
   await safe(root(),f);
   sums.push(await hash(f));
  }
  return digest(sums);
 }
 async function execute(ctx){
  const {input,signal,threads,progress,checkpoint,id}=ctx;
  const {source,scene,frame,plan}=input;
  const {app,blender}=await tools(input);
  await safe(paths().projectsRoot,root());
  await fs.ensureDir(root());
  const disk=await fs.promises.statfs(root());
  const reserved=plan?2**30+new Set(plan.pages).size*plan.resolution**2*64:64*2**20;
  need(disk.bavail*disk.bsize>reserved+(await fs.stat(source)).size,'Free additional storage for the scene, textures and portable output.');
  need(!plan||os.freemem()>512*2**20+plan.resolution**2*96,'Close other applications or reduce atlas resolution.');
  const dir=await fs.mkdtemp(path.join(root(),'work-'));
  let pages=path.join(dir,'pages'),reused=false;
  try{
   if(plan&&checkpoint&&uuid.test(checkpoint.key)){
    const cache=path.join(root(),checkpoint.key);
    await safe(root(),cache);
    if(await inventory(cache,plan).catch(()=>null)===checkpoint.sha256){
     await fs.copy(cache,pages);
     reused=await inventory(pages,plan)===checkpoint.sha256;
     need(reused,'The bake changed during verification.');
    }
   }
   if(!reused){
    await fs.copyFile(source,path.join(dir,'snapshot.blend'));
    need(await hash(path.join(dir,'snapshot.blend'))===ctx.identity.sourceHash,'Source changed during staging.');
    await fs.writeJson(path.join(dir,'input.json'),{scene,frame,plan});
    await run(blender.exe,['-b','-t',String(threads),'--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helpers.probe,'--',dir],
     dir,environment(dir,threads),signal,line=>{
      if(line==='HUB_PACK')throw Error('Use a separate self-contained copy with dependencies packed and libraries made local.');
      if(line.startsWith('HUB_PAGE'))progress({completed:1,total:5,message:'Baking atlas '+line.slice(9)});
     },'Blender could not sample this scene. Check the frame, selected meshes, packed files, UVs and Principled materials.');
   }
   await ctx.check();
   const filePath=path.join(root(),id+'-'+randomUUID()+(plan?'.zip':'.json'));
   let summary;
   if(!plan){
    const info=await fs.readJson(path.join(pages,'inspection.json'));
    const proposal=propose(info,ctx.identity.sourceHash,scene,frame);
    summary={objects:info.objects.length,lights:info.lights.length,warnings:info.warnings};
    await fs.writeJson(filePath,{...info,plan:proposal},{spaces:2,flag:'wx'});
   }else{
    if(!reused){
     const cp={key:randomUUID(),sha256:await inventory(pages,plan)};
     const cache=path.join(root(),cp.key);
     await fs.rename(pages,cache);
     pages=cache;
     progress({completed:2,total:5,checkpoint:cp,message:'Verified geometry and baked maps.'});
    }
    const {folder,report}=await generate({app,dir,pages,signal,plan,helpers,progress});
    summary={...report,reused};
    await ctx.check();
    progress({completed:4,total:5,status:'publishing',message:'Packaging editable project and verification report.'});
    await require('./godotProject').bundle(folder,filePath,signal);
   }
   return {filePath,completed:5,total:5,artifact:{filePath,kind:plan?'walkthrough':'conversionPlan',sha256:await hash(filePath),summary},message:plan?'Playable project verified.':'Review the proposed plan before conversion.'};
  }finally{await fs.remove(dir).catch(()=>{});}
 }
 async function verify(result){
  await safe(root(),result.filePath);
  return await hash(result.filePath)===result.artifact.sha256;
 }
 async function submit(store,args){
  if(args.action==='readPlan'){
   const row=await store.action({action:'status',jobId:args.jobId});
   need(row.status==='completed'&&row.artifact?.kind==='conversionPlan'&&await verify(row),'Choose a finished, unchanged inspection.');
   return fs.readJson(row.filePath);
  }
  const {filePath:source,scene,frame,trusted}=args;
  need(trusted===true,'Confirm this is a trusted Blender file.');
  const plan=args.action==='convertGodot'?args.plan:null;
  need(args.action==='inspectGodot'||valid(plan),'Review a typed conversion plan first.');
  const input={source,scene,frame,plan};
  need(Buffer.byteLength(JSON.stringify(input))<96000,'Reduce the number of selected objects or interactions.');
  return store.submit('walkthrough',input,args.requestId);
 }
 return {adapter:{resources:()=>({blender:true,exclusive:true}),identity,run:execute,verify},submit};
}
module.exports={create};
