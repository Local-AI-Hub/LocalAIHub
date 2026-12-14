const {selection}=require('./layerEffects.cjs');
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const filters={exposure:[-4,4,1],contrast:[-1,1,.2],saturation:[-1,1,.25],temperature:[-1,1,.2],invert:[0,1,1],soften:[1,32,3]};
function stack(value){
  if(!Array.isArray(value)||value.length>32)throw Error('Use up to 32 filters per stack.');
  return value.map(f=>{
    if(!f||!Object.hasOwn(filters,f.type))throw Error('Choose a supported photo filter.');
    const [lo,hi,initial]=filters[f.type],amount=f.amount??initial,opacity=f.opacity??1;
    if(!Number.isFinite(amount)||amount<lo||amount>hi||!Number.isFinite(opacity)||opacity<0||opacity>1)
      throw Error('Choose a valid filter amount and opacity.');
    return {type:f.type,amount,opacity,...(f.disabled?{disabled:true}:{}),...(f.mask?{mask:selection(f.mask)}:{})};
  });
}
function advanced(recipe){
  return !!(recipe.compositeLayers||recipe.sourceFilters?.length||recipe.strokes?.some(s=>s.shape==='linked'||s.shape==='adjustment'||s.clipped||s.atop||s.filters?.length));
}
module.exports={uuid,filters,stack,advanced};
