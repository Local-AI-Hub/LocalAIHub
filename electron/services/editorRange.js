const fs=require('fs-extra');
const path=require('path');
const {createHash}=require('crypto');
const {pathToFileURL}=require('url');
const timeline=require('../shared/editorTimeline.cjs');
const {renderSequence}=require('./editorSequenceRender');
const {probeVideoFile,resolveFfmpegPath}=require('./mediaCompositionService');
const {runCommand}=require('./commandService');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
const running=new Map();

// Retain preroll for the mixer's compressor and limiter, original motion/fade
// origins and both sides of any transition crossing the requested range.
function windowFor(t,start,end){
  const fps=t.settings?.fps||30,visual=timeline.positions(t.tracks[0]);
  let origin=Math.max(0,start-Math.round(2*fps));
  const timed=t.tracks.slice(1).map(tr=>timeline.positions(tr,t));
  const seekable=c=>!c.sampleEdit&&!c.grade?.stack&&!c.fx&&!c.grade?.secondary?.keys&&!c.speed&&!c.freeze&&!c.gainKeys?.length&&!c.transition&&!c.loop&&!c.keys?.length&&!c.fadeIn&&!c.fadeOut&&(!c.start||JSON.stringify(c.start)===JSON.stringify(c.end));
  let last;
  do{
    last=origin;
    // NTSC 48 kHz phase repeats every five frames. Preserve that phase
    // through seeks, including the preroll used by the audio mixer.
    if(!Number.isInteger(fps))origin-=origin%5;
    for(const entries of timed)for(const {at,c} of entries)if(!c.loop&&!seekable(c)&&at<origin&&at+c.frames>origin)origin=Math.max(0,at);
    const i=visual.findIndex(({at,c})=>at<=origin&&at+c.frames>origin);
    if(i>=0&&!seekable(visual[i].c))origin=visual[i].c.transition&&origin<visual[i].at+visual[i].c.transition.frames&&i?visual[i-1].at:visual[i].at;
  }while(origin!==last);
  const tracks=t.tracks.map((tr,i)=>{
    const entries=i?timed[i-1]:visual;
    const clips=entries.filter(({at,c})=>at<end&&at+c.frames>origin).map(({c,at})=>{
      const skip=seekable(c)?Math.max(0,origin-at):0;
      const adjusted=seekable(c)?{...c,inFrame:c.inFrame+skip,frames:Math.min(c.frames-skip,end-at-skip)}:{...c};
      if(!i)return adjusted;
      // A loop can start before this window. The mixer trims its audio after
      // applying clip-local automation, preserving loop phase and fades.
      adjusted.at=at+skip-origin;
      delete adjusted.cutId;delete adjusted.offset;delete adjusted.syncId;delete adjusted.syncOffset;
      return adjusted;
    });
    if(tr.angleCuts){
      const cuts=tr.angleCuts.filter(k=>k.frame<end);
      const prior=cuts.filter(k=>k.frame<=origin).at(-1);
      return {...tr,clips,angleCuts:cuts.filter(k=>k===prior||k.frame>origin).map(k=>({...k,frame:Math.max(0,k.frame-origin)}))};
    }
    return {...tr,clips};
  });
  // A window entirely in the black tail may start before the requested audio ends.
  const mainEnd=visual.at(-1);
  const blackStart=mainEnd?mainEnd.at+mainEnd.c.frames:0;
  if(blackStart<end)tracks[0].clips.push({gap:true,frames:end-Math.max(blackStart,origin),inFrame:0,start:timeline.neutral,end:timeline.neutral});
  const captions=t.captions&&{...t.captions,cues:t.captions.cues.filter(c=>c.start<end/fps&&c.end>origin/fps).map(c=>({...c,start:Math.max(0,c.start-origin/fps),end:c.end-origin/fps}))};
  const subtitleTracks=t.subtitleTracks?.map(tr=>({...tr,cues:tr.cues.filter(c=>c.start<end/fps&&c.end>origin/fps).map(c=>({...c,start:Math.max(0,c.start-origin/fps),end:c.end-origin/fps}))}));
  const adjustmentClips=t.adjustmentClips?.filter(a=>a.at<end&&a.at+a.frames>origin).map(a=>({...a,at:a.at-origin}));
  return {sequence:{...t,managedSources:require('./editorSequenceRender').colorPlan(t),...(Object.values(t.buses||{}).some(b=>b.automation?.length)?{sampleOrigin:require('../shared/editorClock.cjs').sample(origin,fps)}:{}),subtitleTracks,adjustmentClips:adjustmentClips?.length?adjustmentClips:undefined,autoLength:false,tracks,captions},range:{startFrame:start-origin,endFrame:end-origin}};
}
function measure(bytes){
  const samples=Math.floor(bytes.length/4),bins=Math.min(256,Math.ceil(samples/2)),peaks=Array(bins).fill(0);
  const highest=[0,0],power=[0,0];let cross=0;
  let peak=0,clippedSamples=0,squares=0;
  for(let i=0;i<samples;i++){
    const a=Math.abs(bytes.readFloatLE(i*4));highest[i%2]=Math.max(highest[i%2],a);power[i%2]+=a*a;
    if(i%2)cross+=bytes.readFloatLE(i*4)*bytes.readFloatLE(i*4-4);
    peak=Math.max(peak,a);squares+=a*a;
    if(a>=1)clippedSamples++;
    const pos=Math.min(bins-1,Math.floor(i*bins/samples));peaks[pos]=Math.max(peaks[pos],a);
  }
  const db=x=>x?Number((20*Math.log10(x)).toFixed(2)):null;
  return {channelPeakDbfs:highest.map(db),channelRmsDbfs:power.map(p=>db(Math.sqrt(p*2/samples))),
    correlation:power[0]*power[1]?+(cross/Math.sqrt(power[0]*power[1])).toFixed(4):null,samplePeakDbfs:db(peak),rmsDbfs:db(Math.sqrt(squares/samples)),clippedSamples,waveform:peaks.map(v=>+v.toFixed(4))};
}
async function audition(doc,projectId,tempRoot,{startFrame,endFrame,size=640,progressive=false},signal){
  if(size==='auto')size=require('./editorSegments').adaptive(doc.sequence);
  const t=doc.sequence,fps=t.settings?.fps||30;
  if(!doc.timelineRecipe||![360,640,720,960].includes(size)||!Number.isInteger(startFrame)||!Number.isInteger(endFrame)||startFrame<0||endFrame>timeline.duration(t)||endFrame<=startFrame||endFrame-startFrame>30*fps)throw Error('Choose a nonempty range of up to 30 seconds inside the timeline.');
  const slice=windowFor(t,startFrame,endFrame);
  const files=[...new Set([doc.asset.filePath,...slice.sequence.tracks.flatMap(tr=>tr.clips.flatMap(c=>[c.filePath,c.grade?.lut?.filePath]).filter(Boolean))])];
  const signatures=await Promise.all(files.map(require('./editorSegments').stamp));
  const key=createHash('sha256').update(JSON.stringify([progressive?'playhead-3':'studio-9',doc.timelineRecipe.delivery?.burnIn,slice,signatures,size])).digest('hex');
  const root=path.join(tempRoot,'editor-auditions',projectId),dir=path.join(root,key);
  await assertNoReparsePointTraversal(tempRoot,dir);
  await fs.ensureDir(root);
  const metadata=path.join(dir,'result.json');
  const cached=await fs.pathExists(metadata);
  if(!cached){
    if(!running.has(dir))running.set(dir,build().finally(()=>running.delete(dir)));
    await running.get(dir);
  }
  const filePath=path.join(dir,'preview.mp4');
  return {...await fs.readJson(metadata),startFrame,endFrame,fps,size,cached,filePath,url:pathToFileURL(filePath).href,audio:progressive?undefined:{mimeType:'audio/mpeg',data:(await fs.readFile(path.join(dir,'mix.mp3'))).toString('base64')}};
  async function build(){
    const work=await fs.mkdtemp(path.join(root,'building-'));
    try{
      const meter={pre:path.join(work,'pre.raw'),post:path.join(work,'post.raw')};
      let segments;
      if(progressive||endFrame-startFrame>6*fps)segments=await require('./editorSegments').segments(doc,tempRoot,projectId,await probeVideoFile(doc.asset.filePath),path.join(work,'preview.mp4'),size,startFrame,endFrame,signal,progressive?undefined:meter);
      else await renderSequence(slice.sequence,doc.asset,await probeVideoFile(doc.asset.filePath),path.join(work,'preview.mp4'),{delivery:doc.timelineRecipe?.delivery,proxy:true,proxySize:size,range:slice.range,meter});
      if(progressive){
        const {sample}=require('../shared/editorClock.cjs');
        await fs.writeJson(path.join(work,'result.json'),{segments,sampleStart:sample(startFrame,fps),sampleEnd:sample(endFrame,fps)});
      }else{
      const mixed=measure(await fs.readFile(meter.post)),pre=measure(await fs.readFile(meter.pre));
      const encoded=await runCommand(resolveFfmpegPath(),['-hide_banner','-nostdin','-f','f32le','-ar','48000','-ac','2','-i',meter.post,'-map','0:a','-c:a','libmp3lame','-b:a','96k',path.join(work,'mix.mp3'),'-map','0:a','-af','loudnorm=print_format=json','-f','null','-'],{errorMessage:'Could not measure the mixed audio range.'});
      const report=JSON.parse(encoded.stderr.match(/\{\s*"input_i"[\s\S]*?\}/)?.[0]||'{}');
      const number=s=>Number.isFinite(Number(s))?Number(s):null;
      const result={segments,...mixed,integratedLufs:number(report.input_i),truePeakDbtp:number(report.input_tp),preLimiterPeakDbfs:pre.samplePeakDbfs,preLimiterOverloadSamples:pre.clippedSamples};
      await fs.writeJson(path.join(work,'result.json'),result);
      await Promise.all([fs.remove(meter.pre),fs.remove(meter.post)]);
      }
      signal?.throwIfAborted();
      await fs.rename(work,dir);
      const entries=await Promise.all((await fs.readdir(root)).filter(n=>/^[a-f0-9]{64}$/.test(n)&&n!==key).map(async n=>({n,time:(await fs.stat(path.join(root,n))).mtimeMs})));
      for(const e of entries.sort((a,b)=>b.time-a.time).slice(15))await fs.remove(path.join(root,e.n)).catch(()=>{});
    }finally{await fs.remove(work);}
  }
}
module.exports={audition,windowFor,measure};

