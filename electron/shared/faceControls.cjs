const {check}=require('./performance.cjs');
const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
const clamp=x=>Math.max(0,Math.min(1,x));
const aliases={jawOpen:['jaw','mandible'],tongueUp:['tonguetip','tongue02'],tongueOut:['tongue','tongue01'],
  lowerTeeth:['lowerteeth','teethlower'],browInnerUp:['innerbrowup'],wrinkleBrow:['foreheadwrinkle'],
  headYaw:['head'],headPitch:['head'],neckYaw:['neck'],neckPitch:['neck']};
const axes={jawOpen:[22,0,0],tongueUp:[-18,0,0],tongueOut:[12,0,0],lowerTeeth:[22,0,0],
  headYaw:[0,0,24],headPitch:[-14,0,0],neckYaw:[0,0,10],neckPitch:[-7,0,0]};
for(const side of ['Left','Right']){
  const l=side[0],sign=l==='L'?1:-1;
  for(const [n,names,axis] of [
    ['eyeBlink',['blink','upperlid','lidupper'],[24,0,0]],['browOuterUp',['brow','eyebrow'],[-12,0,0]],
    ['mouthSmile',['smile','lipcorner'],[0,0,12*sign]],['cheekSquint',['cheek'],[-8,0,0]],
    ['eyeLookIn',['eye'],[0,0,-18*sign]],['eyeLookOut',['eye'],[0,0,18*sign]],
    ['eyeLookUp',['eye'],[-14,0,0]],['eyeLookDown',['eye'],[14,0,0]]]){
    aliases[n+side]=names.flatMap(a=>[a+l,l+a,a+side,side+a]).concat(n+l);
    axes[n+side]=axis;
  }
}
function validate(map,solver){
  check(map&&typeof map==='object'&&!Array.isArray(map)&&Object.keys(map).length<=160,'Use a facial control map with up to 160 channels.');
  for(const [name,item] of Object.entries(map)){
    check(name.trim()&&name.length<=128,'Name each facial control.');
    if(item===null)continue;
    const list=Array.isArray(item)?item:[item];
    check(list.length&&list.length<=12,'Use one to twelve destinations per control.');
    for(const d of list){
      if(typeof d==='string'||typeof d?.morph==='string'){
        const target=typeof d==='string'?d:d.morph;
        check(target.trim()&&target.length<=128&&(!solver||solver.expressions.includes(target)),'Choose an existing facial morph target.');
        if(typeof d!=='string')check(Number.isFinite(d.gain??1)&&(d.gain??1)>=0&&(d.gain??1)<=3&&
          Number.isFinite(d.threshold??0)&&(d.threshold??0)>=0&&(d.threshold??0)<1,'Use morph gain from 0 to 3 and a threshold below 1.');
      }else{
        check(d&&Number.isInteger(d.bone)&&d.bone>=0&&(!solver||solver.bones.some(b=>b.id===d.bone))&&
          Array.isArray(d.degrees)&&d.degrees.length===3&&d.degrees.every(x=>Number.isFinite(x)&&Math.abs(x)<=180),
          'Choose a facial bone ID and three local rotation angles in degrees.');
      }
    }
  }
}
function controls(solver,map={},roles={}){
  validate(map,solver);
  const morphs=new Map(solver.expressions.map(n=>[norm(n),n]));
  const suggestions=Object.create(null);
  for(const name of solver.expressions){
    if(Object.keys(suggestions).length>=120)break;
    if(name.length<=128&&/^(?:jaw|brow|eye|cheek|tongue|mouth|nose|viseme_)/.test(name))suggestions[name]=name;
  }
  for(const [n,names] of Object.entries(aliases)){
    const matches=[norm(n),...names.map(norm)];
    const shape=matches.map(k=>morphs.get(k)).find(Boolean);
    const role=n.startsWith('head')?'head':n.startsWith('neck')?'neck':null;
    const joint=solver.bones.find(b=>role&&roles[role]!=null?b.id===roles[role]:matches.includes(norm(b.name)));
    if(shape)suggestions[n]=shape;
    else if(joint&&axes[n])suggestions[n]={bone:joint.id,degrees:axes[n]};
  }
  // A child already inherits jaw rotation. Only drive detached teeth separately.
  const jaw=map.jawOpen??suggestions.jawOpen;
  const teeth=suggestions.lowerTeeth;
  if(teeth?.bone!=null){
    let b=solver.bones.find(b=>b.id===teeth.bone);
    while(b){if([jaw].flat().some(j=>j?.bone===b.id)){delete suggestions.lowerTeeth;break;}b=solver.bones.find(v=>v.id===b.parent);}
  }
  const resolve=n=>Object.hasOwn(map,n)?map[n]:suggestions[n]??morphs.get(norm(n));
  function key(frame,values,gain=1,missing=new Set()){
    const weights=Object.create(null),rotations={};
    const all={...values};
    if(values.jawOpen!=null&&resolve('lowerTeeth'))all.lowerTeeth=values.jawOpen;
    if(values.browInnerUp!=null){
      for(const n of ['wrinkleBrow','browOuterUpLeft','browOuterUpRight'])if(resolve(n))all[n]??=values.browInnerUp*(n==='wrinkleBrow'?values.browInnerUp:.55);
    }
    for(const [n,x] of Object.entries(all)){
      const dest=resolve(n);
      if(!dest){if(x)missing.add(n);continue;}
      for(const d of Array.isArray(dest)?dest:[dest]){
        if(typeof d==='string')weights[d]=Math.max(weights[d]||0,+clamp(x*gain).toFixed(4));
        else if(d.morph){
          const floor=d.threshold??0;
          const response=clamp((x*gain-floor)/(1-floor)*(d.gain??1));
          weights[d.morph]=Math.max(weights[d.morph]||0,+response.toFixed(4));
        }else{
          const r=rotations[d.bone]??=[0,0,0];
          d.degrees.forEach((angle,i)=>r[i]+=+(angle*x*gain).toFixed(4));
        }
      }
    }
    return {frame,...(Object.keys(weights).length?{weights}:{}),...(Object.keys(rotations).length?{rotations}:{})};
  }
  return {suggestions,resolve,key};
}
module.exports={controls,validate,clamp};
