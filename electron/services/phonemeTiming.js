const {check,validateCues}=require('../shared/performance.cjs');
const groups={AA:'AA AE AH AY AW A',EE:'IY IH EH EY Y I E',OH:'AO OW OY O',OO:'UW UH W U',MBP:'M B P',FV:'F V',SS:'S Z',TH:'TH DH',CH:'CH SH JH ZH J',L:'L',TD:'T D N',KG:'K G NG C Q X H HH',R:'R ER',rest:'SIL SP PAU'};
const phones=new Map(Object.entries(groups).flatMap(([shape,list])=>list.split(' ').map(p=>[p,shape])));
function shape(phone){
  const key=String(phone).toUpperCase().replace(/[012]$/,'');
  check(phones.has(key),'Use ARPAbet phonemes such as AH0, P, TH or SIL.');
  return phones.get(key);
}
// Orthographic fallback for English words without forced alignment.
function pronounce(word){
  const s=word.toUpperCase().replace(/[^A-Z]/g,'').replace(/([^AEIOU])E$/,'$1');
  const pairs={PH:'F',OO:'UW',EE:'IY',EA:'IY',OU:'AW',AI:'EY',OA:'OW',CK:'K',QU:'W',WH:'W'};
  return (s.match(/TH|SH|CH|NG|PH|OO|EE|EA|OU|AI|OA|CK|QU|WH|./g)||[]).map(p=>shape(pairs[p]||p));
}
function timed(args,start,end,fps){
  const {words,phonemes,lead=0}=args;
  check(Number.isInteger(lead)&&Math.abs(lead)<=12,'Choose a speech lead between -12 and 12 frames.');
  let cues=[];
  if(phonemes){
    check(Array.isArray(phonemes)&&phonemes.length<=600,'Use up to 600 ordered phonemes.');
    cues=phonemes.map(p=>({frame:p?.frame,shape:shape(p?.phone),level:p?.level??1}));
  }else{
    check(Array.isArray(words)&&words.length&&words.length<=600,'Supply timed English words or phonemes.');
    const events=new Map();
    let last=0;
    for(const w of words){
      check(w&&typeof w.word==='string'&&w.word.length<=120&&Number.isFinite(w.start)&&w.start>=last&&Number.isFinite(w.end)&&w.end>=w.start,'Order words by start time in seconds from the selected audio in-point.');
      last=w.start;
      const sounds=pronounce(w.word),a=start+Math.round(w.start*fps),b=Math.max(a+1,start+Math.round(w.end*fps));
      if(a>end||!sounds.length)continue;
      for(let i=0;i<sounds.length;i++){
        const f=a+Math.floor(i*(b-a)/sounds.length);
        if(f<=end&&events.get(f)!=='MBP')events.set(f,sounds[i]);
      }
      if(b<=end)events.set(b,'rest');
    }
    cues=[...events].sort(([a],[b])=>a-b).map(([frame,shape])=>({frame,shape,level:shape==='rest'?0:1}));
  }
  validateCues(cues,start,end);
  return [...new Map(cues.map(c=>{const frame=Math.max(start,Math.min(end,c.frame-lead));return [frame,{...c,frame}];})).values()];
}
async function recognize(args,start,end,fps,tool){
  const fs=require('fs-extra'),path=require('path');
  check(tool?.installDir&&['tiny','base','small'].includes(args.model??'base'),'Select a cached tiny, base or small Whisper model.');
  const dir=await fs.mkdtemp(path.join(require('os').tmpdir(),'voice-'));
  try{
    const audioPath=path.join(dir,'line.wav');
    await require('./voiceVisemes').decode(args,start,end,fps,audioPath);
    const result=await require('./whisperService').transcribeWithWhisper(tool,{audioPath,model:args.model??'base',offline:true,
      whisperOptions:{language:'en',beam_size:5,condition_on_previous_text:false}});
    const words=result.segments.flatMap(s=>s.words||[]);
    check(words.length,'No timed speech detected. Check the audio range.');
    return words;
  }finally{await fs.remove(dir);}
}
module.exports={pronounce,timed,recognize};
