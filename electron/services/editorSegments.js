const fs=require('fs-extra'),path=require('path'),os=require('os');
const {createHash}=require('crypto');
const clock=require('../shared/editorClock.cjs');
const {renderSequence}=require('./editorSequenceRender');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath}=require('./mediaCompositionService');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const active=new Map();
function adaptive(t){
  const available=os.freemem()/2**30;
  const complex=t.tracks.slice(1).some(tr=>['picture','overlay','title'].includes(tr.kind)&&tr.clips.length)||t.tracks[0].clips.some(c=>c.fx||c.grade);
  return available<2?360:complex||available<5||t.settings?.fps>30?640:960;
}
async function stamp(file){
  const s=await fs.stat(file,{bigint:true}).catch(()=>null);
  if(!s?.isFile())throw Error('Relink missing media before previewing.');
  return [file,s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].map(String);
}
async function prune(root){
  const entries=[];
  for(const name of await fs.readdir(root)){
    if(!/^[0-9a-f]{64}$/.test(name))continue;
    const dir=path.join(root,name);
    if(active.has(dir))continue;
    try{
      const stat=await fs.lstat(dir);
      if(!stat.isDirectory())continue;
      const meta=await fs.readJson(path.join(dir,'meta.json'));
      entries.push({dir,time:stat.mtimeMs,bytes:meta.bytes});
    }catch{}
  }
  let bytes=0;
  for(const [i,e] of entries.sort((a,b)=>b.time-a.time).entries()){
    bytes+=e.bytes;
    if((bytes>512*1024**2||i>=96)&&!active.has(e.dir))await fs.remove(e.dir).catch(()=>{});
  }
}
async function segments(doc,temp,id,probe,out,size,start,end,signal,meter){
  const root=path.join(temp,'editor-segments',id);
  await assertNoReparsePointTraversal(temp,root);
  await fs.ensureDir(root);
  const disk=await fs.statfs(root);
  if(disk.bavail*disk.bsize<64*1024**2+(end-start)/(doc.sequence.settings?.fps||30)*384000)throw Error('Free space for the preview audio or audition a shorter range.');
  const work=await fs.mkdtemp(path.join(root,'join-'));
  const t=doc.sequence,fps=t.settings?.fps||30,step=Math.round(fps*6),delivery=doc.timelineRecipe.delivery;
  const list=[],stats={size,hits:0,rendered:0};
  const pcm=meter||{post:path.join(work,'post.raw')};
  const names=Object.keys(pcm);
  const stamps=new Map();
  try{
    for(let at=start;at<end;at+=step){
      signal?.throwIfAborted();
      const stop=Math.min(end,at+step);
      const slice=require('./editorRange').windowFor(t,at,stop);
      const files=new Set([doc.asset.filePath]);
      for(const tr of slice.sequence.tracks)for(const c of tr.clips){
        if(c.filePath)files.add(c.filePath);
        if(c.grade?.lut?.filePath)files.add(c.grade.lut.filePath);
      }
      for(const f of files)if(!stamps.has(f))stamps.set(f,await stamp(f));
      const {markers,dialogueEdits,...sequence}=slice.sequence;
      const key=digest(['segment-4',size,delivery?.burnIn,sequence,slice.range,[...files].map(f=>stamps.get(f))]);
      const dir=path.join(root,key);
      await assertNoReparsePointTraversal(root,dir);
      const expected=8*(clock.sample(stop,fps)-clock.sample(at,fps));
      const index=list.length;
      async function build(){
        const scratch=await fs.mkdtemp(path.join(root,'render-'));
        try{
          const taps={pre:path.join(scratch,'pre'),post:path.join(scratch,'post')};
          const movie=path.join(scratch,'video.mp4');
          await renderSequence(sequence,doc.asset,probe,movie,{proxy:true,proxySize:size,range:slice.range,meter:taps,delivery,signal});
          const bytes=(await fs.stat(movie)).size;
          for(const f of Object.values(taps))if((await fs.stat(f)).size!==expected)throw Error('The preview mix did not match the selected frame range.');
          await fs.writeJson(path.join(scratch,'meta.json'),{bytes:bytes+expected*2,video:bytes});
          await fs.rename(scratch,dir);
        }finally{await fs.remove(scratch);}
      }
      const previous=active.get(dir)||Promise.resolve();
      const task=previous.catch(()=>{}).then(async()=>{
        signal?.throwIfAborted();
        const file=path.join(dir,'video.mp4');
        const meta=await fs.readJson(path.join(dir,'meta.json')).catch(()=>null);
        const length=f=>fs.stat(f).then(s=>s.size,()=>-1);
        if(meta&&await length(file)===meta.video&&await length(path.join(dir,'post'))===expected&&await length(path.join(dir,'pre'))===expected){
          stats.hits++;await fs.utimes(dir,new Date(),new Date()).catch(()=>{});
        }else{
          await fs.remove(dir);await build();stats.rendered++;
        }
        const dest=path.join(work,index+'.mp4');
        await fs.link(file,dest).catch(()=>fs.copyFile(file,dest));
        for(const n of names)await fs.appendFile(pcm[n],await fs.readFile(path.join(dir,n)));
      });
      active.set(dir,task);
      try{await task;}finally{if(active.get(dir)===task)active.delete(dir);}
      list.push('file '+index+'.mp4\nduration '+(stop-at)/fps);
      if(index%8===7)await prune(root);
    }
    for(const [file,old] of stamps)if(digest(old)!==digest(await stamp(file)))throw Error('Media changed while preparing playback. Try again.');
    await fs.writeFile(path.join(work,'list.txt'),list.join('\n'));
    // The concat demuxer offsets video by the first AAC encoder delay. Reset
    // packet timestamps before attaching the continuous, once-encoded PCM mix.
    await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-f','concat','-i','list.txt','-f','f32le','-ar','48000','-ac','2','-i',pcm.post,'-map','0:v:0','-map','1:a:0','-c:v','copy','-bsf:v','setts=pts=PTS-STARTPTS:dts=DTS-STARTDTS','-c:a','aac','-movflags','+faststart',out],{cwd:work,signal,errorMessage:'Could not assemble preview segments. Check disk space.'});
    return stats;
  }finally{await fs.remove(work);await prune(root);}
}
module.exports={segments,adaptive,stamp};
