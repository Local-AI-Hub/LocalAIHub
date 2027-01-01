function parseSubtitleFile(text) {
  const cues=[];
  function seconds(value) {const parts=value.replace(',','.').split(':').map(Number); return parts.reduce((total,n)=>total*60+n,0);}
  for (const block of String(text).replace(/^\uFEFF/,'').split(/\r?\n\s*\r?\n/)) {
    const lines=block.trim().split(/\r?\n/);
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
    const index=lines.findIndex(line=>line.includes('-->'));
    if (index<0) { if (block.trim()) throw new Error('A subtitle cue is missing its timing line.'); continue; }
    const timing=lines[index].match(/^((?:\d{2,}:)?\d{2}:\d{2}[,.]\d{3})\s+-->\s+((?:\d{2,}:)?\d{2}:\d{2}[,.]\d{3})(?:\s+.*)?$/);
    if (!timing) throw new Error('A subtitle timing line is invalid. Use standard SRT or WebVTT timestamps.');
    cues.push({startSeconds:seconds(timing[1]),endSeconds:seconds(timing[2]),text:lines.slice(index+1).join('\n')});
  }
  if (!cues.length) throw new Error('The subtitle file has no timed captions.');
  return cues;
}
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const defaults = {font:'Arial', size:5, color:'#ffffff', position:'bottom'};
const ranges={outline:[0,3],backgroundOpacity:[0,1],padding:[0,5],shadow:[0,4],shadowOpacity:[0,1],marginX:[0,40],marginY:[0,40]};
const appearance={weight:400,align:'center',outlineColor:'#000000',background:'#000000',shadowColor:'#000000',backgroundOpacity:0,padding:1,shadow:0,shadowOpacity:.5,marginY:5};
function validate(track) {
  const ids = new Set();
  function checkId(value) {
    if (!uuid.test(value) || ids.has(value)) throw Error('Use unique IDs for captions.');
    ids.add(value);
    return value;
  }
  const style = {...defaults,...track.style};
  for(const key of Object.keys(style))if(style[key]==null&&!Object.hasOwn(defaults,key))delete style[key];
  if (!/^[\p{L}\p{N} ._-]{1,80}$/u.test(style.font) || !Number.isFinite(style.size) || style.size<1 || style.size>18 ||
      !/^#[a-f\d]{6}$/i.test(style.color) || !['top','middle','bottom'].includes(style.position)) throw Error('Choose a valid caption style.');
  for(const [k,[lo,hi]] of Object.entries(ranges))if(style[k]!=null&&(!Number.isFinite(style[k])||style[k]<lo||style[k]>hi))throw Error('Check caption '+k+' ('+lo+' to '+hi+').');
  for(const k of ['outlineColor','shadowColor','background'])if(style[k]!=null&&!/^#[a-f\d]{6}$/i.test(style[k]))throw Error('Choose a valid caption effect color.');
  if(![400,700].includes(style.weight??400)||!['left','center','right'].includes(style.align??'center'))throw Error('Choose regular or bold and a supported caption alignment.');
  if (!Array.isArray(track.cues) || track.cues.length>10000) throw Error('Use up to 10,000 caption cues.');
  function timed(c) {
    return Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.start>=0&&c.end>c.start&&c.end<=7200;
  }
  const extra={};
  if(track.language!=null){
    if(typeof track.language!=='string'||!/^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/i.test(track.language))throw Error('Use a language tag such as en or en-US.');
    extra.language=track.language;
  }
  if(track.burn===false)extra.burn=false;
  if(track.sidecar===false)extra.sidecar=false;
  return {...extra,id:checkId(track.id),style,cues:track.cues.map(c=>{
    if (!timed(c)||typeof c.text!=='string'||!c.text.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(c.text)||c.text.length>4000) throw Error('Each cue needs text and a valid time range within two hours.');
    const words=c.words||[];
    if (!Array.isArray(words)||words.length>1000||words.some(w=>(!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<0||w.end<w.start||w.end>7200)||typeof w.word!=='string'||!w.word.trim()||w.word.length>4000)) throw Error('Check the caption word timings.');
    if(c.speaker!=null&&(typeof c.speaker!=='string'||c.speaker.length>80||/[\r\n<>]/.test(c.speaker)))throw Error('Use a short single-line speaker name.');
    const override=c.style?validate({id:track.id,style:{...style,...c.style},cues:[]}).style:null;
    return {...(override?{style:Object.fromEntries(Object.keys(c.style).map(k=>[k,override[k]]))}:{}),...(c.speaker?{speaker:c.speaker}:{}),id:checkId(c.id),start:c.start,end:c.end,text:c.text.replace(/\r\n?/g,'\n'),words:words.map(({word,start,end})=>({word,start,end}))};
  }).sort((a,b)=>a.start-b.start)};
}
function importTrack(source,newId) {
  const segments=typeof source==='string'?parseSubtitleFile(source):source?.transcription?.segments||source?.segments;
  if (!segments?.length) throw Error('Choose SRT, VTT, or a Whisper transcript with timed segments.');
  return validate({id:newId(),cues:segments.map(s=>({id:newId(),text:s.text,start:s.startSeconds??s.start,end:s.endSeconds??s.end,words:s.words}))});
}
function splitCue(cue,index,time,newId) {
  const tokens=[...cue.text.matchAll(/\S+/g)];
  if(index<1||index>=tokens.length||time<=cue.start||time>=cue.end)throw Error('Choose a word and a split time inside the cue.');
  const words=cue.words||[];
  return [{...cue,end:time,text:cue.text.slice(0,tokens[index].index).trim(),words:words.filter(w=>w.start<time)},
    {...cue,id:newId(),start:time,text:cue.text.slice(tokens[index].index).trim(),words:words.filter(w=>w.start>=time)}];
}
module.exports={parseSubtitleFile,validate,importTrack,splitCue,defaults,ranges,appearance};
