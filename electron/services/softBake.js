const path=require('path'),fs=require('fs-extra'),{randomUUID}=require('crypto'),os=require('os');
const {digest,uuid}=require('./workerJobs'),{hash}=require('./externalQueue');
const {check}=require('../shared/performance.cjs');
const {run,environment}=require('./motionWorkers'),resources=require('./workerResources');
const safe=require('./pathSafetyService').assertNoReparsePointTraversal;
const limits={steps:[1,32],iterations:[1,24],gravity:[0,40],friction:[0,1],clearance:[.0001,.1],
  damping:[0,1],bend:[0,1],memory:[0,1],cohesion:[0,1],guideStride:[1,32],settle:[0,120],selfDistance:[0,.1]};
function plan(selection,a){
  const engine=a.action==='clothBake'?'cloth':'hair',cloth=engine==='cloth';
  const scene=selection?.scenes.find(s=>s.name===a.scene);
  check(scene&&selection.id===a.selectionId&&!selection.missing.length,'Inspect a trusted Blender project and relink its assets.');
  const {start,end,bake:b}=a;
  check(Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end>start&&end<=100000&&end-start<3000,'Choose 2 to 3000 frames.');
  check(b&&Object.keys(b).every(k=>[...Object.keys(limits),'target','pins','colliders','grabs','cuts','zones','rig','head','twoSided'].includes(k)),'Check bake options.');
  const target=scene.surfaces.find(o=>o.name===b.target&&o.kind===(cloth?'MESH':'CURVES'));
  check(target&&target.points>1,'Select an inspected mesh or hair curves object.');
  const rig=scene.armatures.find(r=>r.name===b.rig);
  const bone=name=>rig?.bones.some(x=>x.name===name);
  const list=(v,n,test)=>v===undefined||Array.isArray(v)&&v.length<=n&&v.every(test);
  const mesh=name=>name!==target.name&&scene.surfaces.some(o=>o.kind==='MESH'&&o.name===name);
  check(list(b.colliders,32,mesh)&&new Set(b.colliders||[]).size===(b.colliders?.length||0)&&list(b.twoSided,32,n=>b.colliders?.includes(n)),'Select distinct mesh colliders.');
  check(!b.rig||rig,'Select an inspected rig.');
  check((!b.head||!cloth&&bone(b.head))&&list(b.pins,32,n=>cloth&&target.groups.includes(n)),'Check pin groups and head bone.');
  check(list(b.grabs,32,g=>cloth&&g&&target.groups.includes(g.group)&&bone(g.bone)&&
    Number.isInteger(g.start)&&Number.isInteger(g.end)&&g.start>=start&&g.end>=g.start&&g.end<=end),'Choose grab groups, bone names and inclusive intervals.');
  check(list(b.cuts,256,n=>Number.isInteger(n)&&n>start&&n<=end)&&list(b.zones,128,z=>!cloth&&z&&
    Number.isInteger(z.first)&&Number.isInteger(z.last)&&z.first>=0&&z.last>=z.first&&z.last<target.strands&&
    ['hold','free','tuck'].includes(z.mode)),'Check cuts and zero-based strand zones.');
  for(const [key,[lo,hi]] of Object.entries(limits)){
    const x=b[key];
    check(x===undefined||Number.isFinite(x)&&x>=lo&&x<=hi&&(!['steps','iterations','guideStride','settle'].includes(key)||Number.isInteger(x)),'Check '+key+' ('+lo+' to '+hi+').');
  }
  const frames=end-start+1,n=target.points;
  const colliderPoints=scene.surfaces.filter(o=>b.colliders?.includes(o.name)).reduce((s,o)=>s+o.points,0);
  return {engine,scene:a.scene,start,end,bake:b,points:n,fps:scene.fps,cacheBytes:32+12*n*frames,
    diskBytes:frames*(n*128+16384)+33554432,ramBytes:268435456+n*2048+colliderPoints*768};
}
function create({paths,worker,discover}){
  const helper=path.join(path.dirname(worker),'soft_bake.py');
  async function dir(key){
    check(uuid.test(key),'Invalid bake ID.');
    const root=paths().runtimesRoot,d=path.join(root,'physics',key);
    await safe(root,d);return d;
  }
  async function read(input){
    const f=path.join(await dir(input.selectionId),'request.json');
    await safe(paths().runtimesRoot,f);
    const data=await fs.readJson(f);
    check(digest(data).slice(0,32)===input.selectionId.replaceAll('-',''),'Bake request changed.');
    return data;
  }
  async function fingerprints(input){
    const data=await read(input),app=await discover();
    check(app?.exe===data.exe,'Restore the inspected Blender installation.');
    await safe(path.parse(data.source).root,data.source);
    const inputs=await hash(data.source);
    check(inputs===data.sourceHash,'Blender source changed. Inspect again.');
    return {inputs,settings:digest(data),tool:await hash(app.exe),solver:digest([await hash(helper),await hash(worker),await hash(__filename)])};
  }
  async function verify(input,artifact){
    const folder=path.join(await dir(input.selectionId),'result');
    if(artifact.filePath!==path.join(folder,'scene.blend'))return false;
    for(const name of ['scene.blend','motion.pc2','manifest.json',...Object.keys(artifact.files).filter(k=>/^layer\d+\.pc2$/.test(k))]){
      const file=path.join(folder,name);
      await safe(paths().runtimesRoot,file);
      if(!await fs.pathExists(file)||await hash(file)!==artifact.files[name])return false;
    }
    return true;
  }
  async function execute(ctx){
    const {input,signal,progress}=ctx,data=await read(input),root=await dir(input.selectionId);
    const {spec}=data,total=spec.end-spec.start+1;
    const identity=digest(ctx.identity);
    if(ctx.checkpoint)check(ctx.checkpoint.identity===identity,'The simulation checkpoint belongs to another request.');
    const state=path.join(root,'state'),folder=path.join(root,'result');
    await safe(root,state);await fs.ensureDir(state);
    for(const entry of await fs.readdir(state,{withFileTypes:true}))check(entry.isFile(),'Invalid checkpoint directory.');
    const space=await fs.statfs(root);
    check(space.bavail*space.bsize>spec.diskBytes+(await fs.stat(data.source)).size*2,'Free disk space before baking.');
    check(os.freemem()>spec.ramBytes,'Free system memory before baking.');
    const tmp=await fs.mkdtemp(path.join(root,'work-')),output=path.join(tmp,'result');
    try{
      await fs.ensureDir(output);
      const file=path.join(tmp,'job.json');
      await fs.writeJson(file,{...data,soft:true,state,identity,cooldown:resources.cooldown()});
      let reason;
      await run(data.exe,resources.args(['--background','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','--python',worker,'--',file]),tmp,environment(tmp,ctx.threads),signal,line=>{
        if(line.startsWith('HUB_SOFT_ERROR '))reason=line.slice(15,230);
        const m=/^HUB_SOFT (\d+) (\d+)$/.exec(line);
        if(m)progress({completed:+m[1],total,checkpoint:{identity,completed:+m[1]},message:'Baked '+m[1]+' / '+total+' frames. Reused '+m[2]+'.'});
      },'Blender bake failed. Check topology, packed assets and rig selection.').catch(e=>{throw Error(reason||e.message);});
      const manifest=await fs.readJson(path.join(output,'manifest.json'));
      check(manifest.identity===identity&&manifest.frames.length===total&&manifest.frames.every((x,i)=>x.frame===spec.start+i),'Incomplete simulation range.');
      const cache=path.join(output,'motion.pc2');
      check((await fs.stat(cache)).size===spec.cacheBytes&&await hash(cache)===manifest.sha256,'Incomplete point cache.');
      const handle=await fs.open(cache,'r');
      const h=Buffer.alloc(32);
      try{await fs.read(handle,h,0,h.length,0);}finally{await fs.close(handle);}
      check(h.toString('ascii',0,12)==='POINTCACHE2\0'&&h.readInt32LE(12)===1&&h.readInt32LE(16)===spec.points&&
        h.readFloatLE(20)===spec.start&&h.readFloatLE(24)===1&&h.readInt32LE(28)===total,'Unexpected point cache header.');
      const files={};
      for(const name of await fs.readdir(output))files[name]=await hash(path.join(output,name));
      check(files['scene.blend']===manifest.sceneHash&&Object.entries(manifest.layers).every(([k,v])=>files[k]===v),
        'Incomplete project or earlier layer.');
      await ctx.check();signal.throwIfAborted();
      progress({completed:total,total,status:'publishing',message:'Publishing verified Blender copy.'});
      if(await fs.pathExists(folder))await fs.rename(folder,path.join(root,'previous-'+randomUUID()));
      await fs.rename(output,folder);
      const filePath=path.join(folder,'scene.blend');
      return {filePath,folder,total,completed:total,message:'Review the Blender copy and keep its folder together.',
        artifact:{kind:spec.engine+'Cache',filePath,files,summary:manifest.summary}};
    }finally{await fs.remove(tmp).catch(()=>{});}
  }
  const backend={fingerprints,run:execute,verifyArtifact:verify,verifyCheckpoint:async(input,cp)=>Number.isInteger(cp.completed)&&!!cp.identity};
  async function handoff(store,args){
    const row=await store.action({action:'inspect',jobId:args.jobId});
    check(row.status==='completed'&&row.engine+'Bake'===args.action,'Select a completed bake of this type.');
    const {artifact,identity}=row;
    check(await verify(identity.input,artifact),'The baked project or its cache changed. Start a new bake.');
    const parent=path.dirname(artifact.filePath);
    const manifest=await fs.readJson(path.join(parent,'manifest.json'));
    if(args.phase==='review')return {...artifact,frames:manifest.frames,settings:manifest.spec};
    const root=await dir(identity.input.selectionId);
    const folder=path.join(root,'editable-'+randomUUID());
    const temp=await fs.mkdtemp(path.join(root,'copy-'));
    try{
      for(const [name,checksum] of Object.entries(artifact.files)){
        check(/^(scene\.blend|motion\.pc2|manifest\.json|layer\d+\.pc2)$/.test(name),'Unexpected cache file.');
        const dest=path.join(temp,name);
        await fs.copyFile(path.join(parent,name),dest,fs.constants.COPYFILE_EXCL);
        check(await hash(dest)===checksum,'The simulation changed during copy.');
      }
      await fs.rename(temp,folder);
      return {filePath:path.join(folder,'scene.blend'),folder,summary:artifact.summary};
    }finally{await fs.remove(temp);}
  }
  async function submit(store,args,selection){
    if(['review','apply'].includes(args.phase))return handoff(store,args);
    const spec=plan(selection,args);
    if(args.phase==='plan')return spec;
    check(args.phase==='start','Plan or start the bake.');
    const requestId=args.requestId||randomUUID(),source=selection.source;
    check(typeof requestId==='string'&&/^[\w.:-]{1,160}$/.test(requestId)&&JSON.stringify(spec).length<131072,'Check the request ID and reduce the number of settings.');
    const st=await fs.stat(source);
    check(selection.signature===[st.size,st.mtimeMs,st.ino].join(':'),'Inspect the changed project again.');
    const data={requestId,spec,source,sourceHash:await hash(source),exe:selection.exe,stamp:selection.dependencyStamp,version:selection.version};
    const key=digest(data).slice(0,32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
    const root=await dir(key);await fs.ensureDir(root);
    const tmp=path.join(root,randomUUID()),file=path.join(root,'request.json');
    await fs.writeJson(tmp,data,{flag:'wx'});
    try{await fs.link(tmp,file);}catch(e){if(e.code!=='EEXIST')throw e;}finally{await fs.remove(tmp);}
    return store.submit(spec.engine,{selectionId:key,revision:1},requestId);
  }
  return {submit,backends:{cloth:backend,hair:backend}};
}
module.exports={create,plan};
