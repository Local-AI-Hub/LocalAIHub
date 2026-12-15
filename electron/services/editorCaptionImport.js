const fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {importTrack}=require('../shared/editorCaptions.cjs');
const {neutral,validate}=require('../shared/editorTimeline.cjs');

async function readTrack(artifact){
  let source=artifact;
  if(artifact.kind==='file'){
    if(!require('path').isAbsolute(artifact.filePath)||/^[/\\]{2}/.test(artifact.filePath)||!/\.(srt|vtt)$/i.test(artifact.filePath)||(await fs.stat(artifact.filePath)).size>1024*1024)throw Error('Choose an SRT or VTT file under 1 MB.');
    source=await fs.readFile(artifact.filePath,'utf8');
  }else if(!artifact.transcription?.segments)source=artifact.text;
  return importTrack(source,randomUUID);
}
async function attachCaptions(recipe,artifact,input){
  const captions=await readTrack(artifact);
  let timeline=recipe.timeline;
  if(!timeline){
    let seconds=Math.max(recipe.duration,...captions.cues.map(c=>c.end));
    if(input.kind==='video'){
      const probe=await require('./mediaCompositionService').probeVideoFile(input.filePath);
      seconds=Math.min(seconds,probe.durationSeconds-recipe.startSeconds);
    }
    const clip={id:randomUUID(),inFrame:Math.round(recipe.startSeconds*30),frames:Math.max(1,Math.round(seconds*30)),filePath:null,start:recipe.start||neutral,end:recipe.end||neutral};
    timeline={id:randomUUID(),tracks:['visual','narration','music'].map(kind=>({id:randomUUID(),kind,clips:kind==='visual'?[clip]:[]}))};
  }
  return {...recipe,timeline:validate({...timeline,captions})};
}
// This conversion covers the full-frame image sequence produced by HyperFrames Compose.
function compositionEdit(composition,root,fps){
  if(!composition?.scenes?.length||composition.scenes.length>64||composition.durationSeconds>7200)return null;
  const {settings,scenes,narration}=composition;
  if(settings.sceneTemplate!=='full'||settings.fitMode!=='contain'||settings.sceneDesigns?.some(d=>d.shapes.length)||scenes.some(s=>s.kind!=='image')||!require('../shared/editorClock.cjs').rates.includes(fps))return null;
  const path=require('path');
  const asset=src=>{
    if(typeof src!=='string'||!/^assets\/[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(src))throw Error('Choose assets from this composition.');
    return path.join(root,src);
  };
  const clips=scenes.map((s,i)=>{
    const design=settings.sceneDesigns?.[i]||{focusX:50,focusY:50,startScale:1,endScale:1.04};
    const start={x:design.focusX/100,y:design.focusY/100,zoom:design.startScale};
    return {id:randomUUID(),filePath:i?asset(s.src):null,inFrame:0,frames:Math.round((s.start+s.duration)*fps)-Math.round(s.start*fps),start,end:{...start,zoom:settings.motion?design.endScale:start.zoom}};
  });
  const tracks=['visual','narration','music'].map(kind=>({id:randomUUID(),kind,clips:kind==='visual'?clips:[]}));
  if(narration)tracks[1].clips.push({id:randomUUID(),at:0,inFrame:0,frames:Math.max(1,Math.round(narration.duration*fps)),filePath:asset(narration.src)});
  const captions=composition.captions?.length?importTrack({segments:composition.captions},randomUUID):undefined;
  const timeline=validate({id:randomUUID(),tracks,captions,settings:{width:settings.width,height:settings.height,fps}});
  return {type:'sceneEditor',sourcePath:asset(scenes[0].src),sourceKind:'image',recipe:{timeline}};
}
async function burnedEdit(burn){
  const track=burn.editableCues?importTrack({segments:burn.editableCues},randomUUID):await readTrack({kind:'file',filePath:burn.generatedSubtitlePath});
  const probe=await require('./mediaCompositionService').probeVideoFile(burn.sourceVideoPath);
  if(probe.durationSeconds>7200)throw Error('Use a caption project of two hours or less.');
  const fps=require('../shared/editorClock.cjs').rates.includes(probe.fps)?probe.fps:30;
  const width=probe.rotated?probe.height:probe.width,height=probe.rotated?probe.width:probe.height;
  const style=burn.style||{};
  track.style={...track.style,font:style.fontFamily||'Arial',color:style.textColorValue||'#ffffff',size:Math.max(1,Math.min(18,100*(style.fontSize||28)/288)),
    position:String(style.position).startsWith('top')?'top':String(style.position).startsWith('middle')?'middle':'bottom'};
  if(burn.editorSource?.recipe?.timeline){
    const edit=burn.editorSource,original=edit.recipe.timeline;
    const cues=[...(original.captions?.cues||[]),...track.cues];
    return {...edit,recipe:{...edit.recipe,timeline:validate({...original,captions:{...track,cues}})}};
  }
  const clip={id:randomUUID(),filePath:null,inFrame:0,frames:Math.max(1,Math.round(probe.durationSeconds*fps)),start:neutral,end:neutral};
  const timeline=validate({id:randomUUID(),settings:{width:Math.max(2,2*Math.round(width/2)),height:Math.max(2,2*Math.round(height/2)),fps},captions:track,
    tracks:['visual','narration','music'].map(kind=>({id:randomUUID(),kind,clips:kind==='visual'?[clip]:[]}))});
  return {type:'sceneEditor',sourceKind:'video',sourcePath:burn.sourceVideoPath,recipe:{timeline}};
}
function hasBurnCaptions(burn){return !!(burn?.sourceVideoPath&&(burn.editableCues?.length||/\.(srt|vtt)$/i.test(burn.generatedSubtitlePath)));}
module.exports={attachCaptions,readTrack,compositionEdit,burnedEdit,hasBurnCaptions};
