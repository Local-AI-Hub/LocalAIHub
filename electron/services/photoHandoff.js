const photoLimits=require('../shared/photoLimits.cjs');
const fs=require('fs-extra');
const path=require('path');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,probeVideoFile}=require('./mediaCompositionService');
const {renderMediaEdit}=require('./mediaEditorService');
const {processBand,composite}=require('../shared/layerEffects.cjs');
const {adjustBand}=require('../shared/photoFinish.cjs');
const {filterStack}=require('./photoCompositeService');

const formats={exportPsd:'psd',exportPsb:'psb',exportTiff:'tiff',exportExr:'exr'};
const layeredWarning='Source canvas before crop or resize. Text, drawings, links, transformed or styled masks and effects become pixels. Clipping chains are combined. Adjustments become approximate clipping plates. Simple isolated folders and untransformed image mattes remain editable. Complex group effects bake to plates. Keep the Hub project for native editing.';
const masterWarning='Uses 16-bit SDR processing for supported edits. Text, drawing, transformed images, links, edge refinement, softening or profile conversion can require an 8-bit render. EXR stores normalized display values, without HDR reconstruction.';

async function dimensions(file){
  const m=await probeVideoFile(file);
  const [w,h]=m.rotated?[m.height,m.width]:[m.width,m.height];
  if(!photoLimits.fits(w,h))throw Error('Use images up to 16,384 pixels per side and 50.3 megapixels.');
  return [w,h];
}
async function supports16(doc,w,h,dir,signal){
  const r=doc.recipe;
  const styled=require('../shared/photoComposite.cjs').styled;
  if(r.groupEffects||styled(r.sourceEffects)||r.sourceEffects?.refine||[r.sourceEffects,...r.strokes.map(s=>s.effects)].some(f=>styled(f)||f?.mask?.seed||f?.mask?.combine||f?.mask?.expand))return false;
  for(const layer of [{filePath:doc.asset.filePath,filters:r.sourceFilters,source:true},...r.strokes.filter(s=>!s.hidden)]){
    signal.throwIfAborted();
    if(!layer.source&&(layer.shape!=='image'||layer.warp||layer.clipped||layer.atop||layer.layout||layer.rotation||
      (layer.scale??1)!==1||layer.effects?.refine||
      JSON.stringify(layer.points)!=='[[0,0],[1,1]]'))return false;
    if(layer.filters?.some(f=>!f.disabled&&(f.mask?.shape==='matte'||f.mask?.combine||f.mask?.expand||f.radius||f.type==='soften'||f.type==='lens'||f.mask?.seed)))return false;
    const [x,y]=await dimensions(layer.filePath);
    if(x!==w||y!==h||await require('./photoProfile').normalized(layer.filePath,dir,signal)!==layer.filePath)return false;
  }
  return true;
}
async function ff(args,signal){
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-filter_threads','1','-protocol_whitelist','file,pipe',...args],
    {signal,errorMessage:'Could not process this photo master. Check the input image and free disk space.'});
}
async function master(doc,dir,target,w,h,format,signal,progress,allow8,context){
  const r=doc.recipe,raw=path.join(dir,'master.rgba');
  if(r.depth16&&format==='exr'&&r.depth16.output!=='linear')throw Error('Choose linear sRGB output for untagged linear EXR.');
  const native=r.depth16||await supports16(doc,w,h,dir,signal);
  let input,filters=[];
  if(native){
    const layers=[{filePath:doc.asset.filePath,filters:r.sourceFilters,opacity:r.sourceOpacity,effects:r.sourceEffects},...r.strokes.filter(s=>!s.hidden)];
    let base;
    if(r.depth16){
      progress('Compositing 16-bit layers in '+r.depth16.working);
      base=(await require('./photoCompositeService').compose(renderMediaEdit,doc.asset,r,w,h,dir,signal,context)).pixels;
      require('./photoICC').convert(base,r.depth16.working,r.depth16.output);
    }else for(const [index,l] of layers.entries()){
      progress('Processing 16-bit layer '+(index+1)+' of '+layers.length);
      await ff(['-i',l.filePath,'-frames:v','1','-pix_fmt','rgba64le','-f','rawvideo',raw],signal);
      const data=await fs.readFile(raw);
      await fs.remove(raw);
      if(data.length!==w*h*8)throw Error('The source dimensions changed during export.');
      const pixels=new Uint16Array(data.buffer,data.byteOffset,w*h*4);
      let effects=l.effects;
      if(effects?.mask?.shape==='matte')effects={...effects,mask:await require('./photoMatte').hydrate(effects.mask,dir)};
      for(let y=0;y<h;y+=128){
        signal.throwIfAborted();
        const start=y*w*4,end=(y+128)*w*4,band=pixels.subarray(start,end);
        if(effects)processBand(band,w,h,y,effects,65535);
        if(!index&&r.adjustments)adjustBand(band,w,h,y,r.adjustments,65535);
        await filterStack(band,l.filters,w,h,dir,signal,65535,y);
        if(l.opacity!=null)for(let i=3;i<band.length;i+=4)band[i]=Math.round(band[i]*l.opacity);
        if(base)composite(base.subarray(start,end),band,l.effects?.blend,65535);
        await new Promise(setImmediate);
      }
      base??=pixels;
    }
    await fs.writeFile(raw,Buffer.from(base.buffer,base.byteOffset,base.byteLength));
    input=['-f','rawvideo','-pixel_format','rgba64le','-video_size',w+'x'+h,'-i',raw];
    const c=r.crop;
    filters.push('crop='+Math.max(1,Math.round(w*c.width))+':'+Math.max(1,Math.round(h*c.height))+':'+Math.round(w*c.x)+':'+Math.round(h*c.y)+':exact=1');
    const resize=s=>filters.push('scale='+s.width+':'+s.height+':flags=lanczos','format=rgba64le');
    if(r.imageSize)resize(r.imageSize);
    if(r.canvasSize){
      const {width:x,height:y}=r.canvasSize;
      filters.push("crop='min(iw,"+x+")':'min(ih,"+y+")':(iw-ow)/2:(ih-oh)/2:exact=1",'pad='+x+':'+y+':(ow-iw)/2:(oh-ih)/2:color=black@0');
    }
    if(r.delivery?.width)resize(r.delivery);
  }else{
    if(!allow8)throw Error('This document requires the 8-bit renderer. Confirm the precision loss before exporting.');
    progress('Rendering edits at 8 bits');
    const out=await renderMediaEdit('photoEditor',doc.asset,{...r,delivery:r.delivery&&{...r.delivery,format:'png'}},dir,signal);
    input=['-i',out.destinationPath];
  }
  progress('Encoding '+format.toUpperCase());
  filters.push('format='+(format==='exr'?'gbrapf32le':format==='png'?'rgba64be':'rgba64le'));
  await ff([...input,'-vf',filters.join(','),'-frames:v','1','-threads','1','-c:v',format,'-f','image2','-update','1',target],signal);
  if(r.depth16){
    if(format!=='exr')await require('./photoProfile').tag(target,w,h,require('./photoICC').profile(r.depth16.output).bytes);
    return '16-bit SDR composite. '+(format==='exr'?'Untagged linear sRGB EXR.':'Embedded RGB profile: '+r.depth16.output);
  }
  return native?'16-bit SDR processing.':'8-bit render stored in a higher-depth container.';
}
module.exports={formats,dimensions,master,layeredWarning,masterWarning};
