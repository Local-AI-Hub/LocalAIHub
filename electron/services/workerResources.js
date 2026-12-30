const os=require('os'),fs=require('fs-extra'),path=require('path');
const {AsyncLocalStorage}=require('async_hooks');
const {execFile}=require('child_process');
const exec=require('util').promisify(execFile);
const context=new AsyncLocalStorage();
const owned=new Set();
const system=name=>path.join(process.env.SystemRoot||'C:\\Windows','System32',name);
const available=os.availableParallelism?.()||os.cpus().length;
function defaults(cpu=available,ram=os.totalmem()/2**30){
  const threads=Math.max(1,Math.min(Math.floor(cpu*.75),Math.floor((ram-2)/3),cpu-1));
  return {threads,parallel:1,cooldown:0,headroom:{},samRamReserve:0};
}
function validate(p,cpu=available){
  if(!p||!Number.isInteger(p.threads)||p.threads<1||p.threads>cpu||
    !Number.isInteger(p.parallel)||p.parallel<1||p.parallel>Math.min(32,p.threads)||
    !Number.isInteger(p.samRamReserve??0)||(p.samRamReserve??0)<0||p.samRamReserve>1048576||
    !Number.isInteger(p.cooldown)||p.cooldown<0||p.cooldown>3600||
    !p.headroom||typeof p.headroom!=='object'||Array.isArray(p.headroom)||
    Object.entries(p.headroom).some(([k,n])=>!/^([0-9]|[12][0-9]|3[01])$/.test(k)||!Number.isInteger(n)||n<0||n>1048576))
    throw Error('Check available threads, job count, GPU reserves and rest time.');
  return {...(p.samRamReserve==null?{}:{samRamReserve:p.samRamReserve}),threads:p.threads,parallel:p.parallel,cooldown:p.cooldown,headroom:{...p.headroom}};
}
const reserve=mb=>Math.ceil(mb/512)*64;
async function devices(){
  try{
    const {stdout}=await exec(system('nvidia-smi.exe'),['--query-gpu=index,memory.total,memory.used','--format=csv,noheader,nounits'],{windowsHide:true,timeout:3500});
    return stdout.trim().split(/\r?\n/).map(s=>{
      const [id,total,used]=s.split(',').map(Number);
      if(![id,total,used].every(Number.isInteger)||total<=0)throw Error();
      return {id,total,used,reserve:reserve(total)};
    });
  }catch{return [];}
}
async function preflight({blender=true}){
  if(!blender)return;
  if(process.platform!=='win32')return;
  const options={windowsHide:true,timeout:5000};
  let ids;
  try{
    const {stdout}=await exec(system('tasklist.exe'),['/FO','CSV','/NH','/FI','IMAGENAME eq blender.exe'],options);
    ids=[...stdout.matchAll(/^"blender\.exe","(\d+)"/gim)].map(m=>Number(m[1]));
  }catch{
    try{
      const {stdout}=await exec(system('WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile','-NonInteractive','-Command',"[System.Diagnostics.Process]::GetProcessesByName('blender') | ForEach-Object { $_.Id }"],options);
      ids=stdout.trim().split(/\s+/).filter(Boolean).map(Number);
    }catch{throw Error('Could not check other Blender sessions. Check process access before starting.');}
  }
  for(const pid of ids)
    if(!owned.has(pid))throw Error('Another Blender session is open. Finish it before starting this worker.');
}
function monitor(child,signal,timeout=6*3600000){
  const pid=child.pid;
  if(!pid)return;
  owned.add(pid);
  let stopping=false;
  function stop(){
    if(stopping||!owned.has(pid)||child.exitCode!==null||child.signalCode!==null)return;
    stopping=true;
    if(process.platform==='win32')execFile(system('taskkill.exe'),['/PID',String(pid),'/T','/F'],{windowsHide:true,timeout:8000},err=>{
      if(err&&owned.has(pid))child.kill();
    });
    else child.kill();
  }
  const timer=setTimeout(stop,timeout);
  signal?.addEventListener('abort',stop,{once:true});
  if(signal?.aborted)stop();
  child.once('exit',()=>owned.delete(pid));
  child.once('close',()=>{clearTimeout(timer);owned.delete(pid);signal?.removeEventListener('abort',stop);});
}
function scheduler({policy=defaults,probe=preflight,gpus=devices}={}){
  const waiting=[],active=new Set();
  let until=0,timer;
  function pump(){
    clearTimeout(timer);
    if(!waiting.length)return;
    if(until>Date.now()){timer=setTimeout(pump,until-Date.now());return;}
    const p=policy();
    const used=[...active].reduce((n,j)=>n+j.threads,0);
    if(active.size>=p.parallel||used>=p.threads)return;
    const index=waiting.findIndex(j=>![...active].some(a=>a.exclusive||j.exclusive||
      a.lock&&a.lock===j.lock||a.gpu&&j.gpu));
    if(index<0)return;
    const [j]=waiting.splice(index,1);
    j.signal?.removeEventListener('abort',j.cancel);
    j.threads=Math.min(p.threads-used,j.exclusive?p.threads:Math.max(1,Math.floor(p.threads/p.parallel)),j.maxThreads||Infinity);
    active.add(j);
    async function run(){
      let watch,polling=false;
      try{
        j.signal?.throwIfAborted();
        await probe(j);
        async function check(admission=false){
          const rows=await gpus();
          if((!rows.length&&j.requireCuda)||Object.keys(p.headroom).some(id=>!rows.some(d=>d.id===Number(id))))
            throw Error('GPU memory monitoring is unavailable. Check the NVIDIA driver or choose CPU.');
          for(const d of rows)if(d.total-d.used<=(p.headroom[d.id]??d.reserve)+(admission?j.memoryMB||0:0))
            throw Error('GPU '+d.id+' needs more free memory. Free space and resume.');
          return rows.length;
        }
        if(j.gpu&&await check(true)){
          j.requireCuda=true;
          watch=setInterval(async()=>{
            if(polling)return;
            polling=true;
            try{await check();}catch(e){if(active.has(j))j.abort?.(e);}finally{polling=false;}
          },2000);
        }
        j.signal?.throwIfAborted();
        return await context.run({samRamReserve:p.samRamReserve??0,threads:j.threads,cooldown:p.cooldown},()=>j.work(j.threads));
      }catch(error){
        if(!j.signal?.aborted||j.signal.reason?.name!=='AbortError')j.onFailure?.();
        throw error;
      }finally{
        clearInterval(watch);
        active.delete(j);
        until=Date.now()+p.cooldown*1000;
        pump();
      }
    }
    run().then(j.resolve,j.reject);
    pump();
  }
  function schedule(options,work){
    return new Promise((resolve,reject)=>{
      options.signal?.throwIfAborted();
      if(waiting.length>=64)throw Error('Wait for queued workers to finish.');
      const j={...options,work,resolve,reject};
      j.cancel=()=>{const i=waiting.indexOf(j);if(i>=0){waiting.splice(i,1);reject(Error('Canceled before starting.'));pump();}};
      j.signal?.addEventListener('abort',j.cancel,{once:true});
      waiting.push(j);
      pump();
    });
  }
  return {schedule,busy:()=>!!(active.size||waiting.length)};
}
let file,profile=defaults();
const shared=scheduler({policy:()=>profile});
function configure(root){
  profile=defaults();
  file=path.join(root,'worker-policy.json');
  if(fs.existsSync(file)){
    try{profile=validate(fs.readJsonSync(file));}catch{profile={...defaults(),threads:1};}
  }
}
async function settings(value){
  if(value!==undefined){
    if(shared.busy())throw Error('Finish active and queued workers before changing limits.');
    const next=validate(value);
    const tmp=file+'.'+require('crypto').randomUUID();
    fs.outputJsonSync(tmp,next,{flag:'wx'});
    fs.renameSync(tmp,file);
    profile=next;
  }
  return {policy:profile,available,devices:await devices(),defaults:defaults()};
}
function samMemory(free=Math.floor(os.freemem()/2**20),reserve=context.getStore()?.samRamReserve??profile.samRamReserve??0){
  // Estimated startup transient, not a measured cap. Only enforce explicit reserves.
  const required=5120+reserve;
  if(reserve&&free<required)throw Error('SAM startup needs about 5120 MiB plus your '+reserve+' MiB RAM reserve. '+free+' MiB available. Free memory and resume.');
  return free<required?'Low RAM ('+free+' MiB free). SAM startup may use about 5120 MiB. ':'';
}
const threads=()=>context.getStore()?.threads||profile.threads;
function env(base=process.env,n=threads()){
  return {...base,...Object.fromEntries(['HUB_WORKER_THREADS','OMP_NUM_THREADS','OMP_THREAD_LIMIT','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','NUMEXPR_NUM_THREADS','BLIS_NUM_THREADS','VECLIB_MAXIMUM_THREADS'].map(k=>[k,String(n)])),OMP_MAX_ACTIVE_LEVELS:'1'};
}
function args(argv){
  return ['-b','--background'].includes(argv[0])?[argv[0],'-t',String(threads()),...argv.slice(1)]:argv;
}
module.exports={samMemory,defaults,validate,scheduler,configure,settings,threads,env,args,monitor,shared,
  cooldown:()=>context.getStore()?.cooldown||0};
