// Frame numbers are always integral. Only the UI and legacy seconds APIs need
// a floating-point view of the rate. Pass the ratio to codec clocks.
const rates=[24000/1001,24,25,30000/1001,30,50,60000/1001,60];
const secondsLimit=7200;
function ratio(rate){
  if(!rates.includes(rate))throw Error('Choose a supported sequence frame rate.');
  return Number.isInteger(rate)?[rate,1]:[Math.round(rate*1001),1001];
}
function text(rate,multiplier=1){
  const [num,den]=ratio(rate);
  return den===1?String(num*multiplier):num*multiplier+'/'+den;
}
function base(rate,multiplier=1){
  const [num,den]=ratio(rate);
  return den+'/'+(num*multiplier);
}
function parse(value){
  const rate=rates.find(v=>v===value||text(v)===value);
  if(!rate)throw Error('Choose an integer rate or 24000/1001, 30000/1001 or 60000/1001.');
  return rate;
}
function limit(rate){return Math.floor(secondsLimit*rate);}
function sample(frame,rate){
  const [num,den]=ratio(rate);
  return Math.round(frame*48000*den/num);
}
function convert(frame,from,to){
  const [n,d]=ratio(from),[a,b]=ratio(to);
  return Math.round(frame*d*a/(n*b));
}
const canDrop=rate=>rate===30000/1001||rate===60000/1001;
function format(frame,rate,drop=false){
  if(!Number.isSafeInteger(frame)||frame<0||drop&&!canDrop(rate))throw Error('Check the timecode rate and frame.');
  const nominal=Math.round(rate);
  if(drop){
    const skip=nominal/15,minute=nominal*60-skip,block=minute*10+skip;
    frame+=skip*(9*Math.floor(frame/block)+Math.max(0,Math.floor((frame%block-skip)/minute)));
  }
  const s=Math.floor(frame/nominal);
  const pad=x=>String(x).padStart(2,'0');
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(pad).join(':')+(drop?';':':')+pad(frame%nominal);
}
function decode(code,rate,drop=false){
  const m=/^(\d\d):([0-5]\d):([0-5]\d)([:;])(\d\d)$/.exec(code);
  if(!m||(m[4]===';')!==drop||drop&&!canDrop(rate))throw Error('Enter '+(drop?'HH:MM:SS;FF':'HH:MM:SS:FF')+' for this sequence.');
  const minutes=Number(m[1])*60+Number(m[2]),sec=Number(m[3]),ff=Number(m[5]),nominal=Math.round(rate);
  const skip=drop?nominal/15:0;
  if(ff>=nominal||sec===0&&minutes%10&&ff<skip)throw Error('That frame label is skipped or outside this timebase.');
  return (minutes*60+sec)*nominal+ff-skip*(minutes-Math.floor(minutes/10));
}
module.exports={rates,ratio,text,base,parse,limit,sample,convert,canDrop,format,decode,secondsLimit};
