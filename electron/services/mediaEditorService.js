const photoLimits=require('../shared/photoLimits.cjs');
const path = require('path');
const fs = require('fs-extra');
const { randomUUID } = require('crypto');
const { runCommand } = require('./commandService');
const { probeVideoFile, resolveFfmpegPath } = require('./mediaCompositionService');
const { buildFileArtifact } = require('./pipelineArtifactService');
const { validateRecipe } = require('../shared/mediaEdits.cjs');

// Rasterize each stroke as a sequence of round brush dabs on a transparent RGBA layer.
function paintLayer(strokes, width, height) {
  const pixels = new Uint32Array(width * height);
  for (const stroke of strokes) {
    const rgb = Number.parseInt(stroke.color.slice(1), 16);
    const color = (0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >> 16)) >>> 0;
    const r = Math.max(0.65, stroke.width * width / 2);
    let previous;
    for (const [nx, ny] of stroke.points) {
      const x = nx * (width - 1), y = ny * (height - 1);
      const [px, py] = previous || [x, y];
      const steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / Math.max(1, r / 2)));
      for (let i = 1; i <= steps; i++) {
        const cx = px + (x - px) * i / steps, cy = py + (y - py) * i / steps;
        for (let row = Math.max(0, Math.ceil(cy - r)); row <= Math.min(height - 1, Math.floor(cy + r)); row++) {
          const dx = Math.sqrt(Math.max(0, r * r - (row - cy) ** 2));
          pixels.fill(color, row * width + Math.max(0, Math.ceil(cx - dx)), row * width + Math.min(width, Math.floor(cx + dx) + 1));
        }
      }
      previous = [x, y];
    }
  }
  const header = 'P7\nWIDTH ' + width + '\nHEIGHT ' + height + '\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n';
  return Buffer.concat([Buffer.from(header), Buffer.from(pixels.buffer)]);
}

async function renderMediaEdit(type, input, value, directory, signal, previewTime, compositeContext, isolatedPlate = false) {
  const report={};
  const recipe = validateRecipe(type, value);
  const photo = type === 'photoEditor';
  if (!input?.filePath || !(photo ? ['image'] : ['image','video']).includes(input.kind)) throw new Error('Connect a supported visual input to the editor.');
  const probe = await probeVideoFile(input.filePath);
  const [w, h] = probe.rotated ? [probe.height, probe.width] : [probe.width, probe.height];
  if (!w || !h) throw new Error('The editor could not read the source dimensions.');
  const prefix = path.join(directory, type + '-' + randomUUID());
  const format = photo && previewTime === undefined ? recipe.delivery?.format || 'png' : 'png';
  const outputPath = prefix + (photo ? (format==='jpeg'?'.jpg':'.'+format) : previewTime !== undefined ? '.png' : recipe.delivery?.codec==='dnxhr'?'.mov':'.mp4');
  const adjustedPath=prefix+'-adjusted.pam';
  const styled=photo && recipe.strokes.some(s=>s.brush||s.shape||s.rotation||s.scale||s.hidden||s.opacity!=null);
  const layerPath = prefix + (styled?'-layers.png':'.pam');
  const work=prefix+'-work';
  let timeSeconds = 0;
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe'];
  try {
    if(photo&&recipe.depth16){
      if(format!=='png'&&!recipe.depth16.deliveryCopy)throw Error('Enable 8-bit sRGB delivery copies or choose PNG, TIFF or linear EXR for 16-bit export.');
      await fs.ensureDir(work);
      const depth16=format!=='png'||previewTime!==undefined||compositeContext?.preview?{...recipe.depth16,output:'srgb'}:recipe.depth16;
      const masterPath=format==='png'?outputPath:path.join(work,'delivery16.png');
      await require('./photoHandoff').master({asset:input,recipe:{...recipe,depth16}},work,masterPath,w,h,'png',signal,()=>{},false,compositeContext);
      if(format!=='png'){
        const jpeg=format==='jpeg';
        const options=jpeg?['-filter_complex','format=rgba,split[fg][bg];[bg]lutrgb=r=255:g=255:b=255:a=255[white];[white][fg]overlay=format=rgb','-q:v',String(Math.round(31-(recipe.delivery.quality-1)*29/99)),'-pix_fmt','yuvj444p']:['-c:v','libwebp','-quality',String(recipe.delivery.quality),'-pix_fmt','yuva420p'];
        await runCommand(resolveFfmpegPath(),[...args,'-i',masterPath,...options,'-frames:v','1','-threads','1',outputPath],{signal,errorMessage:'Could not create the sRGB delivery copy.'});
        const size=await probeVideoFile(outputPath);
        await require('./photoProfile').tag(outputPath,size.width,size.height);
      }
    }else if (photo) {
      if(!photoLimits.fits(w,h))throw Error("Resize the photo to at most 16,384 pixels per side and 50.3 megapixels.");
      const color=require('./photoProfile');
      let sourcePath=await color.normalized(input.filePath,work,signal);
      const normalized=new Map([[input.filePath,sourcePath]]);
      for(const layer of recipe.strokes.filter(s=>s.shape==='image'&&!s.hidden)){
        if(!normalized.has(layer.filePath)){
          const meta=await probeVideoFile(layer.filePath);
          if(!photoLimits.fits(meta.width,meta.height))throw Error('Resize the placed image to at most 16,384 pixels per side and 50.3 megapixels.');
          normalized.set(layer.filePath,await color.normalized(layer.filePath,work,signal));
        }
        layer.filePath=normalized.get(layer.filePath);
      }
      const advanced=require('../shared/photoComposite.cjs').advanced(recipe);
      const blended=advanced||recipe.strokes.some(s=>!s.hidden&&s.effects?.blend&&s.effects.blend!=='normal');
      if(blended){
        await fs.ensureDir(work);
        if(advanced){
          const engine=require('./photoCompositeService');
          const {pixels}=await engine.compose(renderMediaEdit,{...input,filePath:sourcePath},recipe,w,h,work,signal,compositeContext);
          sourcePath=path.join(work,'composite.pam');
          await engine.pam(sourcePath,pixels,w,h);
        }else sourcePath=await require('./photoBlend').blendPhoto(renderMediaEdit,{...input,filePath:sourcePath},recipe,w,h,work,signal);
      }else if(recipe.sourceEffects||recipe.adjustments && require('../shared/photoFinish.cjs').fields.some(key=>recipe.adjustments[key])){
        await require('./photoFinish').adjustedSource(sourcePath,adjustedPath,w,h,recipe.adjustments,signal,recipe.sourceEffects);
        sourcePath=adjustedPath;
      }
      args.push('-i', sourcePath);
      const c = recipe.crop;
      const sourceOpacity=!blended&&recipe.sourceOpacity!=null?'format=rgba,colorchannelmixer=aa='+recipe.sourceOpacity:'';
      let crop = 'format=rgba,crop=w=max(1\\,round(iw*' + c.width + ')):h=max(1\\,round(ih*' + c.height + ')):x=iw*' + c.x + ':y=ih*' + c.y + ':exact=1';
      if(recipe.imageSize)crop+=',scale='+recipe.imageSize.width+':'+recipe.imageSize.height+':flags=lanczos';
      if(recipe.canvasSize){
        const {width,height}=recipe.canvasSize;
        crop+=',crop=min(iw\\,'+width+'):min(ih\\,'+height+'):(iw-ow)/2:(ih-oh)/2:exact=1,pad='+width+':'+height+':(ow-iw)/2:(oh-ih)/2:color=black@0';
      }
      if(recipe.delivery?.width)crop+=',scale='+recipe.delivery.width+':'+recipe.delivery.height+':flags=lanczos';
      if(format==='jpeg'){
        crop+=',split[foreground][matte];[matte]lutrgb=r=255:g=255:b=255:a=255[white];[white][foreground]overlay=format=rgb';
      }
      if (!blended&&recipe.strokes.length) {
        const scale = 1;
        const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
        if(styled){
          const {geometry}=require('../shared/photoGeometry.cjs');
          const layout=require("../shared/photoLayout.cjs");
          const layers=recipe.strokes.filter(s=>!s.hidden).map(s=>({...s,rotation:s.rotation||0,scale:s.scale||1,textClip:s.shape==='text'&&s.layout?layout.frame({...s,wrapWidth:s.wrapWidth&&s.wrapWidth*scale},width,height):undefined,matrix:layout.matrix(s,w,h)?.map((v,i)=>i>=4?v*scale:v),...geometry(s,width,height),wrapWidth:s.wrapWidth&&s.wrapWidth*scale,tracking:s.tracking&&s.tracking*scale}));
          for(const layer of layers.filter(l=>l.shape==='image'&&(l.effects||/\.(avif|webp)$/i.test(l.filePath)))){
            const meta=await probeVideoFile(layer.filePath);
            const [lw,lh]=meta.rotated?[meta.height,meta.width]:[meta.width,meta.height];
            await fs.ensureDir(work);
            const pam=path.join(work,randomUUID()+'.pam'),png=pam+'.png';
            await require('./photoFinish').adjustedSource(layer.filePath,pam,lw,lh,null,signal,layer.effects);
            await runCommand(resolveFfmpegPath(),['-v','error','-i',pam,'-frames:v','1',png],{signal,errorMessage:'Could not prepare the image layer.'});
            layer.filePath=png;
          }
          await require('./designPixels').prepare(layers,width,height,work,signal);
          await fs.writeJson(prefix+'.json',{width,height,layers});
          const script=await fs.readFile(path.join(__dirname,'paintEditorLayers.ps1'),'utf8');
          const packed=require('zlib').gzipSync(script).toString('base64');
          const loader="$z=[IO.Compression.GZipStream]::new([IO.MemoryStream]::new([Convert]::FromBase64String('"+packed+"')),[IO.Compression.CompressionMode]::Decompress); & ([scriptblock]::Create([IO.StreamReader]::new($z).ReadToEnd()))";
          await runCommand('powershell.exe',['-NoProfile','-NonInteractive','-Sta','-EncodedCommand',Buffer.from(loader,'utf16le').toString('base64')],{signal,env:{HUB_PAINT_INPUT:prefix+'.json',HUB_PAINT_OUTPUT:layerPath},errorMessage:'Could not draw the photo layers.'});
        }else await fs.writeFile(layerPath,paintLayer(recipe.strokes,width,height));
        // The compositor requests a single full-canvas RGBA plate. Drawing
        // this onto a second fully transparent source adds a redundant
        // full-resolution encode and decode.
        if (isolatedPlate && styled && recipe.sourceOpacity===0 && recipe.strokes.length===1) {
          signal?.throwIfAborted();
          await fs.rename(layerPath,outputPath);
          return {destinationPath:outputPath};
        }
        args.push('-i', layerPath, '-filter_complex', '[1:v]scale=' + w + ':' + h + '[ink];[0:v]'+(sourceOpacity?sourceOpacity+'[base];[base]':'')+'[ink]overlay=format=auto:alpha=straight,' + crop);
      } else args.push('-vf', (sourceOpacity?sourceOpacity+',':'')+crop);
      // Encoder options must follow every input, including the layer image.
      if(format==='jpeg')args.push('-q:v',String(Math.round(31-(recipe.delivery.quality-1)*29/99)),'-pix_fmt','yuvj444p');
      if(format==='webp')args.push('-c:v','libwebp','-quality',String(recipe.delivery.quality),'-pix_fmt','yuva420p');
      args.push('-frames:v', '1', '-threads', '1');
    } else if(recipe.timeline){
      timeSeconds=await require('./editorSequenceRender').renderSequence(recipe.timeline,input,probe,outputPath,{signal,report,time:previewTime,delivery:recipe.delivery});
    } else {
      const video = input.kind === 'video';
      const duration = video ? Math.min(recipe.duration, probe.durationSeconds - recipe.startSeconds) : recipe.duration;
      if (duration < 1/30) throw new Error('Choose a start time inside the video clip.');
      if (video) args.push('-ss', String(recipe.startSeconds));
      args.push('-i', input.filePath);
      const frames = Math.max(1, Math.round(duration * 30));
      const blend = key => '(' + recipe.start[key] + '+(' + recipe.end[key] + '-' + recipe.start[key] + ')*min(1,on/' + Math.max(1,frames-1) + '))';
      const scale = Math.min(1, 1280/Math.max(w,h));
      const size = [w,h].map(n => Math.max(2, 2*Math.round(n*scale/2))).join('x');
      const motion = 'zoompan=z=\'' + blend('zoom') + '\':x=\'(iw-iw/zoom)*' + blend('x') + '\':y=\'(ih-ih/zoom)*' + blend('y') + '\':d=' + (video ? 1 : frames) + ':s=' + size + ':fps=30';
      args.push('-map','0:v:0','-map','0:a?', '-vf',(video ? 'fps=30,' : '') + motion + ',setsar=1', '-t', String(duration), '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart');
    }
    if (!photo && !recipe.timeline && previewTime !== undefined) {
      const end = args.indexOf('-t');
      const actualDuration = Number(args[end + 1]);
      args.splice(end);
      args.splice(args.indexOf('0:a?') - 1, 2);
      const frame = Math.min(Math.round(actualDuration * 30) - 1, Math.max(0, Math.round(previewTime * 30)));
      timeSeconds = frame / 30;
      args[args.indexOf('-vf') + 1] += ",select='eq(n," + frame + ")'";
      args.push('-frames:v', '1', '-threads', '1');
    }
    if(!recipe.timeline&&!recipe.depth16) await runCommand(resolveFfmpegPath(), [...args, outputPath], { signal, errorMessage: 'The editor could not render this source. Check that the file is readable and the selected frames are inside it.', abortMessage:'Media edit cancelled.' });
    if(photo&&!recipe.depth16){
      const size=format==='webp'?await probeVideoFile(outputPath):{};
      await require('./photoProfile').tag(outputPath,size.width,size.height);
    }
    const kind = photo || previewTime !== undefined ? 'image' : 'video';
    const artifact = await buildFileArtifact(outputPath, { kind, role:'generated', displayName: photo ? 'Edited photo' : 'Edited scene' });
    if(report.loudness)artifact.loudness=report.loudness;
    artifact.mediaEdit = { type, recipe:validateRecipe(type,value), sourcePath: input.filePath, sourceKind: input.kind };
    return { outputs: { [kind]: artifact }, timeSeconds, destinationPath: outputPath, message: 'Saved ' + artifact.displayName + '.', preview: artifact.displayName };
  } catch (error) {
    await fs.remove(outputPath);
    throw error;
  } finally { await Promise.all([fs.remove(work),fs.remove(adjustedPath),fs.remove(layerPath),fs.remove(prefix+'.json')]); }
}
async function previewEditor(run, review, args, inspectMedia) {
  const context = review.reviewContext;
  const result = await renderMediaEdit(context.editorType, review.artifact,
    args.recipe ?? context.recipe, run.directories.artifactsDir, run.signal, args.timeSeconds ?? 0,
    run.preview?{cache:new Map(),parents:[],dir:run.directories.artifactsDir,storage:{bytes:0},preview:run.preview}:undefined);
  try {
    const preview = await inspectMedia({ id: review.requestId, outputPath: result.destinationPath, kind: 'image' }, { preview: true });
    return { ...preview, timeSeconds: result.timeSeconds };
  } finally { await fs.unlink(result.destinationPath); }
}
module.exports = { renderMediaEdit, previewEditor };

