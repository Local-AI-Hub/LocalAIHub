const {randomUUID,createHash}=require('crypto');
const fs=require('fs/promises');
const size=v=>Buffer.byteLength(JSON.stringify(v)??'');
const match=(r,q)=>!q||[r.id,r.name,r.displayName,r.outputPath,r.outputFolder,r.outputLabel,r.runId,r.folder,r.type].some(v=>String(v??'').toLowerCase().includes(q.toLowerCase()));
function list(rows,args,key){
  rows=rows.filter(r=>match(r,args.query)&&(!args.type||r.type===args.type));
  if(!args.query&&!args.type&&args.offset==null&&!args.limit&&rows.length<=100&&size(rows)<500000)return rows;
  const offset=args.offset??0,page=rows.slice(offset,offset+(args.limit??100));
  return {[key]:page,total:rows.length,nextOffset:offset+page.length<rows.length?offset+page.length:null};
}
function create(deps){
  const cache=new Map();
  let bytes=0;
  function prune(){
    for(const [id,row] of cache){
      if(row.expires>Date.now()&&bytes<=32*1024*1024&&cache.size<=64)break;
      bytes-=row.bytes;cache.delete(id);
    }
  }
  function store(kind,value){
    const json=JSON.stringify(value),id=kind+'-v1-'+randomUUID(),length=Buffer.byteLength(json);
    if(length>32*1024*1024)throw Error('Select a smaller result or use filtered readback.');
    bytes+=length;cache.set(id,{kind,json,bytes:length,expires:Date.now()+900000});prune();return id;
  }
  function get(kind,id){
    prune();const row=cache.get(id);
    if(!row||row.kind!==kind)throw Error('Unknown or expired '+kind+'. Request a new one.');
    return row.json;
  }
  function result({resultId,offset=0}){
    const text=get('result',resultId),json=text.slice(offset,offset+120000);
    return {resultId,json,nextOffset:offset+json.length<text.length?offset+json.length:null};
  }
  async function affinity(a){
    const scene=await deps.studio({action:'open',projectId:a.projectId});
    const actor=scene.objects.find(o=>o.id===a.objectId);
    if(!actor||scene.revision!==a.revision)throw Error('Reload the current actor and revision.');
    const files=new Set();
    await require('../services/studioMedia').media(actor.source,files);
    if(a.body?.motion==='capture'&&scene.reference)files.add(scene.reference.filePath);
    if(a.body?.motion==='stereo'&&Array.isArray(a.body.cameras))for(const c of a.body.cameras)if(c?.filePath)files.add(c.filePath);
    const rig=createHash('sha256').update(JSON.stringify([actor,scene.fps])).digest('hex');
    const inputs=await Promise.all([...files].map(async file=>{
      if(!require('path').isAbsolute(file)||/^[/\\]{2}/.test(file)||file.slice(2).includes(':'))throw Error('Choose a local draft input.');
      const s=await fs.stat(file);return [file,s.size,s.mtimeMs,s.ctimeMs,s.ino];
    }));
    return {rig,inputs};
  }
  async function performance(a){
    const api=require('../services/performanceService');
    let inherited;
    if(a.planId){
      const durable=require('../services/workerJobs').uuid.test(a.planId);
      const row=durable?{args:{projectId:a.projectId,objectId:a.objectId,revision:a.revision},
        data:await api.action({...a,action:'draft'})}:JSON.parse(get('plan',a.planId));
      if(a.plan||a.prop||!['draft','check','direct','place','body'].includes(a.action)||a.action==='body'&&a.body?.motion!=='refine'||
        ['projectId','objectId','revision'].some(k=>a[k]!==row.args[k])||!durable&&JSON.stringify(await affinity(row.args))!==JSON.stringify(row.inputs))
        throw Error('Draft does not match this action, actor, project, revision or source.');
      inherited=row.args;
      const {plan,prop}=row.data;
      if(!a.body&&a.action==='body')throw Error('Choose refine for a saved draft.');
      if(a.action==='body')a={...a,frame:a.frame??plan.start,end:a.end??plan.end};
      if(a.action==='draft'){
        const offset=a.offset??0,keys=plan.keys.slice(offset,offset+(a.limit??100));
        return {...row.data,planId:a.planId,objectId:a.objectId,plan:{...plan,keys},total:plan.keys.length,nextOffset:offset+keys.length<plan.keys.length?offset+keys.length:null};
      }
      if(prop&&a.action==='direct')throw Error('Use place to apply this draft with its prop.');
      a={...a,plan,prop};
    }
    if(a.action==='draft')throw Error('Supply planId.');
    if(a.action!=='body'||a.backend==='sam'||a.body?.backend==='sam')return api.action(a);
    const inputs=await affinity(inherited||a),data=await api.action(a);
    if(JSON.stringify(inputs)!==JSON.stringify(await affinity(inherited||a)))throw Error('Draft inputs changed.');
    const {projectId,objectId,revision,body}=a;
    const planId=store('plan',{args:inherited||{projectId,objectId,revision,body},inputs,data});
    const meta={projectId,objectId,revision,planId,start:data.plan.start,end:data.plan.end,keyCount:data.plan.keys.length,diagnostics:data.diagnostics};
    return a.detail==='full'?{...meta,...data}:{...meta,propId:data.prop?.id};
  }
  function format(name,a,value){
    if(value==null||name==='hub_result')return value;
    let data=value;
    if(name==='hub_editor_update'&&a.action==='footage'){
      let preview;
      data=JSON.parse(JSON.stringify(value,(key,v)=>{
        if(key==='thumbnail'&&typeof v==='string'&&v.startsWith('data:image/'))return undefined;
        if(v?.thumbnail&&a.thumbnailIndex!=null&&v.index===a.thumbnailIndex)preview={mimeType:'image/jpeg',data:v.thumbnail.split(',')[1]};
        return v;
      }));
      if(preview)data.preview=preview;
    }
    if(a.detail!=='full'){
      if(name==='hub_studio_edit'||['hub_editor_update','hub_editor_create','hub_performance_edit'].includes(name)&&data.id){
        const {objects,recipe,assets,media,document,timeline,sequence,history,reference,stage,...rest}=data;
        data={...rest,objectCount:objects?.length,assetCount:assets?.length??media?.length};
      }
      if(name==='hub_blender'||name==='hub_studio_action'&&data.selection){
        if(data.selection?.scenes)data={...data,selection:{...data.selection,scenes:data.selection.scenes.map(s=>({...s,armatures:s.armatures?.map(({bones,...r})=>({...r,count:r.count??bones?.length}))}))}};
      }
      if(['hub_status','hub_run_pipeline','hub_run_status','hub_job_status'].includes(name)){
        const compact=r=>r&&JSON.parse(JSON.stringify(r,(key,v)=>['history','pipeline','definition','graph','context','nodes','nodeStates','logs','events'].includes(key)&&size(v)>1024?undefined:v));
        data=name==='hub_status'?{...data,run:compact(data.run)}:compact(data);
      }
    }
    const n=size(data);
    if(n>1500000&&data.version===1&&Array.isArray(data.objects)&&data.revision){
      const {id,name,revision,missing,canUndo,canRedo,objects}=data;
      return {id,name,revision,missing,canUndo,canRedo,compact:true,objects:objects.map(({id,name,type,parent})=>({id,name,type,parent})),
        resultId:store('result',data),chunked:true,bytes:n};
    }
    if(n>1500000||n>24000&&a.detail!=='full'&&['hub_blender','hub_status','hub_run_status','hub_job_status','hub_run_pipeline','hub_editor_update','hub_studio_edit'].includes(name)){
      const summary=Object.fromEntries(Object.entries(Array.isArray(data)?{}:data).filter(([k,v])=>size(v)<2048&&k.length<128).slice(0,20));
      const status=name==='hub_status'?data.run:data;
      if(status){
        const {id,status:state,runId,jobId,progress,completed,total,message,revision,pendingValidation}=status;
        const base={id,status:state,runId,jobId,progress,completed,total,revision,message:typeof message==='string'?message.slice(0,1024):undefined,
          pendingValidation:pendingValidation&&{requestId:pendingValidation.requestId,nodeId:pendingValidation.nodeId}};
        if(name==='hub_status')summary.run=base;
        else for(const [k,v] of Object.entries(base))if(v!=null&&size(v)<2048)summary[k]??=v;
      }
      return {...summary,resultId:store('result',data),bytes:n,chunked:true};
    }
    return data;
  }
  return {format,result,performance,clear(){cache.clear();bytes=0;}};
}
module.exports={create,match,list};
