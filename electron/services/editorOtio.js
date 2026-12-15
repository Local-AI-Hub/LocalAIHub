const {pathToFileURL}=require('url');
const path=require('path');
const {duration,positions,audioTrack,keysOf}=require('../shared/editorTimeline.cjs');
const {probeVideoFile}=require('./mediaCompositionService');

function schema(name,fields){
  const item=['Track','Stack','Clip','Gap'].includes(name);
  const named=!['TimeRange','RationalTime'].includes(name);
  return {OTIO_SCHEMA:name+'.1',...(named?{metadata:{},name:''}:{}),
    ...(item?{source_range:null,effects:[],markers:[]}:{}),...fields};
}
async function interchange(t,asset,name,signal){
  const rate=t.settings?.fps||30,total=duration(t);
  const time=value=>schema('RationalTime',{value,rate});
  const range=(start,length)=>schema('TimeRange',{start_time:time(start),duration:time(length)});
  const gap=frames=>schema('Gap',{name:'Gap',source_range:range(0,frames)});
  const tracks=[],warnings=new Set(),audioSources=new Map();
  if(t.captions?.cues.length)warnings.add('Captions are metadata. Select a caption sidecar for timed text.');
  for(const tr of t.tracks){
    const audio=audioTrack(tr.kind),primary=tr.kind==='visual';
    // Stack overlapping placements on additional tracks. A Track itself is serial.
    const lanes=[];
    const entries=positions(tr,t);
    if(audio)entries.sort((a,b)=>a.at-b.at);
    for(const {c,at} of entries){
      signal.throwIfAborted();
      const start=Math.max(0,at),end=Math.min(total,at+c.frames);
      if(start>=end)continue;
      const length=end-start,offset=c.inFrame+start-at;
      let lane=(primary||audio)?lanes.find(l=>l.cursor<=start):lanes.at(-1);
      if(!lane||lane.cursor>start){
        lane={cursor:0,children:[],sound:[]};
        lanes.push(lane);
      }
      const {children,sound,cursor}=lane;
      if(cursor<start){
        children.push(gap(start-cursor));
        if(primary)sound.push(gap(start-cursor));
      }
      lane.cursor=end;
      const src=c.filePath||asset.filePath;
      if(c.transition){
        if(c.transition.type==='fade'&&children.at(-1)?.OTIO_SCHEMA==='Clip.1'&&!c.gap){
          // Hub extends the outgoing source after the cut, with no incoming preroll.
          children.push(schema('Transition',{name:'Dissolve',transition_type:'SMPTE_Dissolve',
            in_offset:time(0),out_offset:time(c.transition.frames)}));
          warnings.add('Dissolves need outgoing handles. Extend short sources or use a hold in the receiving editor.');
        }else warnings.add('Unsupported transitions become cuts.');
      }
      if(c.gap){
        children.push(gap(length));sound.push(gap(length));continue;
      }
      if(c.multicam)warnings.add('Interview cuts use the selected camera and a separate continuous recorder track. Angle switching is metadata only.');
      if(c.fx)warnings.add("Compositing, tracking and stabilization are metadata only.");
      if(c.fx?.ramp||c.speed||c.freeze||c.loop)warnings.add('Retimes, freezes and loops keep timeline length at normal speed. Rebuild them from clip metadata.');
      if(c.grade||c.correction||keysOf(c).some(k=>k.scale!==1||k.x!==.5||k.y!==.5||k.opacity!==1))
        warnings.add('Color, framing and opacity are metadata only.');
      if(c.text)warnings.add('Titles are offline placeholders with text in metadata.');
      const clip=schema('Clip',{name:c.text||path.basename(src),source_range:range(offset,length),
        media_reference:c.text?schema('MissingReference',{}):schema('ExternalReference',{target_url:pathToFileURL(src).href,available_range:null}),
        metadata:{LocalAIHub:{...c,filePath:undefined,at}}});
      children.push(clip);
      if(primary){
        if(!audioSources.has(src))audioSources.set(src,/\.(mp4|mov|avi|mkv|webm|m4v|wmv|mpg|mpeg)$/i.test(src)&&(await probeVideoFile(src)).audioPresent);
        sound.push(audioSources.get(src)&&!c.multicam&&!c.freeze&&!c.fx?.ramp?clip:gap(length));
      }
    }
    if(!lanes.length)lanes.push({cursor:0,children:[],sound:[]});
    const add=(items,cursor,kind,label)=>tracks.push(schema('Track',{kind,name:label,
      metadata:{LocalAIHub:{...tr,clips:undefined}},children:cursor<total?[...items,gap(total-cursor)]:items}));
    lanes.forEach(({cursor,children,sound},i)=>{
      add(children,cursor,audio?'Audio':'Video',(tr.name||tr.kind)+(i?' '+(i+1):''));
      if(primary&&sound.some(s=>s.OTIO_SCHEMA==='Clip.1'))add(sound,cursor,'Audio','Source audio');
    });
  }
  if(t.buses||t.tracks.some(tr=>tr.bus||tr.sound||tr.clips.some(c=>c.sound)))warnings.add('Sound processing and bus routing are metadata only. Use sound stems to keep the processed mix.');
  warnings.add('Audio gains, mute, solo, fades, ducking and limiting are not applied. Check the mix after import.');
  const timeline=schema('Timeline',{name,global_start_time:time(0),
    metadata:{LocalAIHub:{settings:t.settings,buses:t.buses,color:t.color,markers:t.markers,captions:t.captions,warnings:[...warnings]}},
    tracks:schema('Stack',{name:'Tracks',children:tracks})});
  return {timeline,warnings:[...warnings]};
}
module.exports={interchange};
