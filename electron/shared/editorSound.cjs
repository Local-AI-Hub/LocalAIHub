const buses=['dialogue','music','effects'];
const route=tr=>tr.bus??(tr.kind==='picture'?'effects':['visual','narration'].includes(tr.kind)?'dialogue':tr.kind);
const controls={
  gate:[-90,-10,-55],lowpass:[1000,22000,16000],width:[0,2,1],pan:[-1,1,0],highpass:[20,300,80], hum:[50,60,60], noise:[1,40,12], floor:[-80,-20,-50],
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
function names(obj){
  const custom=Object.keys(obj||{}).filter(k=>!buses.includes(k));
  if(custom.length>12||custom.some(k=>!/^aux_[a-z0-9_]{1,24}$/.test(k)))throw Error('Name up to twelve additional buses aux_ followed by lowercase letters, digits or underscores.');
  return buses.concat(custom);
}
function busMix(obj){
  fields(obj,names(obj));
  for(const b of Object.values(obj)){
    fields(b,['volume','mute','solo','sound','automation']);
    if(b.automation!=null){
      let last=-1;
      if(!Array.isArray(b.automation)||b.automation.length>32)throw Error('Use at most 32 bus automation keys.');
      for(const k of b.automation){
        if(!Number.isInteger(k.sample)||k.sample<=last||k.sample>345600000||!Number.isFinite(k.gain)||k.gain<0||k.gain>4)throw Error('Order bus sample keys and use gain 0 to 4.');
        last=k.sample;
      }
    }
    if(b.sound)sound(b.sound);
    for(const [k,v] of Object.entries(b))
      if(k!=='sound'&&k!=='automation'&&(k==='volume'?!Number.isFinite(v)||v<0||v>4:typeof v!=='boolean'))throw Error('Check bus volume, mute and solo.');
  }
  return Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,{...v}]));
}
module.exports={names,buses,route,controls,sound,busMix};
