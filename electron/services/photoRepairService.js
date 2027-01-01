const photoLimits=require('../shared/photoLimits.cjs');
const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {renderMediaEdit}=require('./mediaEditorService');
const {readPlane,hydrate}=require('./photoMatte');
const {coverage}=require('../shared/layerEffects.cjs');
const {bounds,renderBrushRepair}=require('./photoRepairPixels');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,probeVideoFile}=require('./mediaCompositionService');

const labels=require('../shared/photoRepair.cjs');
const fullCrop={x:0,y:0,width:1,height:1};
async function encode(dir,pixels,w,h,format,filter) {
  const raw=path.join(dir,randomUUID()+'.raw'),png=raw+'.png';
  await fs.writeFile(raw,pixels);
  try{
    await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-f','rawvideo','-pixel_format',format,
      '-video_size',w+'x'+h,'-i',raw,...(filter?['-vf',filter]:[]),'-frames:v','1','-threads','1',png],
      {errorMessage:'Could not prepare the repair image.'});
    return png;
  }finally{await fs.remove(raw);}
}

async function selectionMask(doc,recipe,image,dir) {
  if(!recipe.selection)throw Error('Make a selection in the photo editor first.');
  const selection=await hydrate(recipe.selection,dir);
  const owner=recipe.strokes.find(s=>s.id===recipe.selectionLayerId);
  // Color selections follow the pixels on which the selection was drawn.
  const local=selection.shape==='color'||selection.combine?.some(v=>v.selection.shape==='color')||owner?await readPlane(await require('./photoProfile').normalized(owner?.filePath||doc.asset.filePath,dir),dir):image;
  const mask=coverage(selection,local.width,local.height,local.pixels,0);
  if(!owner)return mask;
  const rgba=Buffer.alloc(mask.length*4,255);
  for(let i=0;i<mask.length;i++)rgba[i*4+3]=mask[i];
  const filePath=await encode(dir,rgba,local.width,local.height,'rgba');
  const layer={...owner,filePath,hidden:false,opacity:1,effects:undefined};
  const projection=await renderMediaEdit('photoEditor',doc.asset,{sourceOpacity:0,strokes:[layer]},dir);
  const placed=await readPlane(projection.destinationPath,dir);
  const result=new Uint8Array(placed.width*placed.height);
  for(let i=0;i<result.length;i++)result[i]=placed.pixels[i*4+3];
  return result;
}

async function inpaintStatus(backend,resolveTool){
  if(!['forge','automatic1111'].includes(backend))throw Error('Choose Forge or Automatic1111 for inpainting.');
  const tool=await resolveTool(backend);
  const name=backend==='forge'?'Forge':'Automatic1111';
  if(!tool||tool.installed===false||tool.status==='not-installed'){
    return {message:name+' is not installed. Install Forge or Automatic1111 from the Store, then launch it from Library with a Stable Diffusion checkpoint. If you already installed the other backend, select it above.'};
  }
  if(tool.status!=='running')return {message:name+' is installed but not ready. Launch it from Library with a Stable Diffusion checkpoint and wait for it to finish starting.'};
  return {tool,message:name+' is running. Inpainting uses its current Stable Diffusion checkpoint.'};
}

async function inpaint(image,mask,rect,options,dir,tool) {
  const backend=options.backend||'forge',strength=options.strength??.65,prompt=options.prompt??'';
  if(!['forge','automatic1111'].includes(backend)||typeof prompt!=='string'||prompt.length>4000||
     !Number.isFinite(strength)||strength<=0||strength>1)throw Error('Choose a local inpainting backend, a prompt up to 4,000 characters and strength above zero through one.');
  const {inpaintWithWorkflowTool}=require('./workflowToolService');
  // Keep context around small defects without downscaling the entire photograph.
  const margin=Math.max(32,Math.ceil(Math.max(rect.width,rect.height)*.25));
  const x=Math.max(0,rect.left-margin),y=Math.max(0,rect.top-margin);
  const w=Math.min(image.width,rect.left+rect.width+margin)-x,h=Math.min(image.height,rect.top+rect.height+margin)-y;
  const scale=Math.min(1,512/Math.max(w,h));
  const size=n=>Math.max(64,8*Math.round(n*scale/8));
  const width=size(w),height=size(h);
  const init=Buffer.alloc(w*h*4),binary=Buffer.alloc(w*h);
  for(let j=0;j<h;j++){
    const offset=(y+j)*image.width+x;
    image.pixels.copy(init,j*w*4,offset*4,(offset+w)*4);
    for(let i=0;i<w;i++)binary[j*w+i]=mask[offset+i]?255:0;
  }
  const filter='scale='+width+':'+height;
  const input=await encode(dir,init,w,h,'rgba',filter+':flags=lanczos');
  // Keep even narrow positive regions when reducing the mask for inference.
  const stencil=await encode(dir,binary,w,h,'gray',filter+":flags=area,lut=y='if(gt(val,0),255,0)'");
  const bytes=await inpaintWithWorkflowTool(tool,{image:(await fs.readFile(input)).toString('base64'),
    mask:(await fs.readFile(stencil)).toString('base64'),width,height,prompt,strength});
  const result=path.join(dir,'backend.png'),raw=path.join(dir,'restored.rgba');
  await fs.writeFile(result,bytes);
  const info=await probeVideoFile(result);
  if(info.width!==width||info.height!==height)throw Error('The inpainting backend returned a different image size. The repair could not be aligned.');
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe','-i',result,
    '-vf','scale='+w+':'+h+':flags=lanczos,crop='+rect.width+':'+rect.height+':'+(rect.left-x)+':'+(rect.top-y)+':exact=1',
    '-frames:v','1','-pix_fmt','rgba','-f','rawvideo',raw],{errorMessage:'Could not align the local inpainting result.'});
  const data=await fs.readFile(raw);
  if(data.length!==rect.width*rect.height*4)throw Error('The inpainting response was incomplete.');
  for(let j=0;j<rect.height;j++)for(let i=0;i<rect.width;i++)
    data[4*(j*rect.width+i)+3]=mask[(rect.top+j)*image.width+rect.left+i];
  return data;
}

async function prepareRepair(doc,recipe,options,dir,resolveTool) {
  const mode=options?.mode;
  if(doc.type!=='photoEditor'||!Object.hasOwn(labels,mode))throw Error('Choose a photo repair tool.');
  if(recipe.strokes.length>=photoLimits.maxLayers)throw Error('The photo already has 256 layers. Remove a layer before adding a repair.');
  const selection=['patch','inpaint'].includes(mode);
  if(selection&&!recipe.selection)throw Error('Make a selection in the photo editor first.');
  let tool;
  if(mode==='inpaint'){
    if(recipe.depth16&&!recipe.depth16.aiPlate)throw Error('Enable 8-bit AI repair plates under Export before inpainting.');
    const status=await inpaintStatus(options.backend||'forge',resolveTool);
    if(!status.tool)throw Error(status.message);
    tool=status.tool;
  }
  const dimensions=await probeVideoFile(doc.asset.filePath);
  if(dimensions.width*dimensions.height>33554432)throw Error('Use a photo of up to 32 megapixels for repairs.');
  const sourceRecipe={...recipe,crop:fullCrop,canvasSize:undefined,imageSize:undefined,delivery:undefined};
  const deep=mode==='inpaint'?null:recipe.depth16;
  let image;
  if(deep){
    const [width,height]=dimensions.rotated?[dimensions.height,dimensions.width]:[dimensions.width,dimensions.height];
    const {pixels}=await require('./photoCompositeService').compose(renderMediaEdit,doc.asset,sourceRecipe,width,height,dir);
    image={width,height,pixels};
  }else{
    const rendered=await renderMediaEdit('photoEditor',doc.asset,recipe.depth16?{...sourceRecipe,depth16:{...recipe.depth16,output:'srgb'}}:sourceRecipe,dir);
    image=await readPlane(rendered.destinationPath,dir);
  }
  const mask=selection?await selectionMask(doc,recipe,image,dir):null;
  let rect,data;
  if(mode==='inpaint'){
    rect=bounds(mask,image.width,image.height);
    data=await inpaint(image,mask,rect,options,dir,tool);
  }else{
    ({rect,data}=await renderBrushRepair(image,mask,options));
  }
  const png=await encode(dir,deep?Buffer.from(data.buffer,data.byteOffset,data.byteLength):data,rect.width,rect.height,deep?'rgba64le':'rgba');
  if(deep)await require('./photoProfile').tag(png,rect.width,rect.height,require('./photoICC').profile(deep.working).bytes);
  return {png,layer:{id:randomUUID(),shape:'image',color:'#ffffff',width:.01,repairMode:mode,...(mode==='inpaint'&&recipe.depth16?{name:'AI repair (8-bit sRGB)'}:{}),
    points:[[rect.left/image.width,rect.top/image.height],[(rect.left+rect.width)/image.width,(rect.top+rect.height)/image.height]]}};
}
async function selectionPreview(doc,recipe,tempRoot){
  if(doc.type!=='photoEditor'||!recipe.selection)throw Error('Choose a photo selection to preview.');
  await fs.ensureDir(tempRoot);
  const dir=await fs.mkdtemp(path.join(tempRoot,'repair-selection-'));
  try{
    const size=await probeVideoFile(doc.asset.filePath);
    const [width,height]=size.rotated?[size.height,size.width]:[size.width,size.height];
    if(width*height>33554432)throw Error('Use a photo of up to 32 megapixels for repairs.');
    // Geometric selection coverage only needs the pixel count. Color selections
    // and placed images are decoded in selectionMask in their original space.
    const mask=await selectionMask(doc,recipe,{width,height,pixels:{length:width*height*4}},dir);
    const scale=Math.min(1,1000/Math.max(width,height));
    const filter='scale='+Math.max(1,Math.round(width*scale))+':'+Math.max(1,Math.round(height*scale))+':flags=area';
    const png=await encode(dir,mask,width,height,'gray',filter);
    return 'data:image/png;base64,'+(await fs.readFile(png)).toString('base64');
  }finally{await fs.remove(dir);}
}
module.exports={prepareRepair,selectionPreview,selectionMask,inpaintStatus};
