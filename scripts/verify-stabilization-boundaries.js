const assert=require('node:assert/strict');
const fs=require('fs-extra'),os=require('os'),path=require('path'),{execFileSync}=require('child_process');
const models=require('../electron/services/modelService');
const {buildSelectedCatalogItem}=require('../electron/shared/modelArtifactSelection.cjs');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const {indexWebm}=require('../electron/services/webmSeek');
const ff=(...args)=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true});
async function recordings(root){
 for(const video of [false,true]){
  const file=path.join(root,video?'screen.webm':'audio.webm');
  ff(...(video?['-f','lavfi','-i','testsrc2=size=160x90:duration=2']:[]),
    '-f','lavfi','-i','sine=duration=2',...(video?['-c:v','libvpx']:[]),'-c:a','libopus','-live','1',file);
  const inspect=()=>JSON.parse(execFileSync(ffprobePath,['-v','error','-show_entries','format=duration:stream=codec_name','-of','json',file],{windowsHide:true}));
  const before=inspect();assert(!before.format.duration);
  assert(await indexWebm(file));const after=inspect();
  assert.deepEqual(after.streams,before.streams);assert(Math.abs(after.format.duration-2)<.05);
  assert(ff('-i',file,'-ss','1.2','-t','0.2','-map','0:a:0','-f','s16le','-').length>0);
  assert.equal(await indexWebm(file),false);
 }
 const bad=path.join(root,'broken.webm');
 await fs.writeFile(bad,'unreadable');
 await assert.rejects(indexWebm(bad));assert.equal(await fs.readFile(bad,'utf8'),'unreadable');
}
async function inventory(root){
 const tool={id:'upscayl',name:'Upscayl',appDir:root,modelManager:{enabled:true,targetLayout:{basePath:'app-dir',directories:{Upscaler:'models'}}}};
 const dir=path.join(root,'models');
 for(const name of ['a/demo.bin','a/demo.param','b/demo.bin','b/demo.param','orphan.param','lone.bin'])
  await fs.outputFile(path.join(dir,name),'12345');
 const items=await models.listDownloadedModels(tool,{forceRefresh:true});
 assert.equal(items.length,4);assert.equal(items.filter(m=>m.pairedFiles).length,2);
 const m=items.find(m=>m.path===path.join(dir,'a','demo.bin'));
 assert.equal(m.sizeBytes,10);
 await assert.rejects(models.deleteModel(tool,{...m,pairedFiles:undefined}),/confirm/);
 assert(m.pairedFiles.every(f=>fs.existsSync(f)));
 await models.deleteModel(tool,m);assert(m.pairedFiles.every(f=>!fs.existsSync(f)));
 assert(fs.existsSync(path.join(dir,'b','demo.bin'))&&fs.existsSync(path.join(dir,'b','demo.param')));
}
async function catalog(root){
 const t=models._test;
 const tool={id:'comfyui',appDir:root,modelManager:{enabled:true,targetLayout:{basePath:'app-dir',directories:{Checkpoint:'checkpoints',LoRA:'loras',Embedding:'embeddings'}}}};
 const detail={id:'example/mixed',cardData:{base_model:'Qwen-Image'},siblings:['checkpoint.safetensors','lora/style.safetensors','embeddings/test.safetensors'].map(rfilename=>({rfilename,size:2e9}))};
 const files=t.collectHuggingFaceDownloadFiles(detail,'all',tool);
 const hw={disks:[],hardware:{vramMb:6144}};
 const card=t.buildHuggingFaceRepositoryResult(detail,files[0],tool,new Set(),hw,null,null,files);
 for(const type of ['LoRA','Checkpoint','Embedding']){
  const choice=card.artifactChoices.find(c=>c.payload?.modelType===type);
  const item=buildSelectedCatalogItem(card,choice.id);
  assert(item.catalogContext.includes(item.sourceArtifactPath));
  assert.deepEqual(item.downloadPlan.requiredArtifacts,[item.sourceArtifactPath]);
  assert.equal(item.downloadTarget,item.downloadPlan.targetDirectory);
 }
 const original=global.fetch,logger={info:async()=>{},warn:async()=>{}};
 let pages=0,details=0,artwork=0,active=0,peak=0;
 try{
  t.clearAllModelManagerCaches();
  global.fetch=async input=>{
   const u=new URL(input);
   await new Promise(r=>setTimeout(r,10));
   if(u.pathname==='/api/models'){
    pages++;assert.equal(u.searchParams.get('sort'),'createdAt');assert.equal(u.searchParams.get('direction'),'-1');
    return Response.json([]);
   }
   if(u.pathname.startsWith('/api/models/')){
    details++;const id=u.pathname.slice(12);
    return Response.json({id,siblings:['state_dict.bin','compression_state_dict.bin','README.md'].map(rfilename=>({rfilename,size:2e9}))});
   }
   artwork++;peak=Math.max(peak,++active);await new Promise(r=>setTimeout(r,20));active--;return new Response('');
  };
  const search=(tool,query)=>t.searchHuggingFaceModels(tool,{query,modelType:'all',taskType:'all',source:'huggingface',limit:12,sort:'newest'},new Set(),hw,logger);
  await search(tool,'');await search(tool,'sample');assert(pages>=2);
  const audio={id:'audiocraft-webui',appDir:root};
  for(const label of ['cold','warm']){
   const now=performance.now();const result=await search(audio,'');
   assert(result.items.length);console.log(label,{ms:Math.round(performance.now()-now),pages,details,artwork,peak});
  }
  assert(peak>1&&peak<=4);
 }finally{global.fetch=original;t.clearAllModelManagerCaches();}
}
function controls(){
 function load(file){
  const code=require('esbuild').transformSync(fs.readFileSync(file,'utf8'),{loader:'jsx',format:'cjs'}).code;
  const mod={exports:{}};
  new Function('require','module','exports',code)(require('module').createRequire(path.resolve(file)),mod,mod.exports);
  return mod.exports;
 }
 const Field=load('src/components/IntegerField.jsx').default;
 const saved=[];
 for(const [value,key] of [['-1','Enter'],['','Tab'],['150','Tab'],['250','Escape'],['158','Enter']]){
  const props=Field({value:1,onCommit:n=>saved.push(n)}).props;
  const field={value,validity:{valid:true},get valueAsNumber(){return this.value===''?NaN:Number(this.value);},blur(){props.onBlur({currentTarget:this});}};
  if(key==='Tab')field.blur();else props.onKeyDown({key,currentTarget:field,preventDefault(){},stopPropagation(){}});
 }
 assert.deepEqual(saved,[-1,150,158]);
 const ui=load('src/lib/pipeline-ui.js');
 const a=ui.createPositionedNode('videoInput'),b=ui.createPositionedNode('trimMedia',[a]);
 const before=JSON.stringify([a,b]);
 const c=ui.createPositionedNode('imageInput',[a,b],new Map([[a.id,{height:440}],[b.id,{height:490}]]));
 assert(c.position.y>=a.position.y+440+40);assert.equal(JSON.stringify([a,b]),before);
}
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-boundaries-'));
 try{controls();await inventory(root);await catalog(root);await recordings(root);console.log('Boundary checks passed');}
 finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
