const {check}=require('./performance.cjs');
const channel=/^(eye|jaw|nose|mouth|cheek|tongue|brow)[a-zA-Z0-9]+$/;
function validate(profile){
  check(profile&&typeof profile==='object'&&!Array.isArray(profile)&&Object.keys(profile).length<=100&&
    Object.entries(profile).every(([n,p])=>channel.test(n)&&n.length<=80&&p&&[p.neutral,p.peak].every(Number.isFinite)&&
      p.neutral>=0&&p.peak<=1&&p.peak-p.neutral>=.02),'Give each expression a neutral and peak between zero and one, at least 0.02 apart.');
  return profile;
}
function learn(samples,count){
  check(Number.isInteger(count)&&count>0&&count<samples.length,'Select neutral frames followed by expressive frames.');
  const profile={};
  for(const name of new Set(samples.flatMap(Object.keys))){
    if(!channel.test(name))continue;
    const values=rows=>rows.map(r=>r[name]).filter(Number.isFinite).sort((a,b)=>a-b);
    const rest=values(samples.slice(0,count)),active=values(samples.slice(count));
    if(rest.length<Math.ceil(count/2)||!active.length)continue;
    const neutral=Math.max(0,rest[Math.floor(rest.length/2)]),peak=Math.min(1,active[Math.floor(active.length*.95)]);
    if(peak-neutral>=.12)profile[name]={neutral,peak};
  }
  check(Object.keys(profile).length,'Hold a neutral face first, then make clearer expressions in the selected range.');
  return validate(profile);
}
function apply(values,profile){
  if(!profile)return values;
  const result={...values};
  for(const [n,{neutral,peak}] of Object.entries(profile))if(Number.isFinite(values[n]))
    result[n]=Math.max(0,Math.min(1,(values[n]-neutral)/(peak-neutral)));
  return result;
}
function balance(values,amount=0){
  check(Number.isFinite(amount)&&Math.abs(amount)<=1,'Choose facial asymmetry from -1 to 1.');
  const result={...values};
  for(const n of Object.keys(result))if(/^(mouth|cheek|brow|nose).*?(Left|Right)$/.test(n))
    result[n]*=1-Math.max(0,n.endsWith('Left')?amount:-amount);
  return result;
}
module.exports={validate,learn,apply,balance};
