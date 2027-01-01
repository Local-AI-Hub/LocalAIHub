const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const {duration,neutral,validate}=require('../shared/editorTimeline.cjs');
const {convert}=require('../shared/editorClock.cjs');
const {probeVideoFile}=require('./mediaCompositionService');

async function checkLinks(t,parent,read){
  const active=new Set([parent]),done=new Set(),children=new Map();
  async function visit(sequence){
    for(const c of sequence?.tracks.flatMap(tr=>tr.clips)||[]){
      const id=c.nestedId||c.compound?.projectId;
      if(!id)continue;
      if(active.has(id))throw Error('A compound cannot contain its own project, including through other sequences.');
      if(!children.has(id))children.set(id,await read(id));
      if(c.nestedId){
        const linked=children.get(id),t=linked.working.sequence;
        if(!linked.working.timelineRecipe||linked.draft||t.color?.output==='pq'||(sequence.settings?.fps||30)!==(t.settings?.fps||30))throw Error('Choose a saved SDR child timeline with the same frame rate.');
        if(c.inFrame+c.frames>duration(t))throw Error('Shorten the placement to fit the live child sequence.');
      }
      if(done.has(id))continue;
      if(done.size+active.size>256)throw Error('Use fewer linked projects in this sequence.');
      const child=children.get(id);
      if(!child.working.timelineRecipe||child.draft)throw Error('Choose a saved timeline for the compound.');
      active.add(id);
      await visit(child.working.sequence);
      active.delete(id);done.add(id);
    }
  }
  await visit(t);
}

// A placement pins a rendered revision. Never overwrite old snapshots on
// refresh: other projects, saved versions and undo may still reference them.
async function prepare({parent,recipe,child,refresh,root,read,render}){
  const t=recipe.timeline,tr=t?.tracks[0],src=child.working.sequence;
  if(!tr||tr.locked||!child.working.timelineRecipe||child.draft)throw Error('Choose a saved video sequence and unlock the parent picture track.');
  if(src.color?.output==='pq')throw Error('Use an SDR child sequence for a compound clip.');
  const fps=t.settings?.fps||30,frames=convert(duration(src),src.settings?.fps||30,fps);
  if(!frames)throw Error('Add media to the child timeline first.');
  const dir=path.join(root,'editor-assets','compounds');
  await assertNoReparsePointTraversal(root,dir);
  const filePath=path.join(dir,child.id+'-'+child.revision+'-'+Math.round(fps*1000)+'.mov');
  await assertNoReparsePointTraversal(root,filePath);
  const compound={projectId:child.id,revision:child.revision,name:child.working.name};
  if(refresh){
    const placements=tr.clips.filter(c=>c.compound?.projectId===child.id);
    if(!placements.length)throw Error('Choose a child sequence already placed in this project.');
    for(const c of placements){
      if(c.inFrame+c.frames>frames)throw Error('The updated child is shorter than a placed trim. Shorten the parent clip first.');
      Object.assign(c,{compound,filePath});
    }
  }else{
    const gap=duration(t)-tr.clips.reduce((s,c)=>s+c.frames,0);
    if(gap>0)tr.clips.push({id:randomUUID(),gap:true,inFrame:0,filePath:null,frames:gap,start:neutral,end:neutral});
    tr.clips.push({id:randomUUID(),compound,filePath,inFrame:0,frames,start:neutral,end:neutral});
  }
  recipe.timeline=validate(t);
  await checkLinks(recipe.timeline,parent.id,read);
  if(await fs.pathExists(filePath)){
    if((await probeVideoFile(filePath)).frameCount!==frames)throw Error('The compound media is incomplete. Save a new child revision and refresh.');
    return;
  }
  await fs.ensureDir(dir);
  const temp=path.join(dir,randomUUID()+'.mov');
  try{
    await render(temp,fps);
    if((await probeVideoFile(temp)).frameCount!==frames)throw Error('The compound render has an unexpected frame count.');
    await fs.rename(temp,filePath);
  }finally{await fs.remove(temp);}
}
module.exports={prepare,checkLinks};
