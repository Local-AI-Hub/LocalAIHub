const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {validateRecipe}=require('../shared/mediaEdits.cjs');
const {renderMediaEdit}=require('./mediaEditorService');
const {probeVideoFile,resolveFfmpegPath}=require('./mediaCompositionService');
const {runCommand}=require('./commandService');
const {assertNoReparsePointTraversal}=require('./pathSafetyService');
async function presets(root,{action='list',type,name,delivery,brush}){
  if(!['photoEditor','sceneEditor','brush'].includes(type))throw Error('Choose a photo or video preset.');
  const file=path.join(root,'editor-presets-'+type+'.json');
  await assertNoReparsePointTraversal(root,file);
  const items=await fs.pathExists(file)?await fs.readJson(file):[];
  if(action==='list')return {presets:items};
  if(!['save','remove'].includes(action)||typeof name!=='string'||!name.trim()||name.length>80)throw Error('Choose a preset action and a name of up to 80 characters.');
  name=name.trim();const next=items.filter(p=>p.name.toLowerCase()!==name.toLowerCase());
  if(action==='save'&&type==='brush'){
    next.push({name,brush:require('../shared/photoDesign.cjs').preset(brush)});
  }else if(action==='save'){
    const settings={...delivery};delete settings.startFrame;delete settings.endFrame;
    const timeline={id:randomUUID(),autoLength:true,tracks:['visual','narration','music'].map(kind=>({id:randomUUID(),kind,clips:[]}))};
    next.push({name,delivery:validateRecipe(type,{timeline,delivery:settings}).delivery});
  }
  await fs.ensureDir(root);const tmp=file+'.'+randomUUID()+'.tmp';
  try{await fs.writeJson(tmp,next);await fs.rename(tmp,file);}finally{await fs.remove(tmp);}
  return {presets:next};
}
async function analyze(doc,recipe,temp,{layerId}){
  if(doc.type!=='photoEditor')throw Error('Choose a photo project.');
  await fs.ensureDir(temp);const dir=await fs.mkdtemp(path.join(temp,'photo-analysis-'));
  try{
    if(layerId){
      const layer=recipe.strokes.find(s=>s.id===layerId);if(!layer)throw Error('Choose a layer in this project.');
      recipe={...recipe,sourceOpacity:0,strokes:[{...layer,effects:layer.effects&&{...layer.effects,blend:'normal'}}]};
    }
    const {destinationPath}=await renderMediaEdit('photoEditor',doc.asset,recipe,dir,undefined,0);
    const {width,height}=await probeVideoFile(destinationPath);
    const raw=path.join(dir,'pixels');await runCommand(resolveFfmpegPath(),['-v','error','-i',destinationPath,'-pix_fmt','rgba','-f','rawvideo',raw],{errorMessage:'Could not inspect the rendered photo.'});
    const histogram=Array.from({length:3},()=>Array(256).fill(0));
    let left=width,top=height,right=-1,bottom=-1,visible=0,offset=0;
    let carry=Buffer.alloc(0);
    for await(const block of fs.createReadStream(raw)){
      const bytes=carry.length?Buffer.concat([carry,block]):block;
      let i=0;for(;i+4<=bytes.length;i+=4,offset++){
        if(!bytes[i+3])continue;
        visible++;const x=offset%width,y=Math.floor(offset/width);
        left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
        for(let ch=0;ch<3;ch++)histogram[ch][bytes[i+ch]]++;
      }carry=bytes.subarray(i);
    }
    const color=require('./photoProfile');const source=layerId?recipe.strokes[0]?.filePath:doc.asset.filePath;
    return {width,height,visible,bounds:visible?{x:left,y:top,width:right-left+1,height:bottom-top+1}:null,histogram,
      clippedBlack:histogram.map(b=>b[0]),clippedWhite:histogram.map(b=>b[255]),profile:source?color.describe(await color.profile(source)):undefined};
  }finally{await fs.remove(dir);}
}
module.exports={presets,analyze};
