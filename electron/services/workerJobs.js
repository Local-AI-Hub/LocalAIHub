const fs=require('fs-extra'),path=require('path'),crypto=require('crypto');
const storage=require('./storageOperations');
const safe=require('./pathSafetyService').assertNoReparsePointTraversal;
const {shared}=require('./workerResources');
const engines=['externalRender','studioRender','capture','cloth','hair','motionQC','walkthrough'];
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const live=new Set(['queued','running','canceling','publishing']);
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const clone=value=>JSON.parse(JSON.stringify(value));
function create({root,adapters,scheduler=shared,timeout=24*3600000}){
  const dir=path.join(root,'worker-jobs');
  const rows=new Map(),running=new Map();
  let ready,serial=Promise.resolve(),pending=0,closed=false;
  const file=id=>path.join(dir,id+'.json');
  function save(row){
    if(fs.lstatSync(dir).isSymbolicLink())throw Error('Worker storage must be a local folder.');
    const data=JSON.stringify({row,checksum:digest(row)});
    if(Buffer.byteLength(data)>128*1024)throw Error('Job details are too large. Reduce the request.');
    const tmp=file(row.id)+'.'+crypto.randomUUID();
    fs.writeFileSync(tmp,data,{flag:'wx',flush:true});
    fs.renameSync(tmp,file(row.id));
  }
  function event(row,status,message){
    if(status!=='running')delete row.etaSeconds;
    row.status=status;
    row.message=String(message).slice(0,320);
    row.updated=Date.now();
    row.events=[...row.events.slice(-39),{time:row.updated,status,message:row.message,completed:row.completed}];
    save(row);
  }
  async function load(){
    await safe(root,dir);
    await fs.ensureDir(dir);
    for(const name of await fs.readdir(dir)){
      const id=name.slice(0,-5);
      if(!name.endsWith('.json')||!uuid.test(id))continue;
      try{
        const f=file(id);
        await safe(root,f);
        if((await fs.stat(f)).size>128*1024)throw Error();
        const {row,checksum}=await fs.readJson(f);
        if(row.id!==id||checksum!==digest(row)||row.fingerprint!==digest(row.identity)||!engines.includes(row.engine))throw Error();
        if(live.has(row.status))event(row,'interrupted','Work stopped. Check other processes and resume explicitly.');
        rows.set(id,row);
      }catch{
        rows.set(id,{id,status:'corrupt',message:'Unreadable worker record. Start a new job.',events:[],updated:0});
      }
    }
  }
  function summary(row,full=false){
    const {identity,events,...out}=row;
    return clone(full?row:out);
  }
  function find(id){
    if(!rows.has(id))throw Error('Choose an existing worker job ID.');
    return rows.get(id);
  }
  function exclusive(fn){
    storage.assertWritable();
    pending++;
    const task=serial.then(async()=>{
      await (ready??=load().catch(e=>{ready=null;throw e;}));
      return fn();
    });
    serial=task.catch(()=>{}).finally(()=>pending--);
    return task;
  }
  function adapter(engine){
    if(!engines.includes(engine)||!adapters[engine])throw Error('This worker engine is not installed.');
    return adapters[engine];
  }
  function start(row,a){
    if(closed||running.size>=64)throw Error('Wait for queued workers to finish.');
    const input=clone(row.identity.input);
    const resources=a.resources(input,row.id);
    const control=new AbortController(),{signal}=control;
    const abort=e=>{if(row.status!=='publishing')control.abort(e);};
    if(!uuid.test(row.id))throw Error('Invalid worker ID.');
    if(row.engine==='capture')row.planId=input.planId;
    row.attempt++;
    row.completed=0;
    delete row.artifact;
    event(row,'queued','Waiting for worker resources.');
    rows.set(row.id,row);
    const job={control};
    running.set(row.id,job);
    // Keep the previous Blender queue's stop-on-failure behavior. Only
    // waiting renders in this queue are affected, never other applications.
    const onFailure=()=>{
      if(!a.stopQueueOnFailure)return;
      for(const other of rows.values()){
        if(other.id!==row.id&&other.engine===row.engine&&other.status==='queued'&&other.created>=row.created)
          cancel(other.id);
      }
    };
    job.done=scheduler.schedule({...resources,signal,abort,onFailure},async threads=>{
      const timer=setTimeout(()=>abort(Error('Worker time limit reached. Resume from verified checkpoints.')),timeout);
      try{
        row.threads=threads;
        event(row,'running','Checking inputs and worker versions.');
        const check=async()=>{
          if(digest(await a.identity(input))!==row.fingerprint)throw Error('Inputs, settings or worker versions changed. Start a new job.');
          signal.throwIfAborted();
        };
        await check();
        const progress=({completed,total,message,status,checkpoint,etaSeconds})=>{
          if(Number.isFinite(etaSeconds))row.etaSeconds=Math.max(0,Math.round(etaSeconds));
          if(signal.aborted)return;
          if(checkpoint!==undefined){
            if(JSON.stringify(checkpoint).length>4096)throw Error('Checkpoint reference is too large.');
            row.checkpoint=clone(checkpoint);
          }
          Object.assign(row,{completed,total});
          if(status==='publishing'||checkpoint!==undefined||Date.now()-row.updated>=750)
            event(row,status==='publishing'?'publishing':'running',message);
        };
        const result=await a.run({id:row.id,input,identity:clone(row.identity),signal,threads,progress,check,
          checkpoint:row.checkpoint&&clone(row.checkpoint),attempt:row.attempt});
        signal.throwIfAborted();
        if(!result?.artifact||!await a.verify(result,input))throw Error('Worker output was incomplete. Check storage and retry.');
        for(const key of ['message','filePath','folder','review','device','completed','total','manifest','queueId','artifact'])
          if(result[key]!==undefined)row[key]=clone(result[key]);
        delete row.etaSeconds;
        event(row,'completed',result.message||'Output verified.');
      }finally{clearTimeout(timer);}
    }).catch(e=>{
      const canceled=signal.aborted&&signal.reason?.name==='AbortError';
      const error=signal.aborted?signal.reason:e;
      event(row,canceled?'canceled':'failed',canceled?'Canceled. Completed checkpoints retained.':
        error.code||error.name!=='Error'?'Check local files, worker availability and disk space.':error.message);
    }).finally(()=>running.delete(row.id));
    job.done.catch(()=>{row.status='failed';row.message='Could not save worker state. Check storage.';});
    return summary(row);
  }
  function submit(engine,input,requestId=crypto.randomUUID()){
    const copy=clone(input);
    return exclusive(async()=>{
      if(typeof requestId!=='string'||!/^[\w.:-]{1,160}$/.test(requestId))throw Error('Supply a short request ID.');
      const a=adapter(engine);
      const prior=[...rows.values()].find(r=>r.requestId===requestId);
      if(prior){
        if(prior.engine!==engine||digest(prior.identity.input)!==digest(copy))throw Error('Request ID already used for different work.');
        return summary(prior);
      }
      const identity=clone(await a.identity(copy));
      return start({id:crypto.randomUUID(),engine,requestId,created:Date.now(),attempt:0,identity,
        fingerprint:digest(identity),events:[],total:copy.total},a);
    });
  }
  function cancel(id){
    const job=running.get(id),row=rows.get(id);
    if(!job||!['queued','running'].includes(row.status))return false;
    job.control.abort();
    event(row,'canceling','Stopping owned work.');
    return true;
  }
  function action({action,jobId,requestId,offset=0,limit=25}){
    return exclusive(async()=>{
      if(action==='list'){
        if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>100)throw Error('Choose a valid page of up to 100 jobs.');
        const items=[...rows.values()].sort((a,b)=>b.updated-a.updated||a.id.localeCompare(b.id));
        return {total:items.length,items:items.slice(offset,offset+limit).map(r=>summary(r)),next:offset+limit<items.length?offset+limit:null};
      }
      if(jobId&&requestId)throw Error('Choose either job ID or request ID.');
      if(!jobId&&requestId)jobId=[...rows.values()].find(r=>r.requestId===requestId)?.id;
      const row=find(jobId);
      if(action==='resume'){
        if(running.has(jobId)||!['failed','interrupted','canceled'].includes(row.status))throw Error('Choose stopped, unfinished work.');
        const a=adapter(row.engine);
        if(digest(await a.identity(clone(row.identity.input)))!==row.fingerprint)throw Error('Worker fingerprint changed. Start a new job.');
        return start(row,a);
      }
      if(action==='cancel'&&!cancel(jobId))throw Error('Choose a queued or running job.');
      if(!['cancel','inspect','status'].includes(action))throw Error('Choose a supported job action.');
      return summary(row,action==='inspect');
    });
  }
  return {submit,action,cancel,input:id=>clone(find(id).identity.input),status:id=>summary(find(id)),busy:()=>!!(pending||running.size),
    async shutdown(){closed=true;await serial;for(const id of running.keys())cancel(id);await Promise.allSettled([...running.values()].map(j=>j.done));}};
}
module.exports={create,engines,digest,uuid,live};
