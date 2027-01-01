const fs=require('fs-extra'),path=require('path');
const {randomUUID}=require('crypto');
const resources=require('./workerResources');
const {create,digest,uuid,live}=require('./workerJobs');
const blender=require('./blenderRender');
const {hash}=require('./externalQueue');
const safe=require('./pathSafetyService').assertNoReparsePointTraversal;
function local(file){
  if(typeof file!=='string'||!path.isAbsolute(file)||/^[/\\]{2}/.test(file)||file.slice(2).includes(':')||file.split(/[\\/]/).includes('..'))
    throw Error('Choose a local file without traversal.');
  return safe(path.parse(file).root,file);
}
async function verifyOutput(out,format,total){
  const files=await fs.readdir(out,{withFileTypes:true});
  const entry=files.find(f=>f.name.startsWith('Blender-'));
  if(!entry||entry.isSymbolicLink())throw Error('Render output is missing.');
  const target=path.join(out,entry.name);
  const sequence=format==='sequence';
  const names=sequence?(await fs.readdir(target)).filter(n=>n.endsWith('.png')):[entry.name];
  if(names.length!==(sequence?total:1))throw Error('The frame sequence is incomplete.');
  for(const name of names){
    const file=sequence?path.join(target,name):target;
    await safe(out,file);
    const handle=await fs.open(file,'r');
    try{
      const header=Buffer.alloc(12);
      await fs.read(handle,header,0,12,0);
      const {size}=await fs.fstat(handle);
      if(format==='sequence'||format==='still'){
        const tail=Buffer.alloc(12);
        await fs.read(handle,tail,0,12,Math.max(0,size-12));
        if(size<45||header.toString('hex',0,8)!=='89504e470d0a1a0a'||tail.toString('hex')!=='0000000049454e44ae426082')
          throw Error('A PNG frame was truncated. Check disk space.');
      }
      if(!(format==='mp4'?header.toString('ascii',4,8)==='ftyp':format==='blend'?
        header.toString('ascii',0,7)==='BLENDER'||header.readUInt32LE()===0xfd2fb528||header.readUInt16LE()===0x8b1f:
        ['sequence','still'].includes(format))||size<=12)
        throw Error('Invalid render output. Check the scene and disk space.');
    }finally{await fs.close(handle);}
  }
}
function attach(config){
  const legacy=blender.create(config);
  const {paths,worker,ffmpeg}=config;
  const discover=config.discover||(()=>require('./blenderService').discover(paths()));
  let store,root,current;
  const external=new Set();
  const soft=require("./softBake").create({...config,discover});
  const walk=require('./walkthrough').create({...config,discover});
  const motion=require('./motionWorkers').create({...config,discover});
  async function resolve(input){
    const app=await discover();
    if(!app)throw Error('Link Blender before starting or resuming.');
    const {settings,projectId,key,selection,destination}=input;
    if(projectId){
      if(!uuid.test(projectId)||!uuid.test(key))throw Error('Invalid Studio render reference.');
      const base=paths().projectsRoot;
      const checkpoint=path.join(base,'studio-production',projectId,key);
      for(const f of [checkpoint,checkpoint+'.json',checkpoint+'.json.scene'])await safe(base,f);
      const row=await fs.readJson(checkpoint+'.json');
      if(row.key!==key||row.projectId!==projectId||row.workerToken!==input.token)
        throw Error('This Studio render was superseded. Use the latest queue entry.');
      const studio=await fs.readJson(checkpoint+'.json.scene');
      require('../shared/studio.cjs').validate(studio);
      const dependencies=await require('./studioPipeline').dependencies(studio);
      if(dependencies!==row.fingerprint)throw Error('Studio assets changed. Queue a new render.');
      return {app,request:{studio,settings,checkpoint,redo:input.redo},source:digest(studio),dependencies};
    }
    await local(selection.source);
    if(destination)await local(destination);
    if(!/\.blend$/i.test(selection.source)||app.exe!==selection.exe)throw Error('Inspect the trusted scene again.');
    blender.options(selection,settings);
    return {app,request:{...settings,selectionId:selection.id,destination},source:await hash(selection.source),dependencies:selection.dependencyStamp};
  }
  const adapter={
    resources(input,id){
      const {queue,quality}=input.settings,q=queue||quality||{};
      const gpu=['eevee','workbench'].includes(q.engine)||!!q.device&&q.device!=='cpu';
      return {gpu,requireCuda:['cuda','optix'].includes(q.device)&&!q.fallback,
        lock:input.key||q.resume||id,maxThreads:q.threads};
    },
    async identity(input){
      const {app,source,dependencies}=await resolve(input);
      const script=input.projectId?path.join(path.dirname(worker),'studio_scene.py'):worker;
      return {schema:1,input,source,dependencies,tool:app.exe,blender:await hash(app.exe),solver:await hash(script),
        encoder:input.settings.format==='mp4'?await hash(ffmpeg()):null};
    },
    async run({id,input,identity,signal,progress,check,checkpoint,attempt}){
      const {app,request}=await resolve(input);
      if(app.exe!==identity.tool)throw Error('Blender changed while waiting. Start a new job.');
      const attemptId=attempt===1?id:randomUUID();
      if(request.queue){
        const queueId=checkpoint?.queueId||request.queue.resume||id;
        if(typeof queueId!=='string'||!uuid.test(queueId))throw Error('Choose a valid checkpoint ID.');
        if(await fs.pathExists(path.join(paths().runtimesRoot,'external-frames',queueId,'manifest.json')))
          request.queue={...request.queue,resume:queueId};
      }
      const lease={stamp:digest([identity.blender,identity.solver]),async beforePublish(out){
        await verifyOutput(out,input.settings.format,input.total);
        await check();
        progress({status:'publishing',completed:input.total,total:input.total,message:'Publishing verified output.'});
      }};
      const runner=blender.create({...config,initial:input.selection,lease});
      const cancel=()=>runner.cancel(attemptId);
      signal.throwIfAborted();
      runner.start(app,request,attemptId);
      signal.addEventListener('abort',cancel,{once:true});
      let saved=checkpoint?.queueId,error;
      function report(){
        const {completed,total,message,queueId,status}=runner.status();
        if(status!=='running'&&(!queueId||saved===queueId))return;
        try{
          progress({completed,total,message,status:status==='completed'?'publishing':status,...(queueId&&saved!==queueId?{checkpoint:{queueId}}:{})});
          saved=queueId;
        }catch(e){error=e;cancel();}
      }
      const timer=setInterval(report,250);
      try{await runner.done();report();}finally{clearInterval(timer);signal.removeEventListener('abort',cancel);}
      const {status,message,filePath,folder,review,device,completed,total,manifest,queueId}=runner.status();
      if(error)throw error;
      if(status!=='completed')throw Error(message);
      const kind={still:'image',mp4:'video',blend:'file',sequence:'collection'}[input.settings.format];
      return {message,filePath,folder,review,device,completed,total,manifest,queueId,artifact:{kind,filePath:filePath||folder}};
    },
    async verify(result){
      const stat=await fs.stat(result.artifact.filePath);
      return result.completed===result.total&&(result.filePath?stat.isFile()&&stat.size>12:stat.isDirectory());
    }
  };
  function jobs(){
    const next=paths().runtimesRoot;
    if(root!==next){
      if(store?.busy())throw Error('Wait for the active worker storage to finish.');
      root=next;current=null;external.clear();
      store=create({root,scheduler:config.scheduler,adapters:{walkthrough:walk.adapter,...require('./workerAdapters').adapters({...motion.backends,...soft.backends}),externalRender:{...adapter,stopQueueOnFailure:true},studioRender:adapter}});
    }
    return store;
  }
  function pending(){
    for(const id of external)if(!live.has(store.status(id).status))external.delete(id);
    return [...external];
  }
  function status(id){
    const ids=pending();
    const selected=id||ids[0]||current;
    if(!selected)return legacy.status();
    let row;
    try{row=store.status(selected);}catch{return legacy.status(selected);}
    if(row.engine!=='externalRender')return legacy.status(selected);
    const input=store.input(selected);
    return {...row,queueId:row.queueId||row.checkpoint?.queueId,source:input.selection?.source,
      settings:input.settings,chooseFolder:!!input.destination,selection:legacy.status().selection,waiting:ids.filter(i=>i!==selected).map(i=>({id:i,total:store.status(i).total}))};
  }
  function start(app,request){
    if(request.queue&&!request.studio&&!request.character&&!request.source){
      return enqueue(app,request);
    }
    if(pending().length)throw Error('Finish or cancel queued Blender work first.');
    if(request.source&&(!path.isAbsolute(request.source)||request.source.split(/[\\/]/).includes('..')))
      throw Error('Choose an absolute scene path without traversal.');
    current=null;
    return legacy.start(app,request);
  }
  async function enqueue(app,request){
    if(legacy.busy()||pending().length>=32)throw Error('Finish the current Blender work first.');
    const selection=legacy.status().selection;
    if(!selection||selection.id!==request.selectionId||selection.exe!==app.exe||selection.missing?.length)
      throw Error('Inspect the scene and relink missing assets first.');
    const settings=blender.options(selection,request);
    const {id,source,signature,exe,version,dependencyStamp}=selection;
    const row=await jobs().submit('externalRender',{selection:{id,source,signature,exe,version,dependencyStamp,
      scenes:[{name:settings.scene,cameras:[settings.camera],fps:settings.fps}]},settings,
      destination:request.destination,total:settings.end-settings.start+1},request.requestId);
    external.add(row.id);current=row.id;
    return status(row.id);
  }
  async function action(args){
    const row=await jobs().action(args);
    if(args.action==='resume'&&row.engine==='externalRender'){external.add(row.id);current=row.id;}
    return row;
  }
  require('./storageOperations').watch(()=>store?.busy()||resources.shared.busy());
  return {start,status,action,walk:args=>walk.submit(jobs(),args),bake:args=>soft.submit(jobs(),args,legacy.status().selection),motionDraft:args=>motion.draft(jobs(),args),motionPage:args=>motion.page(jobs(),args),motion:args=>motion.submit(jobs(),args,legacy.status().selection),studio:input=>jobs().submit('studioRender',input),
    inUse:()=>legacy.busy()||!!store?.busy(),
    cancel:id=>store?.cancel(id)||legacy.cancel(id),busy:()=>legacy.busy()||!!pending().length,
    async shutdown(){await Promise.all([store?.shutdown(),legacy.shutdown()]);}};
}
module.exports={attach,verifyOutput};
