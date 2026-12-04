const path=require('path');
const fs=require('fs-extra');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath}=require('./mediaCompositionService');
const {composite}=require('../shared/layerEffects.cjs');

// Keep ordinary consecutive layers in one rasterization. Isolate layers whose
// blend function needs the pixels already painted underneath them.
async function blendPhoto(render,input,recipe,w,h,dir,signal){
  const groups=[{mode:'normal',strokes:[]}];
  for(const layer of recipe.strokes.filter(s=>!s.hidden)){
    const mode=layer.effects?.blend||'normal';
    if(mode!=='normal'||groups.at(-1).mode!=='normal')groups.push({mode,strokes:[]});
    groups.at(-1).strokes.push({...layer,effects:layer.effects&&{...layer.effects,blend:'normal'}});
  }
  const base=Buffer.alloc(w*h*4);
  for(const [i,group] of groups.entries()){
    const sub={sourceOpacity:i?0:recipe.sourceOpacity,adjustments:i?undefined:recipe.adjustments,sourceEffects:i?undefined:recipe.sourceEffects,strokes:group.strokes};
    const {destinationPath}=await render('photoEditor',input,sub,dir,signal);
    const raw=path.join(dir,'plane.rgba');
    await runCommand(resolveFfmpegPath(),['-v','error','-y','-i',destinationPath,'-pix_fmt','rgba','-f','rawvideo',raw],{signal,errorMessage:'Could not composite the photo layers.'});
    composite(base,await fs.readFile(raw),group.mode);
    await fs.remove(destinationPath);
  }
  const file=path.join(dir,'composite.pam');
  await fs.writeFile(file,'P7\nWIDTH '+w+'\nHEIGHT '+h+'\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n');
  await fs.appendFile(file,base);
  return file;
}
module.exports={blendPhoto};

