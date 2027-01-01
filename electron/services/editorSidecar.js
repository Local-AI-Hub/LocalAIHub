const fs=require('fs-extra');
const path=require('path');
async function writeSidecar(video,recipe){
  const {timeline:t,delivery:d}=recipe,fps=t.settings?.fps||30;
  const from=(d.startFrame||0)/fps,end=(d.endFrame??require('../shared/editorTimeline.cjs').duration(t))/fps;
  const vtt=d.captionSidecar==='vtt';
  const stamp=s=>new Date(Math.round(s*1000)).toISOString().slice(11,23).replace('.',vtt?'.':',');
  const blocks=(t.captions?.cues||[]).filter(c=>c.start<end&&c.end>from).map((c,i)=>
    (vtt?'':(i+1)+'\n')+stamp(Math.max(0,c.start-from))+' --> '+stamp(Math.min(end,c.end)-from)+'\n'+(c.speaker?c.speaker+': ':'')+c.text.replace(/\r\n?/g,'\n').replace(/\n[ \t]*\n/g,'\n\u200b\n'));
  const out=path.join(path.dirname(video),path.parse(video).name+'.'+d.captionSidecar);
  await fs.writeFile(out,(vtt?'WEBVTT\n\n':'')+blocks.join('\n\n')+'\n');
  return out;
}
async function writeTracks(video,recipe){
  const paths=[],t=recipe.timeline;
  if(t.captions?.sidecar!==false&&(t.captions||!t.subtitleTracks?.length))paths.push(await writeSidecar(video,recipe));
  for(const [i,tr] of (t.subtitleTracks||[]).entries()){
    if(tr.sidecar===false)continue;
    const dest=path.join(path.dirname(video),path.parse(video).name+'.'+(i+1)+'.'+(tr.language||'und')+'.mp4');
    paths.push(await writeSidecar(dest,{...recipe,timeline:{...t,captions:tr}}));
  }
  return paths;
}
module.exports={writeSidecar,writeTracks};
