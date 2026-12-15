const buses=['dialogue','music','effects'];
const route=tr=>tr.bus??(['visual','narration'].includes(tr.kind)?'dialogue':tr.kind);
const controls={
  highpass:[20,300,80], hum:[50,60,60], noise:[1,40,12], floor:[-80,-20,-50],
  bass:[-24,24,0], mid:[-24,24,0], frequency:[100,16000,1500], treble:[-24,24,0],
  deess:[0,100,50], threshold:[-50,0,-18], ratio:[1,20,4], attack:[1,200,10], release:[10,2000,150]
};
function fields(obj,allowed){
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!allowed.includes(k)))
    throw Error('Choose supported sound controls. Buses feed only the master.');
}
function sound(obj){
  fields(obj,['bypass',...Object.keys(controls)]);
  for(const [k,v] of Object.entries(obj)){
    if(k==='bypass'?typeof v!=='boolean':!Number.isFinite(v)||v<controls[k][0]||v>controls[k][1]||(k==='hum'&&![50,60].includes(v)))
      throw Error('Choose a valid sound setting for '+k+'.');
  }
  return {...obj};
}
function busMix(obj){
  fields(obj,buses);
  for(const b of Object.values(obj)){
    fields(b,['volume','mute','solo']);
    for(const [k,v] of Object.entries(b))
      if(k==='volume'?!Number.isFinite(v)||v<0||v>4:typeof v!=='boolean')throw Error('Check bus volume, mute and solo.');
  }
  return Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,{...v}]));
}
module.exports={buses,route,controls,sound,busMix};
