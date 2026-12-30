const fs=require('fs-extra'),path=require('path'),crypto=require('crypto');
const {execFile}=require('child_process');
const {setTimeout:rest}=require('timers/promises');
const safe=require('./pathSafetyService').assertNoReparsePointTraversal;
function settings(q){
 if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).some(k=>!['engine','device','fallback','chunk','size','samples','restSeconds','softMB','stopMB','resume'].includes(k)))throw Error('Use supported Blender queue settings.');
 const s={engine:'cycles',device:'cpu',size:720,samples:16,chunk:8,restSeconds:0,softMB:0,stopMB:0,fallback:false,...q};
 for(const [k,min,max] of [['size',64,8192],['samples',1,4096],['chunk',1,500],['restSeconds',0,3600],['softMB',0,200000],['stopMB',0,200000]])
  if(!Number.isInteger(s[k])||s[k]<min||s[k]>max)throw Error('Check queue '+k+' ('+min+' to '+max+').');
 if(!['cycles','eevee','workbench'].includes(s.engine)||!['cpu','cuda','optix','auto'].includes(s.device)||typeof s.fallback!=='boolean'||s.softMB&&s.stopMB&&s.softMB>=s.stopMB||
   s.resume!=null&&(typeof s.resume!=='string'||!/^[a-f0-9-]{36}$/.test(s.resume)))throw Error('Check queue engine, device, fallback, resume ID and memory thresholds.');
 return s;
}
async function hash(file){
 const h=crypto.createHash('sha256');
 for await(const b of fs.createReadStream(file))h.update(b);
 return h.digest('hex');
}
const gpu=()=>new Promise(resolve=>execFile(path.join(process.env.SystemRoot||'C:\\Windows','System32','nvidia-smi.exe'),['--query-gpu=memory.used','--format=csv,noheader,nounits'],{windowsHide:true,timeout:3500},(e,s)=>{
 const n=Math.max(...s.trim().split(/\s+/).map(Number));resolve(!e&&n>0?n:null);
}));
async function run({state,root,tmp,selection,signal,launch,sample=gpu,workerStamp}){
 const {queue:q,...options}=state.settings;
 const key=q.resume||state.id,dir=path.join(root,'external-frames',key);
 await safe(root,dir);
 if(selection.missing?.length)throw Error('Relink missing scene assets before starting a resumable queue.');
 const manifest=path.join(dir,'manifest.json');
 const identity={schema:1,dependencies:selection.dependencyStamp,source:selection.source,sha256:await hash(selection.source),version:selection.version,exe:selection.exe,
  options,engine:q.engine,device:q.device,fallback:q.fallback,size:q.size,samples:q.samples};
 if(q.resume){
  await safe(root,manifest);
  if((await fs.stat(manifest)).size>128*1024)throw Error('Invalid frame manifest.');
  const saved=await fs.readJson(manifest);
  if(saved.workerStamp&&saved.workerStamp!==workerStamp)throw Error('Blender or worker code changed. Start a new queue.');
  if(JSON.stringify(saved.identity)!==JSON.stringify(identity))throw Error('Source, Blender version or render settings changed. Start a new queue.');
 }else{
  await fs.ensureDir(dir);
  const temporary=manifest+'.'+crypto.randomUUID();
  await fs.writeJson(temporary,{identity,workerStamp,created:new Date().toISOString(),key},{flag:'wx'});
  await fs.rename(temporary,manifest);
 }
 const review=state.review={reused:0,checked:0,issues:0,frames:[],peakMB:0,samples:0};
 state.queueId=key;
 state.manifest=manifest;
 const attempt=path.join(dir,state.id+'.jsonl');
 let bytes=0;
 const log=data=>{
  const line=JSON.stringify({time:Date.now(),...data})+'\n';
  if((bytes+=Buffer.byteLength(line))<=2**20)return fs.appendFile(attempt,line);
 };
 await fs.writeFile(attempt,JSON.stringify({id:state.id,queue:q})+'\n',{flag:'wx'});
 const local=new AbortController(),stop=()=>local.abort();
 signal.addEventListener('abort',stop,{once:true});
 if(signal.aborted)stop();
 let reason,soft=false,pending;
 async function poll(){
  const mb=await sample();
  if(mb==null&&(q.stopMB||q.softMB))reason='GPU memory monitoring unavailable. Check NVIDIA tools or disable thresholds.';
  if(mb!=null){
   review.samples++;review.peakMB=Math.max(review.peakMB,mb);
   if(q.stopMB&&mb>=q.stopMB)reason='GPU stop limit reached. Resume after freeing memory.';
   if(q.softMB&&mb>=q.softMB)soft=true;
   await log({mb});
  }
  if(reason)stop();
 }
 let timer;
 const begin=()=>timer=setInterval(()=>{if(!pending)pending=poll().catch(()=>{reason='Could not log GPU usage.';stop();}).finally(()=>pending=null);},2000);
 const name=i=>'frame-'+String(i).padStart(6,'0')+'.png';
 async function valid(i){
  const png=path.join(dir,name(i)),meta=png+'.json';
  for(const f of [png,meta])await safe(root,f);
  try{
   if((await fs.stat(meta)).size>4096)return;
   const r=await fs.readJson(meta);
   if(Array.isArray(r.flags)&&r.flags.every(x=>['dark','white','flat','transparent'].includes(x))&&r.frame===options.start+i&&r.hash===await hash(png))return r;
  }catch{}
 }
 try{
  await poll();begin();
  for(let i=0;i<state.total;){
   signal.throwIfAborted();if(reason)throw Error(reason);
   const cached=await valid(i);
   if(!cached){
    if(soft)throw Error('GPU soft limit reached. Resume after freeing memory.');
    let j=i+1;
    while(j<Math.min(state.total,i+q.chunk)&&!await valid(j))j++;
    state.message='Rendering chunk from frame '+(options.start+i);
    await launch({first:i,last:j-1,dir,dependencies:selection.dependencyStamp,version:selection.version},local.signal);
    if(reason)throw Error(reason);
    if(!await valid(i))throw Error('Incomplete checkpoint. Resume the queue.');
    const cooldown=Math.max(q.restSeconds,require('./workerResources').cooldown());
    if(j<state.total&&cooldown&&!soft){state.message="Resting between chunks.";await rest(cooldown*1000,null,{signal:local.signal});}
    continue;
   }
   if(cached.job!==state.id)review.reused++;
   if(cached.flags.length){review.issues++;if(review.frames.length<20)review.frames.push({frame:cached.frame,flags:cached.flags});}
   state.device=cached.device;
   await fs.copyFile(path.join(dir,name(i)),path.join(tmp,name(i)));
   await log(cached);
   state.completed=review.checked=++i;
   if(soft&&i<state.total&&!await valid(i))throw Error('GPU soft limit reached. Finished the chunk and saved checkpoints.');
  }
  clearInterval(timer);await pending;
  if(await hash(selection.source)!==identity.sha256)throw Error('Source changed during rendering.');
  if(reason)throw Error(reason);
  await log({checked:review.checked,issues:review.issues,reused:review.reused,stage:'verified'});
 }catch(e){throw reason?Error(reason):e;}
 finally{clearInterval(timer);signal.removeEventListener('abort',stop);await pending;}
}
module.exports={settings,run,hash};
