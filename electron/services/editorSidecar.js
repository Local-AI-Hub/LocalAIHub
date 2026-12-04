const fs=require('fs-extra');
const path=require('path');
async function writeSidecar(video,recipe){
  const {timeline:t,delivery:d}=recipe,fps=t.settings?.fps||30;
  const from=(d.startFrame||0)/fps,end=(d.endFrame??require('../shared/editorTimeline.cjs').duration(t))/fps;
  const vtt=d.captionSidecar==='vtt';
  const stamp=s=>new Date(Math.round(s*1000)).toISOString().slice(11,23).replace('.',vtt?'.':',');
  const blocks=(t.captions?.cues||[]).filter(c=>c.start<end&&c.end>from).map((c,i)=>
    (vtt?'':(i+1)+'\n')+stamp(Math.max(0,c.start-from))+' --> '+stamp(Math.min(end,c.end)-from)+'\n'+c.text);
  const out=path.join(path.dirname(video),path.parse(video).name+'.'+d.captionSidecar);
  await fs.writeFile(out,(vtt?'WEBVTT\n\n':'')+blocks.join('\n\n')+'\n');
  return out;
}
module.exports={writeSidecar};
