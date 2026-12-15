const {randomUUID}=require('crypto');
const {validate,positions}=require('../shared/editorTimeline.cjs');

function compositionEdit(items,visualTrack,audio,profile){
  const {width,height,encodedDurationSeconds}=profile;
  const fps=profile.fps===12?24:profile.fps;
  const total=Math.round(encodedDurationSeconds*fps);
  if(!require('../shared/editorClock.cjs').rates.includes(fps)||total<1||total>7200*fps||items.length>64||audio.soundEffectsEvents.length>64)return null;
  const boundaries=profile.sceneTransitions?.renderEnabled?profile.sceneTransitions.boundaries:[];
  const frame=seconds=>Math.round(seconds*fps);
  let elapsed=0;
  const starts=items.map((item,index)=>{
    const at=boundaries[index-1]?frame(boundaries[index-1].offsetSeconds):frame(elapsed);
    elapsed+=Number(item.durationSeconds||visualTrack.itemDurationSeconds||0);
    return at;
  });
  const visuals=items.flatMap((item,i)=>{
    const frames=Math.min(total,starts[i+1]??total)-starts[i];
    if(frames<=0)return [];
    const b=boundaries[i-1];
    return [{id:randomUUID(),inFrame:0,frames,filePath:i?item.artifact.filePath:null,
      ...(b?{transition:{type:b.selectedTransition,frames:Math.min(frames,Math.max(1,frame(b.effectiveDurationSeconds)))}}:{})}];
  });
  if(!visuals.length)return null;
  const sound=(artifact,loop)=>artifact?[{id:randomUUID(),at:0,inFrame:0,frames:total,filePath:artifact.filePath,loop}]:[];
  const tracks=[{kind:'visual',volume:audio.sourceVideoVolume,clips:visuals},
    {kind:'narration',volume:audio.narrationVolume,clips:sound(audio.primaryAudioArtifact,false)},
    {kind:'music',volume:audio.backgroundMusicVolume,clips:sound(audio.backgroundMusicArtifact,audio.shouldLoopBackgroundMusic)}];
  const cuts=positions(tracks[0]);
  const effects=audio.soundEffectsEvents.flatMap(e=>{
    const at=frame(e.timeSeconds),frames=Math.min(total-at,Math.max(1,frame(e.durationSeconds)));
    if(frames<=0)return [];
    const cut=Number.isInteger(e.boundaryIndex)?cuts[e.boundaryIndex+1]:null;
    const fade=Math.min(Math.floor(frames/2),frame(e.fadeSeconds??audio.soundEffectsFadeSeconds));
    return [{id:randomUUID(),at,frames,inFrame:0,filePath:e.filePath,gain:e.volume??1,fadeIn:fade,fadeOut:fade,...(cut?{cutId:cut.c.id,offset:at-cut.at}:{})}];
  });
  if(effects.length)tracks.push({kind:'effects',volume:audio.soundEffectsVolume,clips:effects});
  const timeline=validate({id:randomUUID(),settings:{width,height,fps,fit:profile.fitMode},tracks:tracks.map(tr=>({...tr,id:randomUUID()}))});
  return {type:'sceneEditor',sourcePath:items[0].artifact.filePath,sourceKind:items[0].artifact.kind,recipe:{timeline}};
}
module.exports={compositionEdit};

