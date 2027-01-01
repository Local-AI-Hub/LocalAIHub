const fs=require('fs-extra');
const path=require('path');
const {fileURLToPath}=require('url');
const {randomUUID:id}=require('crypto');
const clock=require('../shared/editorClock.cjs');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');

async function read(file,mediaRoot){
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  async function local(f){
    check(typeof f==='string'&&/^[a-z]:[\\/]/i.test(f)&&!/[<>:"|?*\x00-\x1f]/.test(f.slice(2)),'Choose a local drive file without network paths.');
    f=path.resolve(f);
    await assertNoReparsePointTraversal(path.parse(f).root,f);
    const stat=await fs.stat(f).catch(()=>null);
    check(stat?.isFile(),'Restore missing local media before importing OTIO.');
    return stat;
  }
  check((await local(file)).size<=4194304,'Use an OTIO file under 4 MiB.');
  let doc;
  try{doc=JSON.parse(await fs.readFile(file,'utf8'));}catch{throw Error('Could not read OTIO JSON.');}
  const is=(x,name)=>x?.OTIO_SCHEMA===name+'.1';
  const warnings=new Set(['Grades, automation and source metadata need review. Embedded audio is muted when separate audio tracks exist.']);
  if(mediaRoot)check(typeof mediaRoot==='string'&&/^[a-z]:[\\/]/i.test(mediaRoot),'Choose a local drive folder to relink OTIO.');
  const replacements=new Map();
  const children=[];let count=0;
  async function parse(doc,depth=0){
  check(depth<8&&children.length<64,'Use fewer nested OTIO sequences.');
  check(is(doc,'Timeline')&&is(doc.tracks,'Stack')&&Array.isArray(doc.tracks.children)&&doc.tracks.children.length<=61,'Choose an OTIO Timeline with up to 61 tracks.');
  const tracks=['visual','narration','music'].map(kind=>({id:id(),kind,clips:[]}));
  let fps,source,total=0;const markers=[];
  const time=t=>{
    check(is(t,'RationalTime')&&Number.isSafeInteger(t.value)&&t.value>=0,'Use whole nonnegative frame times.');
    fps??=clock.parse(t.rate);
    check(fps===t.rate,'Conform mixed rates before OTIO import.');
    return t.value;
  };
  const simple=x=>{
    check(!x.effects?.length&&x.enabled!==false,'Bake OTIO effects and disabled items explicitly before import.');
    if(x!==doc.tracks&&!is(x,'Stack')&&x.markers?.length)warnings.add('Only stack markers were imported.');
  };
  simple(doc.tracks);
  const origin=doc.global_start_time;
  for(const m of doc.tracks.markers||[]){
    check(['Marker.1','Marker.2'].includes(m.OTIO_SCHEMA),'Unsupported marker schema.');
    if(m.marked_range?.duration?.value)warnings.add('Range markers kept at their start frame.');
    markers.push({id:id(),name:String(m.name||'Marker').slice(0,100),frame:time(m.marked_range.start_time)});
  }
  check(!doc.tracks.source_range,'Trimmed OTIO stacks are unsupported.');
  for(const tr of doc.tracks.children){
    check(is(tr,'Track')&&['Video','Audio'].includes(tr.kind)&&!tr.source_range&&Array.isArray(tr.children),'Only untrimmed Video and Audio tracks are supported.');
    simple(tr);
    const video=tr.kind==='Video',lane={kind:video?'picture':'effects',id:id(),name:String(tr.name||tr.kind).trim().slice(0,80)||tr.kind,clips:[]};
    const serial=tr.children.some(v=>is(v,'Transition'));
    if(serial)check(video&&!tracks.some(x=>x.kind==='picture')&&!tracks[0].clips.length,'Dissolves require the bottom video track.');
    let at=0,transition;
    for(const item of tr.children){
      check(++count<=4095,'Too many OTIO placements.');
      simple(item);
      if(is(item,'Transition')){
        check(!transition&&lane.clips.length&&!lane.clips.at(-1).gap&&item.transition_type==='SMPTE_Dissolve','Use an SMPTE dissolve following a clip.');
        const before=time(item.in_offset),after=time(item.out_offset),prev=lane.clips.at(-1);
        check(prev.frames>before&&prev.frames-before>=(prev.transition?.frames||0)&&before+after>0,'Check the outgoing dissolve handles.');
        if(before)warnings.add('Dissolve picture starts include incoming handles. Check embedded audio cuts or supply a separate audio track.');
        prev.frames-=before;at-=before;
        transition={type:'fade',frames:before+after,...(before?{inOffset:before}:{})};continue;
      }
      check(is(item,'Stack')||is(item,'Gap')||is(item,'Clip')||item.OTIO_SCHEMA==='Clip.2','Convert transitions and nested compositions to simple cuts before import.');
      let nested;
      if(is(item,'Stack')){
        check(video,'Nested stacks require video tracks.');
        nested=await parse({OTIO_SCHEMA:'Timeline.1',tracks:{...item,source_range:null}},depth+1);
        if(item.source_range==null){
          const rate=nested.recipe.timeline.settings.fps;
          const rt=value=>({OTIO_SCHEMA:'RationalTime.1',rate,value});
          item.source_range={OTIO_SCHEMA:'TimeRange.1',start_time:rt(0),duration:rt(require('../shared/editorTimeline.cjs').duration(nested.recipe.timeline))};
        }
      }
      check(is(item.source_range,'TimeRange'),'Each clip or gap needs an explicit source range.');
      const offset=transition?.inOffset||0;
      const frames=time(item.source_range.duration)+offset,inFrame=time(item.source_range.start_time)-offset;
      check(inFrame>=0&&frames>offset,'The incoming source lacks dissolve preroll.');
      check(frames>0&&at+frames<=clock.limit(fps),'Keep positive edits within two hours.');
      if(is(item,'Stack')){

        check(nested.recipe.timeline.settings.fps===fps&&inFrame+frames<=require('../shared/editorTimeline.cjs').duration(nested.recipe.timeline),'Check nested rate and trim.');
        source??=nested.source;
        const nestedId=id();
        children.push({...nested,id:nestedId,name:String(item.name||'Nested sequence').slice(0,120)});
        lane.clips.push({id:id(),nestedId,at,inFrame,frames,transition});
      }else if(is(item,'Gap')){
        check(!transition,'Dissolves into gaps are unsupported.');
        if(serial)lane.clips.push({id:id(),gap:true,inFrame:0,frames});
      }else{
        const ref=item.OTIO_SCHEMA==='Clip.2'?item.media_references?.[item.active_media_reference_key]:item.media_reference;
        check(is(ref,'ExternalReference')&&typeof ref.target_url==='string','Only local ExternalReference media are supported.');
        let f=ref.target_url;
        if(/^file:/i.test(f)){
          check(/^file:\/\/\/[a-z]:\//i.test(f),'Use local file URLs.');
          try{f=fileURLToPath(f);}catch{throw Error('Invalid OTIO media URL.');}
        }else if(!path.isAbsolute(f)){
          check(!f.includes(':')&&!f.split(/[\\/]/).includes('..'),'Use local media without parent traversal.');
          f=path.resolve(path.dirname(file),f);
        }
        check((video?/\.(png|jpe?g|tiff?|webp|bmp|mxf|mp4|m4v|mkv|webm|avi|mov)$/i:/\.(wav|mp3|flac|aac|m4a|mxf|mp4|webm|mov|mkv)$/i).test(f),'Unsupported OTIO media type.');
        if(mediaRoot){
          check(/^[a-z]:[\\/]/i.test(f),'Only local references can be remapped.');
          const dest=path.resolve(mediaRoot,path.basename(f)),key=dest.toLowerCase();
          check(!replacements.has(key)||replacements.get(key)===f.toLowerCase(),'Two media references have the same name. Relink them individually before importing.');
          replacements.set(key,f.toLowerCase());f=dest;
          warnings.add('Media remapped by filename. Verify the replacement picture and sound.');
        }
        await local(f);
        if(video)source??=f;
        const sourceStart=ref.available_range?time(ref.available_range.start_time):0;
        check(inFrame>=sourceStart,'Clip starts before the available media timecode.');
        if(ref.available_range)check(inFrame+frames<=sourceStart+time(ref.available_range.duration),'Clip exceeds the available media range.');
        lane.clips.push({id:id(),filePath:f,at,inFrame:inFrame-sourceStart,frames,transition});
      }
      transition=undefined;at+=frames;
    }
    check(!transition,'A dissolve needs an incoming clip.');
    if(serial)tracks[0].clips=lane.clips;else tracks.push(lane);
    total=Math.max(total,at);
  }
  check(source,'Include at least one local video or still.');
  if(tracks.some(t=>t.kind==='effects'&&t.clips.length))for(const t of tracks)if(t.kind==='picture')t.audioMute=true;
  if(tracks.some(t=>t.kind==='effects'&&t.clips.length))for(const c of tracks[0].clips)if(!c.gap)c.gain=0;
  const remaining=total-tracks[0].clips.reduce((sum,c)=>sum+c.frames,0);
  if(remaining)tracks[0].clips.push({id:id(),gap:true,frames:remaining,inFrame:0});
  const startTimecode=origin?time(origin):undefined;
  const meta=await require('./mediaCompositionService').probeVideoFile(source);
  const [w,h]=meta.rotated?[meta.height,meta.width]:[meta.width,meta.height];
  const scale=Math.min(1,4096/Math.max(w,h));
  const timeline=require('../shared/editorTimeline.cjs').validate({id:id(),markers,startTimecode,settings:{width:2*Math.round(w*scale/2),height:2*Math.round(h*scale/2),fps},tracks});
  const handles=structuredClone(timeline);
  const main=handles.tracks[0].clips;
  for(let i=1;i<main.length;i++)if(main[i].transition)main[i-1].frames+=main[i].transition.frames;
  await require('./editorTrimHandles').checkSourceHandles({tracks:[]},handles,source);
  return {source,recipe:{timeline},warnings:[...warnings]};
  }
  return {...await parse(doc),children};
}
module.exports={read};
