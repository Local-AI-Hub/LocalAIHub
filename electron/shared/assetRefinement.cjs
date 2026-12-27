// Shared Studio and graph configuration. All stages are opt-in.
const defaults={geometry:false,frameSpan:1.5,project:false,views:[],target:0,quads:false,transfer:false,preset:'none',delight:0};
const presets=['none','matte','plastic','ceramic','wood','metal'];
const enabled=o=>!!(o.geometry||o.project||o.views?.length||o.target||o.quads||o.transfer||o.preset!=='none'||o.delight);
function validate(o,generate){
  const range=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
  if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!Object.hasOwn(defaults,k))||
      ['geometry','project','quads','transfer'].some(k=>typeof o[k]!=='boolean'))return 'Check the refinement options.';
  if(o.target!==0&&(!Number.isInteger(o.target)||!range(o.target,64,200000)))return 'Choose 64 to 200,000 triangles, or zero to keep the resolution.';
  if(!presets.includes(o.preset)||!range(o.delight,0,1)||o.delight&&o.preset==='none')return 'Choose a material preset for delighting and a strength from 0 to 1.';
  if(!Array.isArray(o.views)||o.views.length>6||o.project&&!generate&&!o.views.length)return 'Choose one to six source photos for projection.';
  if(!range(o.frameSpan,.5,10)||o.geometry&&o.views.length<2)return 'Use at least two calibrated views and a frame width from 0.5 to 10 mesh spans.';
  for(const v of o.views){
    if(!v||typeof v.filePath!=='string'||!v.filePath||!range(v.yaw,-360,360)||!range(v.pitch??0,-90,90)||
      !range(v.dx??0,-.5,.5)||!range(v.dy??0,-.5,.5)||!range(v.zoom??1,.5,2)||
      !['auto','alpha','border','subject'].includes(v.isolation??'auto')||!range(v.threshold??.18,.001,1))
      return 'Use a photo path and yaw in degrees for each camera. Check pitch, scale and mask settings.';
  }
}
module.exports={defaults,presets,validate,enabled};
