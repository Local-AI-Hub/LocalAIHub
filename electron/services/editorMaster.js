const {expression}=require('./editorSequenceLayers');
const {keysOf}=require('../shared/editorTimeline.cjs');
const format='yuva444p10le';

// Keep all four planes on the same 10-bit grid. zoompan and eq can
// silently negotiate 8-bit formats or drop the alpha plane.
function transform(c,base){
  const keys=keysOf(c),pan=base&&keys.some(k=>k.scale!==1);
  const opacity=keys.some(k=>k.opacity!==1);
  if(!pan&&!opacity&&!c.correction)return '';
  const coord=(axis,size,field)=>{
    if(!pan)return axis;
    const zoom=expression(c,'scale','N');
    return 'clip(('+axis+'+('+size+'*('+zoom+'-1)*('+expression(c,field,'N')+')))/('+zoom+'),0,'+size+'-1)';
  };
  const xy=coord('X','W','x')+','+coord('Y','H','y');
  const {contrast=1,brightness=0,saturation=1}=c.correction||{};
  const sample=(plane,midpoint,gain,bias=0)=>plane+"='clip(("+plane+'('+xy+')-'+midpoint+')*'+gain+'+'+(midpoint+bias)+",0,1023)'";
  return ',geq='+[sample('lum',512,contrast,brightness*1020),sample('cb',512,saturation),sample('cr',512,saturation),
    "a='alpha("+xy+")*("+expression(c,'opacity','N')+")'"].join(':')+':interpolation='+(pan?'bilinear':'nearest');
}
function encode(master){
  if(master==='mxf')return ['-map','[a]','-c:v','dnxhd','-profile:v','dnxhr_hqx','-pix_fmt','yuv422p10le','-threads','2','-c:a','pcm_s24le','-ar','48000'];
  if(master==='exr')return ['-c:v','exr','-compression','zip1','-pix_fmt','gbrapf32le','-threads','2','-start_number','1','-f','image2'];
  if(master==='nested')return ['-map','[a]','-c:v','ffv1','-threads','2','-pix_fmt','yuv444p10le','-c:a','pcm_f32le','-ar','48000'];
  if(master==='png')return ['-c:v','png','-threads','2','-pix_fmt','rgba64be','-start_number','1','-f','image2'];
  const alpha=master==='4444';
  return ['-map','[a]','-c:v','prores_ks','-profile:v',alpha?'4':'3','-threads','2',
    '-pix_fmt',alpha?format:'yuv422p10le',...(alpha?['-alpha_bits','16']:[]),'-c:a','pcm_s24le','-ar','48000'];
}
module.exports={format,transform,encode};
