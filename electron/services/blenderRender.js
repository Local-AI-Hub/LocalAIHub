const fs = require('fs-extra');
const path = require('path');
const resources=require('./workerResources');
const {spawn} = require('child_process');
const {randomUUID} = require('crypto');
const {assertNoReparsePointTraversal} = require('./pathSafetyService');

function execute(exe, args, cwd, signal, message, onLine=()=>{}) {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,resources.args(args),{env:resources.env(),cwd,windowsHide:true,stdio:['ignore','pipe','ignore']});
    resources.monitor(child,signal);
    let pending='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      const lines=(pending+chunk).split(/\r?\n/);
      pending=lines.pop().slice(-1024);
      for(const line of lines)onLine(line);
    });
    child.once('error',()=>reject(Error(message)));
    child.once('close',code=>{
      if(signal.aborted || code!==0)reject(Error(message));
      else resolve();
    });
  });
}

async function stamp(file){
  const stat=await fs.stat(file).catch(()=>null);
  if(!stat?.isFile() || path.extname(file).toLowerCase()!=='.blend')throw Error('Choose an existing .blend file.');
  return [stat.size,stat.mtimeMs,stat.ino].join(':');
}

function options(report,args){
  const scene=report.scenes.find(s=>s.name===args.scene);
  if(!scene || !scene.cameras.includes(args.camera))throw Error('Choose a scene and a camera from that scene.');
  if(!['still','sequence','mp4'].includes(args.format))throw Error('Choose PNG, PNG sequence or MP4.');
  const start=args.start,end=args.format==='still'?start:args.end;
  if(![start,end].every(n=>Number.isInteger(n)&&Math.abs(n)<=1048574)||end<start||end-start>=10000)
    throw Error('Choose an inclusive range of 1 to 10,000 frames within Blender’s frame limits.');
  return {...(args.queue?{queue:require('./externalQueue').settings(args.queue)}:{}),scene:scene.name,camera:args.camera,start,end,draft:args.draft===true,format:args.format,fps:scene.fps};
}

function create({paths,worker,ffmpeg,initial,lease}){
  let state={status:'idle'},selection=initial,active,controller;
  const waiting=[],recent=new Map();
  function remember(record){
    recent.set(record.id,record);
    if(recent.size>32)recent.delete(recent.keys().next().value);
  }
  function cancel(id){
    const index=waiting.findIndex(j=>j.record.id===id);
    if(index>=0){
      const {record}=waiting.splice(index,1)[0];
      remember({...record,status:'canceled',message:'Canceled before rendering.'});
      return true;
    }
    if(!active || id!==state.id || state.status!=='running')return false;
    state.status='canceling';
    state.message='Stopping the background process…';
    controller.abort();
    return true;
  }
  function start(app,request,id=randomUUID()){
    require('./storageOperations').assertWritable();
    if(active&&state.settings?.queue&&request.queue&&!request.character&&!request.studio&&!request.source){
      if(waiting.length>=32)throw Error('Finish some queued renders first.');
      if(!selection||selection.id!==request.selectionId||selection.exe!==app.exe)throw Error('Use the currently inspected scene.');
      const settings=options(selection,request);
      const record={id,source:selection.source,status:'queued',settings,completed:0,total:settings.end-settings.start+1,message:'Waiting for Blender.'};
      waiting.push({record,app,request:{...request,queue:settings.queue}});
      return status(id);
    }
    if(active||!lease&&(require('./studioDynamics').busy()||require('./studioGeneration').busy()))throw Error('Finish or cancel the current Blender job first.');
    const studio=request.studio;
    const inspect=!!request.source;
    if(!studio&&!inspect && (!selection||request.selectionId!==selection.id||app.exe!==selection.exe))
      throw Error('Inspect the Blender file again before rendering.');
    const transfer=request.character;
    const settings=studio?request.settings:inspect?null:transfer?request.settings:options(selection,request);
    const source=studio?'3D Studio':inspect?request.source:selection.source;
    if(inspect)selection=null;
    controller=new AbortController();
    const {signal}=controller;
    state={id,source,status:'running',completed:0,total:inspect?0:transfer?(transfer.frames?.length||1):settings.end-settings.start+1,
      settings,chooseFolder:!!request.destination,
      message:inspect?'Inspecting Blender scenes…':'Opening the scene…'};
    const workPromise=lease?work():resources.shared.schedule({signal,exclusive:true,gpu:!inspect&&!transfer,abort:e=>controller.abort(e)},work);
    active=workPromise.catch(error=>{
      if(signal.aborted&&signal.reason?.name==='Error'){
        state.status='failed';state.message=signal.reason.message;return;
      }
      state.status=signal.aborted?'canceled':'failed';
      state.message=signal.aborted?'Canceled. No partial render was published.':
        error.code?'Blender could not access the source or destination. Check permissions and free space.':error.message;
    }).finally(()=>{
      active=null;
      if(state.settings?.queue){
        remember(state);
        if(state.status==='failed'){
          while(waiting.length)cancel(waiting[0].record.id);
        }
        while(waiting.length&&!active){
          const next=waiting.shift();
          try{start(next.app,next.request,next.record.id);}
          catch{remember({...next.record,status:'failed',message:'Check Blender availability and queue settings.'});}
        }
      }
    });
    return status();

    async function work(){
      signal.throwIfAborted();
      const signature=studio?null:await stamp(source);
      if(!studio&&!inspect && signature!==selection.signature)throw Error('The file changed. Inspect it again before rendering.');
      const root=inspect?paths().tempRoot:request.destination||paths().runtimesRoot;
      const parent=inspect||request.destination?root:path.join(root,'pipeline-runs','blender-'+id);
      if(parent!==root)await assertNoReparsePointTraversal(root,parent);
      await fs.ensureDir(parent);
      const tmp=await fs.mkdtemp(path.join(parent,'.blender-'));
      const job=path.join(tmp,'job.json');
      try{
        if(studio){
          state.message='Preparing local models and textures.';
          delete studio.reference;
          await require('./studioMedia').prepare(studio,tmp,true,settings,signal);
          signal.throwIfAborted();
        }
        if(request.checkpoint)await fs.ensureDir(request.checkpoint);
        await fs.writeJson(job,{source,...settings,studio,motion:transfer,workerStamp:lease?.stamp,checkpoint:request.checkpoint,redo:request.redo});
        let completed=0;
        const launch=async(chunk,jobSignal)=>{
        jobSignal.throwIfAborted();
        if(chunk)await fs.writeJson(job,{source,...settings,chunk,jobId:id});
        await execute(app.exe,['--background','--factory-startup','--disable-autoexec','--offline-mode',
          '--python-exit-code','1','--python',studio?path.join(path.dirname(worker),'studio_scene.py'):worker,'--',job],tmp,jobSignal,
          transfer?'Blender could not process this rig. Use an editable rig with skinned meshes. Check mapped constraints, drivers, solo tracks and action influence before applying motion.':
          inspect?'Blender could not inspect the file. Check the file and Blender version.':
            'Blender could not render the scene. Check linked assets and the render engine, or try the draft preset.',line=>{
          if(inspect||signal.aborted)return;
          if(line.startsWith('HUB_DEVICE '))state.device=line.slice(11,160);
          const frame=line.match(/^HUB_FRAME (\d+) (-?\d+)$/);
          if(frame)state.message='Rendering frame '+frame[2]+' ('+(Number(frame[1])+1)+' of '+state.total+')';
          if(!chunk&&line==='HUB_DONE '+(completed+1))state.completed=++completed;
        });
        };
        if(settings?.queue&&!studio&&!transfer){
          if(settings.queue.resume){
            await fs.writeJson(job,{source});
            await launch(null,signal);
            const fresh=await fs.readJson(path.join(tmp,'inspection.json'));
            if(fresh.dependencyStamp!==selection.dependencyStamp||fresh.version!==selection.version)
              throw Error('Linked assets or Blender version changed. Inspect again.');
          }
          await require('./externalQueue').run({state,root:paths().runtimesRoot,tmp,selection,signal,launch,workerStamp:lease?.stamp});
          completed=state.completed;
        }else await launch(null,signal);
        signal.throwIfAborted();
        if(!studio&&signature!==await stamp(source))throw Error('The source changed during processing. Inspect it again.');
        if(inspect){
          const report=await fs.readJson(path.join(tmp,'inspection.json'));
          if(!report.scenes.length)throw Error('No scenes were found.');
          selection={...report,source,signature,id,exe:app.exe};
          state.status='ready';
          state.message='Inspection complete.';
          return;
        }
        if(completed!==state.total)throw Error('Blender stopped before completing every frame.');
        const label='Blender-'+id.slice(0,12);
        const out=path.join(tmp,'publish');
        await fs.ensureDir(out);
        const target=path.join(parent,request.destination?label:'outputs');
        const filename=label+(settings.format==='glb'?'.glb':settings.format==='blend'?'.blend':settings.format==='mp4'?'.mp4':'.png');
        const frameName=i=>'frame-'+String(i).padStart(6,'0')+'.png';
        if(settings.format==='glb'){
          const file=path.join(tmp,'studio.glb');
          const {model}=await require('./studioMedia').media(file);
          if(!model.skins?.length)throw Error('Blender exported no skinned mesh. Check armature modifiers.');
          await fs.rename(file,path.join(out,filename));
        }else if(settings.format==='blend'){
          await fs.rename(path.join(tmp,'studio.blend'),path.join(out,filename));
        }else if(settings.format==='mp4'){
          state.message='Encoding silent H.264 video…';
          await execute(ffmpeg(),['-v','error','-threads','1','-filter_threads','1','-framerate',String(settings.fps),'-i','frame-%06d.png',
            '-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-threads',String(Math.max(1,resources.threads()-2)),'-x264-params','lookahead_threads=1','-pix_fmt','yuv420p','-crf','18',
            '-movflags','+faststart',path.join(out,filename)],tmp,signal,'Could not encode the MP4. Check available disk space.');
        }else if(settings.format==='still'){
          await fs.rename(path.join(tmp,frameName(0)),path.join(out,filename));
        }else{
          const seq=path.join(out,label),items=[];
          await fs.ensureDir(seq);
          for(let i=0;i<completed;i++){
            signal.throwIfAborted();
            const frame=settings.start+i,name='frame-'+(frame<0?'-':'')+String(Math.abs(frame)).padStart(7,'0')+'.png';
            await fs.rename(path.join(tmp,frameName(i)),path.join(seq,name));
            items.push({index:i,itemId:String(frame),artifact:{kind:'image',fileName:name,filePath:path.join(target,label,name)}});
          }
          if(!request.destination)await fs.writeJson(path.join(seq,'manifest.json'),{
            kind:'collection',itemKind:'image',role:'output',displayName:label,items});
        }
        signal.throwIfAborted();
        if(studio&&settings.format!=='blend'){
          if(settings.quality?.passes)await fs.rename(path.join(tmp,'passes'),path.join(out,'passes'));
          if(settings.quality?.qc){
            const review=[];
            for(let i=0;i<completed;i++)review.push(await fs.readJson(path.join(tmp,'review-'+String(i).padStart(6,'0')+'.json')));
            const issues=require('./studioQuality').detect(review,studio.stage?.shots);
            state.review={issues:issues.length,frames:issues.slice(0,20).map(x=>x.frame),
              reasons:issues.slice(0,20).map(x=>[x.frame,x.flags]),checked:review.length,
              reused:review.filter(x=>x.reused).length,corrected:review.filter(x=>x.stops||x.camera?.adjusted).length,file:path.join(target,'review.json')};
            await fs.writeJson(path.join(out,'review.json'),review);
          }
        }
        if(lease)await lease.beforePublish(out);
        signal.throwIfAborted();
        state.status='publishing';
        await fs.rename(out,target);
        state.folder=settings.format==='sequence'?path.join(target,label):target;
        if(settings.format!=='sequence')state.filePath=path.join(target,filename);
        state.status='completed';
        state.message=request.destination?'Saved in the selected folder.':'Saved to Pipelines → Outputs.';
      }finally{
        await fs.remove(tmp).catch(()=>{});
        if(!inspect&&!request.destination)await fs.rmdir(parent).catch(()=>{});
      }
    }
  }
  function status(id){
    if(id&&id!==state.id){
      const record=waiting.find(j=>j.record.id===id)?.record||recent.get(id);
      if(!record)throw Error('That Blender job is no longer current.');
      return {...record};
    }
    return {...state,selection,...(state.settings?.queue?{waiting:waiting.map(({record:{id,total}})=>({id,total}))}:{})};
  }
  return {start,status,cancel,done:()=>active,busy:()=>!!active,async shutdown(){while(waiting.length)cancel(waiting[0].record.id);cancel(state.id);await active;}};
}
module.exports={create,options};
