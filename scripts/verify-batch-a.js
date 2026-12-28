const fs=require('fs-extra'),path=require('path'),assert=require('node:assert/strict');
const {randomUUID}=require('crypto');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'hub-lifecycle-'));
const paths={root,configRoot:root,projectsRoot:root,toolsRoot:root,runtimesRoot:root,tempRoot:root};
Object.assign(require('../electron/services/configService'),{getAppPaths:()=>paths,ensureStorage:async()=>paths});
const {studio,pipelineStudio}=require('../electron/services/studioService');
const store=require('../electron/services/pipelineStoreService');
const output=require('../electron/services/pipelineOutputStoreService');
let run=null;
const bytes=x=>Buffer.byteLength(JSON.stringify(x));
const schema=require('../electron/shared/pipelineSchema.cjs');
const deps={studio,store,schema,execution:{getActiveRunSnapshot:()=>run},readConfig:async()=>({}),
 listOutputs:(runId,outputId)=>output.listPipelineOutputs({runId,outputId}),
 editorInventory:async()=>[{id:'blender',installed:true,status:'ready'},{id:'humanoit',installed:true,status:'setup required'}],
 blender:()=>({id:'job',selection:{id:'file',scenes:[{armatures:Array.from({length:6},()=>({name:'arm',bones:Array(260).fill({name:'a'.repeat(108)})}))}]}}),
 editorProjects:{change:async a=>a.action==='footage'?{shots:[{index:0,thumbnail:'data:image/jpeg;base64,YWJj'}]}:{id:'video',revision:3,recipe:{data:'x'.repeat(61000)}}}};
const {dispatch}=require('../electron/agent/operations.cjs').createOperations(deps);
async function main(){
 const life=(kind,targetId,confirmation)=>dispatch('hub_lifecycle',{kind,targetId,action:'delete',...(confirmation?{confirmation}:{})});
 run={runId:'r',status:'completed',nodeStates:{data:'x'.repeat(117000)}};
 for(const [name,args] of [['hub_status',{}],['hub_blender',{action:'status'}],['hub_editor_update',{projectId:'v',revision:2,action:'undo'}]]){
  const compact=await dispatch(name,args),full=await dispatch(name,{...args,detail:'full'});
  console.log(name,bytes(full),bytes(compact));assert(bytes(compact)<5000&&bytes(full)>60000);
 }
 const footage=await dispatch('hub_editor_update',{projectId:'v',revision:2,action:'footage',thumbnailIndex:0});
 assert(!footage.shots[0].thumbnail&&footage.preview.data==='YWJj');
 assert((await dispatch('hub_diagnostics',{toolId:'blender'})).ready);
 assert(!(await dispatch('hub_diagnostics',{toolId:'humanoit'})).ready);
 const a=await studio({action:'create',name:'Original'}),b=await pipelineStudio({action:'create',name:'Copy'});
 const page=await dispatch('hub_studio_read',{query:'copy',limit:1});assert.equal(page.projects[0].id,b.id);
 const preview=await life('studio',b.id);
 await assert.rejects(life('studio',a.id,preview.confirmation));
 await assert.rejects(life('studio','../foo'));
 run.status='running';await assert.rejects(life('studio',a.id));run.status='completed';

 const file=path.join(root,'studio-3d',b.id+'.json'),record=await fs.readJson(file);
 record.disposable.created-=3*86400000;await fs.writeJson(file,record);
 const expire=()=>dispatch('hub_lifecycle',{action:'retention',days:2});
 assert.equal((await expire()).rows.length,1);
 const promote={action:'promote',kind:'studio',targetId:b.id};
 await dispatch('hub_lifecycle',{...promote,confirmation:(await dispatch('hub_lifecycle',promote)).confirmation});
 assert.equal((await expire()).rows.length,0);
 const doomed=await pipelineStudio({action:'create',name:'Disposable'});
 const owned=path.join(root,'studio-3d',doomed.id+'.json');
 const doc=await fs.readJson(owned);doc.disposable.created-=4*86400000;
 await fs.writeJson(owned,doc);
 await fs.writeJson(path.join(root,'studio-retention.json'),{days:2});
 await require('../electron/services/managedRemoval').sweep();
 assert(!await fs.pathExists(owned)&&await fs.pathExists(file));
 const old=await life('studio',b.id);
 await studio({action:'update',projectId:b.id,revision:b.revision,operations:[{op:'scene',patch:{name:'Updated'}}]});
 await assert.rejects(life('studio',b.id,old.confirmation));
 const id=randomUUID(),editor=path.join(root,'editors',id+'.json');
 await fs.outputJson(editor,{id,working:{name:'Linked',projectId:b.id}});
 await assert.rejects(life('studio',b.id),/referenced/);
 const pipe=path.join(root,'pipelines','demo.json');
 await fs.outputJson(pipe,{id:'demo',name:'Demo',nodes:[],edges:[]});
 const outside=path.join(root,'external.txt');
 await fs.outputFile(outside,'never delete');
 const fake=randomUUID(),link=path.join(root,'editors',fake+'.json');
 await fs.symlink(root,link,'junction');
 try{await assert.rejects(life('editor',fake));assert(await fs.pathExists(outside));}finally{await fs.unlink(link);}
 const saved=path.join(root,'pipeline-runs','run1','outputs','test.txt');
 await fs.outputFile(saved,'saved');
 const out=(await deps.listOutputs())[0];assert(out);
 await fs.outputJson(editor,{id,working:{name:'Linked',filePath:saved}});
 await assert.rejects(life('output',out.id),/referenced/);
 for(const [kind,key] of [['editor',id],['studio',b.id],['pipeline','demo'],['output',out.id]]){
   const dry=await life(kind,key),done=await life(kind,key,dry.confirmation);
   assert(await fs.pathExists(path.join(done.recovery[0],'0')));
   assert(!await fs.pathExists(dry.rows[0].files[0]));
 }
 assert.equal((await studio({action:'open',projectId:a.id})).revision,1);
 const video=schema.createNode('videoInput',{config:{filePath:path.join(root,'missing.mp4')}}),dest=schema.createNode('videoOutput');
 const media=schema.createEmptyPipeline({nodes:[video,dest],edges:[schema.createEdge(video.id,'video',dest.id,'video')]});
 const result=await require('../electron/services/pipelinePreflight').inspect(schema.analyzePipeline(media),media);
 assert(!result.executable&&result.readiness.some(i=>i.message.includes('missing')));
 const input=schema.createNode('studioScene',{config:{projectId:a.id}}),body=schema.createNode('bodyMotion',{config:{objectId:'missing',options:{invalid:true}}}),text=schema.createNode('textOutput');
 const definition=schema.createEmptyPipeline({nodes:[input,body,text],edges:[schema.createEdge(input.id,'scene',body.id,'scene'),schema.createEdge(body.id,'report',text.id,'text')]});
 const check=async()=>require('../electron/services/pipelinePreflight').inspect(schema.analyzePipeline(definition),definition);
 const bad=await check();assert(!bad.executable&&bad.issues.some(i=>/actor/.test(i.message))&&bad.issues.some(i=>/invalid/.test(i.message)));
 const model={id:0,name:'mixamorig:Hips'},bones=[model,{id:1,name:'Spine'},{id:2,name:'mixamorig:LeftHandIndex1'}];
 const map=require('../electron/services/studioTransfer').mpfb({bones,map:{hips:0,spine:1}},['root','spine05','spine04','spine03','spine02','spine01','finger2-1.L'].map(name=>({name,id:name})));
 assert.equal(map.entries.length,7);assert.equal(map.entries.filter(e=>e.from===1).reduce((s,e)=>s+e.weight,0),1);
 console.log('Recovery, validation, dependencies, retention and mapping passed');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.remove(root));
