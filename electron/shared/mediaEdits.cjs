const photoLimits=require('./photoLimits.cjs');
const timeline = require('./editorTimeline.cjs');
const defaults = {
  photoEditor: { crop: { x: 0, y: 0, width: 1, height: 1 }, strokes: [] },
  sceneEditor: { startSeconds: 0, duration: 5, start: { zoom: 1, x: 0.5, y: 0.5 }, end: { zoom: 1.15, x: 0.5, y: 0.5 } },
};

function number(value, low, high, label) {
  if (!Number.isFinite(value) || value < low || value > high) throw new Error('Choose a ' + label + ' between ' + low + ' and ' + high + '.');
  return value;
}

function validateRecipe(type, value = {}) {
  const recipe = { ...defaults[type], ...value };
  const unit = (n, label) => number(n, 0, 1, label);
  if (type === 'sceneEditor') {
    const sequence=recipe.timeline && timeline.validate(recipe.timeline);
    const delivery={};
    if(recipe.delivery){
      const {startFrame,endFrame,width,height,fps}=recipe.delivery;
      if(!recipe.timeline)throw Error('Open a timeline to choose video delivery settings.');
      if(recipe.delivery.captionSidecar){
        if(!['srt','vtt'].includes(recipe.delivery.captionSidecar))throw Error('Choose SRT or WebVTT captions.');
        delivery.captionSidecar=recipe.delivery.captionSidecar;
      }
      const total=timeline.duration(sequence);
      if(startFrame!=null||endFrame!=null){
        if(!Number.isInteger(startFrame)||!Number.isInteger(endFrame)||startFrame<0||endFrame<=startFrame||endFrame>total)throw Error('Choose an export range inside the timeline, with the end frame after the start.');
        Object.assign(delivery,{startFrame,endFrame});
      }
      if(width!=null||height!=null){
        if(![width,height].every(v=>Number.isInteger(v)&&v>=2&&v<=4096&&v%2===0))throw Error('Use even export dimensions from 2 to 4096 pixels.');
        Object.assign(delivery,{width,height});
      }
      if(fps!=null){
        if(![24,25,30,50,60].includes(fps))throw Error('Choose a supported export frame rate.');
        delivery.fps=fps;
      }
    }
    const frame = f => ({ zoom: number(f?.zoom, 1, 4, 'zoom'), x: unit(f?.x, 'horizontal position'), y: unit(f?.y, 'vertical position') });
    return { ...(sequence ? {timeline:sequence} : {}), ...(recipe.delivery?{delivery}:{}), startSeconds: number(recipe.startSeconds, 0, 86400, 'start time'), duration: number(recipe.duration, 0.1, 600, 'duration'), start: frame(recipe.start), end: frame(recipe.end) };
  }
  const c = recipe.crop;
  const crop = { x: unit(c?.x, 'crop position'), y: unit(c?.y, 'crop position'), width: number(c?.width, 0.0000001, 1, 'width'), height: number(c?.height, 0.0000001, 1, 'height') };
  if (crop.x + crop.width > 1.000001 || crop.y + crop.height > 1.000001) throw new Error('Keep the crop inside the image.');
  let points = 0;
  if (!Array.isArray(recipe.strokes) || recipe.strokes.length > photoLimits.maxLayers) throw new Error('Use up to 256 drawing layers.');
  const strokes = recipe.strokes.map(stroke => {
    if (!/^#[a-f0-9]{6}$/i.test(stroke?.color) || !Array.isArray(stroke.points) || !stroke.points.length ||
        (points += stroke.points.length) > photoLimits.maxPoints) throw new Error('Use a hex color and up to 32,000 drawing points in total.');
    const shape=stroke.shape || 'brush';
    if (!['brush','line','arrow','text','rectangle','ellipse','path','image','linked','adjustment'].includes(shape)) throw Error('Choose a supported photo layer.');
    const extra=require('./photoDesign.cjs').validate(stroke,shape);
    if(shape==='linked'){
      if(!require('./photoComposite.cjs').uuid.test(stroke.projectId))throw Error('Choose a linked photo project.');
      extra.projectId=stroke.projectId;
    }
    if(stroke.name){
      if(typeof stroke.name!=='string'||stroke.name.length>200)throw Error('Use a layer name up to 200 characters.');
      extra.name=stroke.name;
    }
    if(stroke.filters)extra.filters=require('./photoComposite.cjs').stack(stroke.filters);
    if(stroke.clipped)extra.clipped=true;
    if(stroke.atop)extra.atop=true;
    if(shape!=='image'&&stroke.effects?.blend)extra.effects=require('./layerEffects.cjs').effects({blend:stroke.effects.blend});
    if(stroke.layout)extra.layout=require('./photoLayout.cjs').validate(stroke.layout);
    if(stroke.opacity!=null)extra.opacity=number(stroke.opacity,0,1,'layer opacity');
    if(stroke.groupId){
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(stroke.groupId))throw Error('Use a UUID for the layer group.');
      extra.groupId=stroke.groupId;
    }
    if(stroke.shape) extra.shape=shape;
    if(stroke.hidden) extra.hidden=true;
    if(stroke.locked) extra.locked=true;
    if(stroke.rotation) extra.rotation=number(stroke.rotation,-360,360,'rotation');
    if(stroke.scale!=null) extra.scale=number(stroke.scale,0.05,10,'layer scale');
    if(stroke.dashed)extra.dashed=true;
    if(shape==='image'){
      if(typeof stroke.filePath!=='string'||!(/^[A-Za-z]:[\\/]/).test(stroke.filePath)||/[\x00-\x1f]/.test(stroke.filePath)||!(/\.(png|jpe?g|bmp|gif|tiff?|webp|avif)$/i).test(stroke.filePath)) throw Error('Choose a local PNG, JPEG, GIF, BMP, TIFF, WebP or AVIF image layer.');
      extra.filePath=stroke.filePath;
      if(stroke.repairMode && Object.hasOwn(require('./photoRepair.cjs'),stroke.repairMode))extra.repairMode=stroke.repairMode;
      if(stroke.effects)extra.effects=require('./layerEffects.cjs').effects(stroke.effects);
    }
    if(shape==='text'){
      for(const [key,min,max] of [['wrapWidth',1,32768],['lineSpacing',.25,8],['tracking',-20,200]])if(stroke[key]!=null)extra[key]=number(stroke[key],min,max,key);
      if(stroke.align){if(!['left','center','right'].includes(stroke.align))throw Error('Choose a paragraph alignment.');extra.align=stroke.align;}
      for(const key of ['outline','shadow'])if(stroke[key]){
        if(!/^#[a-f0-9]{6}$/i.test(stroke[key]))throw Error('Use a hex text effect color.');
        extra[key]=stroke[key];
      }
      if(typeof stroke.text!=='string'||stroke.text.length>2000)throw Error('Use up to 2,000 characters per text layer.');
      if(typeof stroke.font!=='string'||!/^[\p{L}\p{N} ._-]{1,80}$/u.test(stroke.font))throw Error('Choose a local font family.');
      Object.assign(extra,{text:stroke.text,font:stroke.font,fontSize:number(stroke.fontSize,0.005,0.5,'font size')});
    }
    if(['arrow','line','rectangle','ellipse','image','linked'].includes(shape)&&stroke.points.length!==2)throw Error('Use two corners for a placed layer or two endpoints for a line.');
    return { ...extra, ...(typeof stroke.id === 'string' ? {id:stroke.id} : {}), color: stroke.color, width: number(stroke.width, 0.001, 0.05, 'stroke width'),
      points: stroke.points.map(p => [unit(p?.[0], 'point'), unit(p?.[1], 'point')]) };
  });
  const layout={};
  if(recipe.compositeLayers)layout.compositeLayers=true;
  if(recipe.sourceFilters)layout.sourceFilters=require('./photoComposite.cjs').stack(recipe.sourceFilters);
  if(recipe.cutoutPaths){
    const names=new Set();
    if(!Array.isArray(recipe.cutoutPaths)||recipe.cutoutPaths.length>32)throw Error('Use up to 32 saved paths.');
    layout.cutoutPaths=recipe.cutoutPaths.map(p=>{
      const name=typeof p?.name==='string'?p.name.trim():'';
      if(!name||name.length>80||names.has(name.toLowerCase()))throw Error('Give each path a unique name of up to 80 characters.');
      names.add(name.toLowerCase());
      return {name,contours:require('./cutout.cjs').contours(p.contours)};
    });
  }
  if(recipe.alphaChannels){
    const names=new Set();
    if(!Array.isArray(recipe.alphaChannels)||recipe.alphaChannels.length>64)throw Error('Use up to 64 named alpha channels.');
    layout.alphaChannels=recipe.alphaChannels.map(channel=>{
      const name=typeof channel?.name==='string'?channel.name.trim():'';
      if(!name||name.length>80||names.has(name.toLowerCase()))throw Error('Give each alpha channel a unique name of up to 80 characters.');
      names.add(name.toLowerCase());
      return {name,filePath:require('./layerEffects.cjs').selection({shape:'matte',filePath:channel.filePath}).filePath};
    });
  }
  if(recipe.selection && (!recipe.selectionLayerId||strokes.some(s=>s.shape==='image'&&s.id===recipe.selectionLayerId))){
    layout.selection=require('./layerEffects.cjs').selection(recipe.selection);
    if(recipe.selectionLayerId)layout.selectionLayerId=recipe.selectionLayerId;
  }
  if(recipe.sourceEffects)layout.sourceEffects=require('./layerEffects.cjs').effects(recipe.sourceEffects);
  if(recipe.adjustments)layout.adjustments=require('./photoFinish.cjs').validateAdjustments(recipe.adjustments);
  if(recipe.delivery){
    const {format='png',quality=90,width,height}=recipe.delivery;
    if(!['png','jpeg','webp'].includes(format)||!Number.isInteger(quality)||quality<1||quality>100)throw Error('Choose PNG, JPEG or WebP and quality from 1 to 100.');
    layout.delivery={format,quality};
    if(width!=null||height!=null){
      if(!photoLimits.fits(width,height))throw Error('Use export dimensions within 16384 pixels and 50.3 megapixels.');
      Object.assign(layout.delivery,{width,height});
    }
  }
  if(recipe.sourceOpacity!=null)layout.sourceOpacity=unit(recipe.sourceOpacity,'source opacity');
  if(recipe.cropAspect)layout.cropAspect=number(recipe.cropAspect,.01,100,'crop aspect ratio');
  if(recipe.snapToGuides!=null)layout.snapToGuides=!!recipe.snapToGuides;
  for(const key of ['imageSize','canvasSize'])if(recipe[key]){
    const {width,height}=recipe[key];
    if(!photoLimits.fits(width,height))throw Error('Use whole pixel dimensions up to 16384 and 50.3 megapixels.');
    layout[key]={width,height};
  }
  if(recipe.guides){
    if(!Array.isArray(recipe.guides)||recipe.guides.length>64)throw Error('Use up to 64 guides.');
    layout.guides=recipe.guides.map(g=>{
      if(!['x','y'].includes(g.axis))throw Error('Choose a horizontal or vertical guide.');
      return {axis:g.axis,position:unit(g.position,'guide position')};
    });
  }
  return { crop, strokes,...layout };
}
module.exports = { defaults, validateRecipe };

