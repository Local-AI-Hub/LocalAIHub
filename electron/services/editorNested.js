const fs=require('fs-extra'),path=require('path'),{randomUUID}=require('crypto');
const {hash}=require('./photoTiles');
const {stamp}=require('./editorSegments');
const {duration}=require('../shared/editorTimeline.cjs');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {probeVideoFile}=require('./mediaCompositionService');
const running=new Map();

// Resolve live references on a private render tree. Saved projects never own
// a cache path. Include transitive revisions and source identities in the key.
async function resolve(project,read,temp,signal){
  if(!project.working.timelineRecipe||!project.working.sequence.tracks.some(tr=>tr.clips.some(c=>c.nestedId)))return project;
  const root=path.join(temp,'live-sequences');
  await assertNoReparsePointTraversal(temp,root);await fs.ensureDir(root);
  const active=new Set(),done=new Map(),revisions=new Map(),children=new Map();
  async function visit(p){
    if(active.has(p.id)||active.size>=8||done.size>=64)throw Error('Remove circular or excessively deep timeline links.');
    active.add(p.id);
    const doc=structuredClone(p.working),t=doc.sequence;
    for(const c of t.tracks.flatMap(tr=>tr.clips)){
      if(!c.nestedId)continue;
      signal?.throwIfAborted();
      if(!children.has(c.nestedId))children.set(c.nestedId,await read(c.nestedId));
      const child=children.get(c.nestedId);
      revisions.set(child.id,child.revision);
      if(!child.working.timelineRecipe||child.draft)throw Error('Restore the saved nested timeline.');
      const src=child.working.sequence;
      if((src.settings?.fps||30)!==(t.settings?.fps||30)||src.color?.output==='pq')throw Error('Use matching timebases and SDR child output for live nesting.');
      if(c.inFrame+c.frames>duration(src))throw Error('The nested sequence is shorter than its trim. Shorten the placement.');
      if(!done.has(child.id)){
        const nested=await visit(child);
        const files=new Set([nested.asset.filePath]);
        for(const tr of nested.sequence.tracks)for(const clip of tr.clips){
          if(clip.filePath)files.add(clip.filePath);
          if(clip.grade?.lut)files.add(clip.grade.lut.filePath);
        }
        const key=hash(["color3",child.id,child.revision,nested.sequence,await Promise.all([...files].map(stamp))]);
        const target=path.join(root,key+'.mkv');
        await assertNoReparsePointTraversal(root,target);
        if(!running.has(key))running.set(key,(async()=>{
          if(await fs.pathExists(target))return;
          const tmp=path.join(root,randomUUID()+'.mkv');
          try{
            const probe=await probeVideoFile(nested.asset.filePath);
            const size=src.settings||probe;
            const disk=await fs.statfs(root);
            if(disk.bavail*disk.bsize<256*1024**2+size.width*size.height*duration(src)*4)throw Error('Free disk space or shorten the nested sequence before preparing its lossless cache.');
            await require('./editorSequenceRender').renderSequence(nested.sequence,nested.asset,probe,tmp,{signal,master:'nested',delivery:{burnIn:nested.timelineRecipe.delivery?.burnIn}});
            if((await read(child.id)).revision!==child.revision)throw Error('Nested sequence changed. Retry playback.');
            await fs.rename(tmp,target);
          }finally{await fs.remove(tmp);}
        })().finally(()=>running.delete(key)));
        await running.get(key);done.set(child.id,target);
      }
      c.filePath=done.get(child.id);
    }
    active.delete(p.id);return doc;
  }
  const working=await visit(project);
  for(const [id,revision] of revisions)if((await read(id)).revision!==revision)throw Error('Nested sequence changed. Retry playback.');
  const entries=[];
  for(const n of await fs.readdir(root))if(/^[a-f0-9]{64}\.mkv$/.test(n)){
    const f=path.join(root,n),s=await fs.lstat(f).catch(()=>null);
    if(s?.isFile())entries.push({f,size:s.size,time:s.mtimeMs});
  }
  let bytes=0;
  for(const e of entries.sort((a,b)=>b.time-a.time))if((bytes+=e.size)>4*1024**3&&!Array.from(done.values()).includes(e.f)&&Date.now()-e.time>3600000)await fs.remove(e.f).catch(()=>{});
  return {...project,working};
}
module.exports={resolve};
