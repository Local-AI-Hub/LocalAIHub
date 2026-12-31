const fs=require('fs/promises');
const path=require('path');
const {hash}=require('./server');
const {isPathInside,assertNoReparsePointTraversal}=require('../services/pathSafetyService');
const {resolveOutputFile,createMediaInspector}=require('../services/agentMediaService');

async function verify(root,target){
  if(!isPathInside(root,target)||path.relative(root,target).includes(':'))throw Error();
  await assertNoReparsePointTraversal(path.parse(root).root,target);
  const resolved=await resolveOutputFile({outputPath:target},root);
  const stat=await fs.stat(resolved);
  if(stat.nlink!==1)throw Error();
  return [stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
}

function createMedia({paths,outputs,recordings,inspect}){
  const catalog=new Map(),parts=new Map(),previews=new Map();
  let converting=false;
  const remember=(map,key,value)=>{
    if(map.size>=1024)map.delete(map.keys().next().value);
    map.set(key,value);
  };
  async function list(type,offset,device,runId){
    const recording=type==='recordings';
    const rows=recording?await recordings({offset,limit:21}):(await outputs({runId})).filter(x=>x.isFinalOutput&&(!runId||x.runId===runId)).slice(offset,offset+21);
    const items=[];
    for(const row of rows.slice(0,20)){
      if(recording&&(!row.fileExists||row.status!=='completed'))continue;
      const root=recording?paths().recordingsRoot:path.join(paths().runtimesRoot,'pipeline-runs');
      const file=row.outputPath;
      if(!isPathInside(root,file))continue;
      const bundle=row.isDirectory;
      const name=path.basename(file);
      const portable=require('../services/hyperFramesOutput');
      const hyper=bundle&&!!row.artifact?.hyperFramesProject;
      const target=bundle?path.join(file,hyper?portable.marker:'manifest.json'):file;
      try{
        const stamp=await verify(root,target);
        const id=hash(JSON.stringify([device,type,row.id,file,stamp]));
        const collection=bundle&&row.kind==='collection';
        const available=!bundle||!!row.manifestPath||collection||hyper;
        if(available)remember(catalog,id,{device,recording,file,root,target,stamp,bundle,collection,name,hyper});
        items.push({id,name:name+(bundle?'.zip':''),available,seconds:Number(row.durationSeconds)||0,bytes:Number(row.sizeBytes)||0,mode:recording?row.mode:undefined,preview:!bundle&&/\.(png|jpe?g|webp|gif|bmp|mp4|mov|mkv|webm|avi)$/i.test(name)});
      }catch{/* Ignore missing or unsafe records. */}
    }
    return {items,next:rows.length>20?offset+20:-1};
  }
  async function open(route,{id,offset},guard,device){
    if(route==='download'){
      const preview=previews.get(id);
      if(preview&&preview.device===device&&preview.until>Date.now()){
        if(offset>preview.bytes.length||preview.stamp!==await verify(preview.root,preview.target))throw Error();
        return {offset,total:preview.bytes.length,data:preview.bytes.subarray(offset,offset+1048576).toString('base64')};
      }
      const part=parts.get(id);
      if(!part||part.device!==device||part.stamp!==await verify(part.root,part.target))throw Error();
      const handle=await fs.open(part.target,'r');
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.nlink!==1||part.stamp!==[stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':')||offset>stat.size)throw Error();
        const {buffer,bytesRead}=await handle.read(Buffer.alloc(Math.min(1048576,stat.size-offset)),0,Math.min(1048576,stat.size-offset),offset);
        guard();
        if(part.stamp!==await verify(part.root,part.target))throw Error();
        return {offset,total:stat.size,data:buffer.subarray(0,bytesRead).toString('base64')};
      }finally{await handle.close();}
    }
    const entry=catalog.get(id);
    if(!entry||entry.device!==device||entry.stamp!==await verify(entry.root,entry.target))throw Error();
    const {root,file,target,bundle,collection,name}=entry;
    if(route==='modelPreview'){
      if(converting||entry.recording||bundle||!name.toLowerCase().endsWith('.glb'))throw Error();
      converting=true;
      try{
        const handle=await fs.open(target,'r');
        let source;
        try{
          const s=await handle.stat();
          if(!s.isFile()||s.size>16777216||entry.stamp!==[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':'))throw Error();
          source=Buffer.alloc(s.size);
          if((await handle.read(source,0,s.size,0)).bytesRead!==s.size)throw Error();
        }finally{await handle.close();}
        if(entry.stamp!==await verify(root,target))throw Error();
        guard();
        const bytes=require('./modelPreview').convert(source);
        const key=hash(JSON.stringify(['mesh',id,entry.stamp]));
        if(previews.size>=2)previews.delete(previews.keys().next().value);
        const ticket=Symbol();
        previews.set(key,{...entry,bytes,ticket,until:Date.now()+120000});
        const cleanup=setTimeout(()=>{if(previews.get(key)?.ticket===ticket)previews.delete(key);},120000);
        cleanup.unref();
        return {id:key,bytes:bytes.length};
      }finally{converting=false;}
    }
    if(route==='preview'){
      if(bundle)throw Error();
      const {resolveFfmpegPath,resolveFfprobePath}=require('../services/mediaCompositionService');
      const inspector=inspect||createMediaInspector({runsRoot:()=>root,ffmpegPath:resolveFfmpegPath,ffprobePath:resolveFfprobePath});
      return (await inspector({id,outputPath:file},{preview:true})).preview;
    }
    const files=[];
    async function add(relative,source,sha256){
      const stamp=await verify(root,source);
      guard();
      const key=hash(JSON.stringify([id,relative,stamp]));
      remember(parts,key,{device,target:source,stamp,root});
      files.push({id:key,name:relative,sha256,bytes:(await fs.stat(source)).size});
    }
    if(!bundle)await add(name,file);
    else if(entry.hyper){
      const manifest=JSON.parse(await fs.readFile(target,'utf8'));
      if(manifest.version!==1||!manifest.files?.length||manifest.files.length>512)throw Error();
      const {computeFileSha256}=require('../services/downloadIntegrityService');
      for(const {name:n,sha256} of manifest.files){
        if(typeof n!=='string'||/[\\:]/.test(n)||n.split('/').some(p=>!p||p==='.'||p==='..'))throw Error();
        const source=path.join(file,n);
        await verify(file,source);
        if(await computeFileSha256(source)!==sha256)throw Error();
        await add(n,source,sha256);
      }
      await add(path.basename(target),target);
    }else if(collection){
      const manifest=JSON.parse(await fs.readFile(target,'utf8'));
      if(manifest.kind!=='collection'||!manifest.items?.length||manifest.items.length>128)throw Error();
      const safeItems=[];
      const seen=new Set();
      for(const item of manifest.items){
        const names=[item.relativeArtifactPath,...(item.relativeMetadataPaths||[])].map(n=>n.replaceAll('\\','/'));
        for(const n of names){
          if(!/^items\/[\p{L}\p{N} _./()-]+$/u.test(n)||n.split('/').some(p=>!p||p==='.'||p==='..')||files.length>=512)throw Error();
          if(!seen.has(n)){await add(n,path.join(file,n));seen.add(n);}
        }
        safeItems.push({relativeArtifactPath:names[0],relativeMetadataPaths:names.slice(1)});
      }
      files.push({name:'manifest.json',inline:JSON.stringify({kind:'collection',items:safeItems})});
    }else{
      const bake=await require('../services/blenderBakeOutput').discover(file);
      for(const [n,digest] of Object.entries(bake.blenderBake.files))await add(n,path.join(file,n),digest);
    }
    return {files,zip:!!bundle};
  }
  return {list,open,close(){parts.clear();catalog.clear();previews.clear();}};
}
module.exports={createMedia,verify};
