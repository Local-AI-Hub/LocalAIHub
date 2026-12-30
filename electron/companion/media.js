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
  const catalog=new Map(),parts=new Map();
  const remember=(map,key,value)=>{
    if(map.size>=1024)map.delete(map.keys().next().value);
    map.set(key,value);
  };
  async function list(type,offset){
    const recording=type==='recordings';
    const rows=recording?await recordings({offset,limit:21}):(await outputs()).filter(x=>x.isFinalOutput).slice(offset,offset+21);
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
        const id=hash(JSON.stringify([type,row.id,file,stamp]));
        const collection=bundle&&row.kind==='collection';
        const available=!bundle||!!row.manifestPath||collection||hyper;
        if(available)remember(catalog,id,{file,root,target,stamp,bundle,collection,name,hyper});
        items.push({id,name:name+(bundle?'.zip':''),available,seconds:Number(row.durationSeconds)||0,bytes:Number(row.sizeBytes)||0,mode:recording?row.mode:undefined,preview:!bundle&&/\.(png|jpe?g|webp|gif|bmp|mp4|mov|mkv|webm|avi)$/i.test(name)});
      }catch{/* Ignore missing or unsafe records. */}
    }
    return {items,next:rows.length>20?offset+20:-1};
  }
  async function open(route,{id,offset},guard){
    if(route==='download'){
      const part=parts.get(id);
      if(!part||part.stamp!==await verify(part.root,part.target))throw Error();
      const handle=await fs.open(part.target,'r');
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.nlink!==1||part.stamp!==[stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':')||offset>stat.size)throw Error();
        const {buffer,bytesRead}=await handle.read(Buffer.alloc(Math.min(1048576,stat.size-offset)),0,Math.min(1048576,stat.size-offset),offset);
        return {offset,total:stat.size,data:buffer.subarray(0,bytesRead).toString('base64')};
      }finally{await handle.close();}
    }
    const entry=catalog.get(id);
    if(!entry||entry.stamp!==await verify(entry.root,entry.target))throw Error();
    const {root,file,target,bundle,collection,name}=entry;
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
      remember(parts,key,{target:source,stamp,root});
      files.push({id:key,name:relative,sha256});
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
  return {list,open,close(){parts.clear();catalog.clear();}};
}
module.exports={createMedia,verify};
