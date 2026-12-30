const fs=require('fs-extra');
const path=require('path');
const crypto=require('crypto');
const exec=require('util').promisify(require('child_process').execFile);
const {assertNoReparsePointTraversal}=require('../services/pathSafetyService');
const {writer}=require('../services/storageOperations');
const {hash}=require('./server');
const {validate}=require('./protocol');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const check=value=>{if(!value)throw Error('Recording verification failed.');};
async function checksum(file){
  const digest=crypto.createHash('sha256');
  for await(const block of fs.createReadStream(file))digest.update(block);
  return digest.digest('hex');
}
async function regular(file){
  const s=await fs.lstat(file);
  check(s.isFile()&&s.nlink===1);
  return s;
}
async function probe(file,a){
  const tools=require('../services/mediaCompositionService');
  const input=['-protocol_whitelist','file','-format_whitelist','mov','-f','mov','-enable_drefs','0','-use_absolute_path','0'];
  const options={windowsHide:true,timeout:90000,maxBuffer:16*1024*1024};
  const run=async args=>(await exec(tools.resolveFfprobePath(),['-v','error',...input,...args,file],options)).stdout;
  const {streams,format}=JSON.parse(await run(['-show_entries','format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,time_base,start_time,sample_rate,channels','-of','json']));
  const video=streams.find(s=>s.codec_type==='video'),audio=streams.find(s=>s.codec_type==='audio');
  const durationSeconds=Number(format.duration);
  check(durationSeconds>0&&durationSeconds<=14400&&streams.length===Number(!!video)+Number(!!audio));
  check(!!video===(a.mode!=='microphone')&&!!audio===(a.mode!=='webcam'));
  if(audio)check(audio.codec_name==='aac'&&audio.channels<=2&&Number(audio.sample_rate)<=96000);
  if(video)check(video.codec_name==='h264'&&video.width>0&&video.height>0&&Math.max(video.width,video.height)<=1920&&video.width*video.height<=2073600);
  const [n,d]=(video?.avg_frame_rate||'0/1').split('/').map(Number);
  const fps=video?n/d:null;
  if(video)check(fps>0&&fps<=32);
  // Validate encoded media, without allowing external data references or playlists.
  await exec(tools.resolveFfmpegPath(),['-nostdin','-v','error','-xerror','-threads','1',...input,'-i',file,'-t','2','-f','null','-'],options);
  const pts=(await run(['-select_streams',video?'v:0':'a:0','-show_entries','packet=pts_time','-of','csv=p=0']))
    .split(/\r?\n/).filter(Boolean).map(parseFloat).filter(Number.isFinite).sort((a,b)=>a-b);
  check(pts.length>=2);
  const gaps=pts.slice(1).map((p,i)=>p-pts[i]).sort((a,b)=>a-b);
  const typical=gaps[Math.floor(gaps.length/2)];
  const estimatedMissing=video&&typical>0?gaps.reduce((sum,g)=>sum+Math.max(0,Math.round(g/typical)-1),0):null;
  return {durationSeconds,fps,dimensions:video?{width:video.width,height:video.height}:null,
    codecs:{video:video?.codec_name||null,audio:audio?.codec_name||null},sampleRate:Number(audio?.sample_rate)||null,
    timing:{timeBase:(video||audio).time_base,firstPts:pts[0],lastPts:pts.at(-1),packets:pts.length,estimatedMissing}};
}
function pending(run,device,owner){
  const p=run?.pendingRecordInput;
  if(!p||p.status!=='waiting'||run.status!=='paused'||run.cancelRequested||owner?.device!==device||owner.id!==run.runId||
     !['microphone','webcam','webcamMic'].includes(p.backendRequest?.mode)||Date.now()-Date.parse(p.requestedAt)>3600000)return null;
  return {ticket:hash(JSON.stringify([device,run.runId,p.nodeId,p.requestId])),mode:p.backendRequest.mode};
}
function createCapture({paths,recorder,execution}){
  let busy=false;
  function clock(d){
    const r=recorder.getActiveRecording();
    check(d.clockKey);
    const pc=r?.status==='recording'&&['webcam','webcamMic'].includes(r.mode)&&!r.recordingContext?r.id:'';
    return {pc,session:pc?hash(d.clockKey+pc):'',now:Date.now(),started:pc?Date.parse(r.startedAt):0};
  }
  const operation=writer(async(route,a,d,guard,owner)=>{
    validate(route,a);
    const root=paths().recordingsRoot;
    const dir=path.join(root,'.phone-transfers');
    await assertNoReparsePointTraversal(path.parse(root).root,dir);
    await fs.ensureDir(dir);
    const key=sha(d.device+':'+a.take);
    const base=path.join(dir,key);
    const meta=base+'.json',part=base+'.part',done=base+'.done';
    const id='phone-'+key.slice(0,40);
    const sidecar=path.join(root,id+'.recording.json');
    const exists=async f=>{try{await regular(f);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
    const ticket=()=>d.scopes.includes('run')?pending(execution.getActiveRunSnapshot(),d.device,owner):null;
    if(await exists(done)){
      const receipt=await fs.readJson(done);
      if(route==='deliver'){
        const p=ticket();
        check(p&&p.ticket===a.ticket&&receipt.ticket===a.ticket&&p.mode===receipt.mode);
        await regular(sidecar);
        const row=await fs.readJson(sidecar);
        const file=path.join(root,id+(p.mode==='microphone'?'.m4a':'.mp4'));
        await regular(file);
        check(row.id===id&&row.mode===p.mode&&row.status==='completed'&&await checksum(file)===receipt.sha);
        guard();
        const run=execution.getActiveRunSnapshot();
        check(ticket()?.ticket===a.ticket);
        await execution.acceptPhoneRecording({runId:run.runId,nodeId:run.pendingRecordInput.nodeId,
          requestId:run.pendingRecordInput.requestId,row,file,guard});
        return {delivered:true};
      }
      check(route==='finish'||(route==='begin'&&a.sha===receipt.sha&&a.size===receipt.size));
      await regular(sidecar);
      const row=await fs.readJson(sidecar);
      const saved=await regular(path.join(root,id+(receipt.mode==='microphone'?'.m4a':'.mp4')));
      check(row.phone?.sha256===receipt.sha&&saved.size===receipt.size);
      return {verified:true,sha:receipt.sha,at:receipt.size,timing:row.timing};
    }
    if(route==='begin'&&!await exists(meta)){
      check(a.pc?d.clockKey&&a.session===hash(d.clockKey+a.pc):!a.session);
      if(a.ticket){const p=ticket();check(p&&p.mode===a.mode&&p.ticket===a.ticket);}
      const open=(await fs.readdir(dir)).filter(f=>/^[a-f0-9]{64}\.json$/.test(f));
      check(open.length<12);
      let total=a.size;
      for(const f of open){
        const m=path.join(dir,f);
        await regular(m);
        const spec=await fs.readJson(m);
        validate('begin',spec);
        total+=spec.size;
      }
      const disk=await fs.statfs(dir);
      check(total<=4294967296&&disk.bavail*disk.bsize>total+134217728);
      guard();
      const staging=base+'-'+crypto.randomUUID()+'.tmp';
      await fs.writeFile(staging,JSON.stringify(a),{flag:'wx',flush:true});
      await fs.rename(staging,meta);
    }
    await regular(meta);
    const spec=await fs.readJson(meta);
    validate('begin',spec);
    check(spec.take===a.take);
    const extension=spec.mode==='microphone'?'m4a':'mp4';
    const file=path.join(root,id+'.'+extension);
    if(route==='discard'){
      check(!await exists(file));guard();
      if(await exists(part))await fs.unlink(part);
      await fs.unlink(meta);return {discarded:true};
    }
    const committed=await exists(file);
    const at=committed?spec.size:await exists(part)?(await regular(part)).size:0;
    if(route==='begin'){
      check(Object.keys(spec).every(k=>spec[k]===a[k]));
      return {at};
    }
    if(route==='chunk'){
      const bytes=Buffer.from(a.data,'base64');
      check(!committed&&bytes.length>0&&bytes.length<=524288&&bytes.toString('base64')===a.data&&sha(bytes)===a.sha&&a.at===at&&at+bytes.length<=spec.size);
      guard();
      await fs.writeFile(part,bytes,{flag:at?'a':'wx',flush:true});
      return {at:at+bytes.length};
    }
    check(route==='finish'&&at===spec.size);
    const source=committed ?file:part;
    check(await checksum(source)===spec.sha);
    const info=await probe(source,spec);
    guard();
    if(!committed)await fs.rename(part,file);
    const row={...info,id,schemaVersion:2,outputFolder:'',videoSource:extension==='mp4'?'webcam':'none',
      audioSources:info.codecs.audio?['microphone']:[],status:'completed',backend:'Android',mode:spec.mode,container:extension,format:extension,
      sizeBytes:spec.size,fileName:path.basename(file),outputRelativePath:path.basename(file),
      startedAt:new Date(spec.started).toISOString(),stoppedAt:new Date(spec.started+info.durationSeconds*1000).toISOString(),
      phone:{device:sha(d.device).slice(0,16),take:spec.take,sha256:spec.sha,lens:spec.lens,rotation:spec.rotation,
        elapsedMs:spec.elapsed,pc:spec.pc,offsetMs:spec.offset,uncertaintyMs:spec.uncertainty}};
    async function publish(dest,value){
      const tmp=base+'-'+crypto.randomUUID()+'.tmp';
      await fs.writeFile(tmp,JSON.stringify(value),{flag:'wx',flush:true});
      try{guard();await fs.rename(tmp,dest);}finally{await fs.remove(tmp);}
    }
    if(!await exists(sidecar))await publish(sidecar,row);
    await publish(done,spec);
    recorder.notifyPhoneImport?.({...row,outputPath:file});
    await fs.remove(meta);
    return {verified:true,sha:spec.sha,at,timing:row.timing};
  });
  return {clock,async call(...args){
    check(!busy);busy=true;
    try{return await operation(...args);}finally{busy=false;}
  }};
}
module.exports={createCapture,pending,probe};
