// Transcript positions are sequence seconds. Word indices are local to one cue.
function find(cues,query=''){
  const clean=text=>text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const needle=clean(query),out=[];
  for(const c of cues){
    const words=c.words||[];
    const add=(start,end,from,to)=>out.push({cueId:c.id,text:c.text,start,end,from,to});
    if(!needle){add(c.start,c.end);continue;}
    let matched=false;
    for(let i=0;i<words.length;i++){
      let s='';
      for(let j=i;j<words.length;j++){
        s=clean(s+' '+words[j].word);
        if(s===needle){add(words[i].start,words[j].end,i,j+1);matched=true;break;}
        if(!needle.startsWith(s))break;
      }
    }
    if(!matched&&clean(c.text).includes(needle))add(c.start,c.end);
  }
  return out;
}
function shift(c,delta){
  return {...c,start:c.start+delta,end:c.end+delta,words:(c.words||[]).map(w=>({...w,start:w.start+delta,end:w.end+delta}))};
}
function history(rows){
  if(!Array.isArray(rows)||rows.length>1000)throw Error('Keep up to 1,000 dialogue decisions per timeline.');
  return rows.map(({timing,tempo,clipId,operation,start,end,delta,crossfadeMs,before,after})=>{
    if(!['remove','replace'].includes(operation)||typeof clipId!=='string'||clipId.length>64||
      ![before,after].every(s=>typeof s==='string'&&s.length<=4000)||![start,end,delta,crossfadeMs].every(Number.isFinite))
      throw Error('Check the dialogue edit history.');
    if(timing!=null&&(!['fit','ripple'].includes(timing)||!Number.isFinite(tempo)||tempo<.5||tempo>2))throw Error('Check the saved take timing.');
    return {...timing?{timing,tempo}:{},clipId,operation,start,end,delta,crossfadeMs,before,after};
  });
}
module.exports={find,shift,history};
