const {randomUUID:id}=require('crypto');
const timeline=require('../shared/editorTimeline.cjs');
const assets=require('./editorAssets');
const {runCommand}=require('./commandService');
const {resolveFfprobePath}=require('./mediaCompositionService');
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
function normalize(rows,media,old=[]){
  if(!Array.isArray(rows)||rows.length>512)throw Error('Use up to 512 shot cards.');
  const used=new Set(),bin=new Map(media.map(a=>[a.id,a]));
  function list(values,types){
    if(!Array.isArray(values)||values.length>100||values.some(k=>!types.includes(bin.get(k)?.kind)))
      throw Error('Choose up to 100 compatible items from this media bin.');
    return [...new Set(values)];
  }
  return rows.map(row=>{
    const key=row.id??id(),prior=old.find(x=>x.id===key);
    if(!uuid.test(key)||used.has(key))throw Error('Give each shot a unique ID.');
    used.add(key);
    const {frames,selected='',fit='exact',voice='',approved=false}=row;
    if(!Number.isInteger(frames)||frames<1||frames>2592000||!['exact','trim','retime','freeze'].includes(fit))
      throw Error('Choose a positive whole frame count and a valid take length policy.');
    const takes=list(row.takes??[],['image','video']),references=list(row.references??[],['image','video','audio']);
    if((prior?.placed&&!takes.includes(prior.placed))||(selected&&!takes.includes(selected))||(approved&&!selected))throw Error('Select a candidate before approving it.');
    if(voice)list([voice],['audio']);
    const title=String(row.title||'Untitled shot'),narration=String(row.narration||'');
    if(title.length>300||narration.length>4000)throw Error('Keep shot titles under 301 characters and narration within 4,000 characters.');
    return {id:key,title,narration,frames,takes,references,selected,approved:approved===true,fit,voice,
      ...(prior?.placementId?{placementId:prior.placementId,placed:prior.placed}:{}),
      ...(prior?.voicePlacementId?{voicePlacementId:prior.voicePlacementId}:{})};
  });
}
function dependencies(board){
  return new Set((board||[]).flatMap(s=>[...s.takes,...s.references,s.voice]).filter(Boolean));
}
async function apply(doc,d,projectId,tempRoot){
  if(!doc.timelineRecipe)throw Error('Open a video timeline first.');
  const t=doc.sequence,fps=t.settings?.fps||30,media=await assets.inspect(doc);
  const old=doc.shotBoard||[];
  let rows=d.cards??old;
  if(d.plan){
    const scenes=d.plan.scenes;
    if(!Array.isArray(scenes)||!scenes.length)throw Error('Choose a scene plan with a scenes array.');
    rows=[...rows,...scenes.map((s,i)=>({title:String(s.title||s.sceneConcept||s.meaningIntent||s.sceneId||'Shot '+(i+1)).slice(0,300),
      narration:s.narrationExcerpt||s.narrationDraft||s.narration||'',
      frames:Math.round(fps*(s.durationSeconds??(s.endSeconds>s.startSeconds?s.endSeconds-s.startSeconds:3)))}))];
  }
  const cards=normalize(rows,media,old);
  if(old.some((s,i)=>s.placementId&&(cards[i]?.id!==s.id||cards[i].frames!==s.frames||cards[i].voice!==s.voice)))
    throw Error('Keep placed shots in order with their original duration and narration audio. Edit timing on the timeline.');
  const {mode}=d;
  const shot=cards.find(s=>s.id===d.shotId);
  if(mode==='save'){doc.shotBoard=cards;return;}
  const cache=new Map();
  function get(key){
    const a=media.find(x=>x.id===key);
    if(!a||a.missing)throw Error('Select an available take or relink the missing source.');
    return a;
  }
  async function length(a){
    if(!cache.has(a.id)){
      const out=await runCommand(resolveFfprobePath(),['-v','error','-protocol_whitelist','file,pipe','-select_streams',a.kind==='audio'?'a:0':'v:0',
        '-show_entries','stream=duration:format=duration','-of','json',a.filePath],{errorMessage:'Could not read the selected take.'});
      const data=JSON.parse(out.stdout),seconds=Number(data.streams?.[0]?.duration)||Number(data.format?.duration);
      if(!data.streams?.length||!(seconds>0))throw Error('Choose a take with a readable duration.');
      cache.set(a.id,Math.max(1,Math.round(seconds*fps)));
    }
    return cache.get(a.id);
  }
  async function picture(s,frames){
    const a=get(s.selected),clip={filePath:a.filePath,inFrame:0,frames};
    if(a.kind==='image')return clip;
    const n=await length(a);
    if(s.fit==='freeze')clip.freeze=true;
    else if(n!==frames){
      if(s.fit==='retime'&&n/frames>=.25&&n/frames<=4)clip.speed=n/frames;
      else if(s.fit!=='trim'||n<frames)throw Error(s.title+' needs '+frames+' frames. This take has '+n+'. Trim a longer take, retime within 0.25–4×, freeze the first frame or choose another take.');
    }
    return clip;
  }
  async function append(seq,s){
    const clip={id:id(),...await picture(s,s.frames),start:timeline.neutral,end:timeline.neutral};
    seq.tracks[0].clips.push(clip);
    s.placementId=clip.id;s.placed=s.selected;
    if(s.voice){
      const a=get(s.voice),n=await length(a);
      if(n>s.frames)throw Error('Narration for '+s.title+' is longer than the shot. Shorten the recording or extend the card.');
      const tr=seq.tracks[1];
      if(tr.locked)throw Error('Unlock the narration track before building.');
      s.voicePlacementId=id();
      tr.clips.push({id:s.voicePlacementId,filePath:a.filePath,inFrame:0,at:0,frames:n,syncId:clip.id,syncOffset:0});
    }
  }
  if(mode==='audition'){
    if(!shot)throw Error('Choose a shot to preview.');
    const seq={id:id(),settings:t.settings,autoLength:true,tracks:['visual','narration','music'].map(kind=>({id:id(),kind,clips:[]}))};
    await append(seq,shot);
    return require('./editorRange').audition({...doc,sequence:timeline.validate(seq)},projectId,tempRoot,
      {startFrame:0,endFrame:Math.min(shot.frames,Math.floor(30*fps))});
  }
  const before=structuredClone(t),track=t.tracks[0];
  if(track.locked)throw Error('Unlock the main picture track first.');
  if(mode==='build'){
    const pending=cards.filter(s=>!s.placementId);
    if(!pending.length||pending.some(s=>!s.approved))throw Error('Choose and approve a take for each new shot before appending.');
    for(const s of pending)await append(t,s);
    if(!before.tracks[0].clips.length)t.autoLength=true;
  }else if(mode==='replace'){
    if(!shot?.approved||!shot.placementId)throw Error('Approve a replacement for a placed shot.');
    const c=track.clips.find(c=>c.id===shot.placementId);
    if(!c||c.gap||c.compound||c.multicam||c.fx?.ramp||c.filePath!==media.find(a=>a.id===shot.placed)?.filePath)
      throw Error('This placement was removed, replaced or converted on the timeline. Keep that edit or undo it before swapping.');
    const next=await picture(shot,c.frames);
    delete c.speed;delete c.freeze;
    Object.assign(c,next);
    shot.placed=shot.selected;
  }else throw Error('Choose a shot board action.');
  const checked=timeline.validate(t);
  timeline.keepLockedCuts(before,checked);
  await require('./editorTrimHandles').checkSourceHandles(before,checked,doc.asset.filePath);
  doc.sequence=checked;doc.shotBoard=cards;
  assets.normalizedBin(doc);
}
module.exports={apply,dependencies,normalize};

