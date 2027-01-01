const {selection}=require('./layerEffects.cjs');
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const filters={lens:[-.5,.5,.1],frequencyLow:[0,1,1],frequencyHigh:[0,2,1],dodge:[0,1,.25],burn:[0,1,.25],highPass:[0,4,1],sharpen:[0,3,1],localContrast:[-1,2,.4],denoise:[0,1,.5],hue:[-180,180,30],shadows:[-1,1,.25],highlights:[-1,1,-.25],vibrance:[-1,1,.25],red:[-1,1,.1],green:[-1,1,.1],blue:[-1,1,.1],exposure:[-4,4,1],contrast:[-1,1,.2],saturation:[-1,1,.25],temperature:[-1,1,.2],invert:[0,1,1],soften:[1,32,3]};
function stack(value){
  if(!Array.isArray(value)||value.length>32)throw Error('Use up to 32 filters per stack.');
  return value.map(f=>{
    if(!f||!Object.hasOwn(filters,f.type))throw Error('Choose a supported photo filter.');
    const [lo,hi,initial]=filters[f.type],amount=f.amount??initial,opacity=f.opacity??1;
    if(!Number.isFinite(amount)||amount<lo||amount>hi||!Number.isFinite(opacity)||opacity<0||opacity>1)
      throw Error('Choose a valid filter amount and opacity.');
    const detail={};
    if(['frequencyLow','frequencyHigh','highPass','sharpen','localContrast','denoise'].includes(f.type)){
      const radius=f.radius??({sharpen:1,localContrast:20,denoise:2,frequencyLow:6,frequencyHigh:6,highPass:6})[f.type],threshold=f.threshold??(f.type==='denoise'?24:0);
      if(!Number.isInteger(radius)||radius<1||radius>128||!Number.isFinite(threshold)||threshold<0||threshold>255)
        throw Error('Use a detail radius of 1-128 pixels and threshold from 0 to 255.');
      Object.assign(detail,{radius,threshold});
      if(f.type==='frequencyHigh'){
        detail.lowExposure=f.lowExposure??0;
        detail.smooth=f.smooth??0;
        if(!Number.isFinite(detail.lowExposure)||Math.abs(detail.lowExposure)>3||!Number.isFinite(detail.smooth)||detail.smooth<0||detail.smooth>1)
          throw Error('Set low-band exposure within three stops and smoothing between zero and one.');
      }
    }
    return {type:f.type,amount,opacity,...detail,...(f.disabled?{disabled:true}:{}),...(f.mask?{mask:selection(f.mask)}:{})};
  });
}
function styled(fx){return !!(fx?.overlay||fx?.bevel||fx?.blendIf||fx?.shadow||fx?.glow||fx?.outline||fx?.fillOpacity!=null);}
function advanced(recipe){
  return !!(recipe.depth16||recipe.groupEffects||styled(recipe.sourceEffects)||recipe.compositeLayers||recipe.sourceFilters?.length||recipe.strokes?.some(s=>s.brush?.paint&&s.brush.paint!=='normal'||styled(s.effects)||s.shape!=='image'&&Object.keys(s.effects||{}).some(k=>k!=='blend')||s.shape==='linked'||s.shape==='adjustment'||s.clipped||s.atop||s.filters?.length));
}
module.exports={styled,uuid,filters,stack,advanced};
