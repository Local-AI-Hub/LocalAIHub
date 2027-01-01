const photoLimits=require('../shared/photoLimits.cjs');
const path=require('path');
const fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {AsyncLocalStorage}=require('async_hooks');
const {coverage,composite,blendColor,processBand,nonSeparable,blendRGB}=require('../shared/layerEffects.cjs');
const {readPlane,hydrate}=require('./photoMatte');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath,probeVideoFile}=require('./mediaCompositionService');

// All callers (editor, pipeline, repair and analysis) resolve links through
// the same project store. Only one render tree shares its temporary PNGs.
const store=new AsyncLocalStorage();
function withProjects(open,fn){return store.run(open,fn);}
function openLinked(id){return (store.getStore()||require('./editorProjectService').open)(id);}
async function checkLinks(recipe,ancestors,visited=new Set()){
  for(const layer of recipe.strokes.filter(s=>s.shape==='linked')){
    const id=layer.projectId;
    if(ancestors.includes(id))throw Error('A linked photo project cannot contain itself, directly or through another project.');
    if(visited.has(id))continue;
    const doc=await openLinked(id);
    if(doc.type!=='photoEditor')throw Error('Choose a photo project as the linked document.');
    await checkLinks(doc.recipe,[...ancestors,id],visited);visited.add(id);
  }
}
async function pam(file,data,w,h){
  await fs.writeFile(file,'P7\nWIDTH '+w+'\nHEIGHT '+h+'\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n');
  await fs.appendFile(file,data);
}
async function png(file,data,w,h,signal){
  const raw=file+'.pam';
  try{
    await pam(raw,data,w,h);
    await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-i',raw,'-frames:v','1','-threads','1',file],{signal,errorMessage:'Could not write a composite layer.'});
  }finally{await fs.remove(raw);}
}
function soften(data,w,h,r){
  // Two sliding windows. Weight color by coverage to avoid transparent halos.
  const input=data instanceof Uint16Array?data.slice():Buffer.from(data),line=new Float64Array(Math.max(w,h)*4);
  for(let pass=0;pass<2;pass++){
    const length=pass?h:w,lines=pass?w:h,step=pass?w:1;
    for(let row=0;row<lines;row++){
      const begin=pass?row:row*w;
      for(let x=0;x<length;x++){
        const i=(begin+x*step)*4,a=input[i+3];
        for(let c=0;c<4;c++)line[4*x+c]=(x?line[4*(x-1)+c]:0)+(c===3?a:input[i+c]*a);
      }
      for(let x=0;x<length;x++){
        const i=(begin+x*step)*4,lo=Math.max(0,x-r),hi=Math.min(length-1,x+r);
        const sum=c=>line[hi*4+c]-(lo?line[(lo-1)*4+c]:0);
        const alpha=sum(3);
        if(alpha)for(let c=0;c<3;c++)input[i+c]=Math.round(sum(c)/alpha);
        if(!pass)input[i+3]=Math.round(alpha/(hi-lo+1));
      }
    }
  }
  return input;
}
async function filterStack(data,filters,w,h,dir,signal,max=255,top=0){
  for(const f of filters||[]){
    if(f.disabled||!f.opacity)continue;
    signal?.throwIfAborted();
    const mask=f.mask&&coverage(await hydrate(f.mask,dir,max),w,h,data,top,max);
    if(f.type==='lens'){
      require('./photoStyles').lens(data,w,h,f,mask);
      continue;
    }
    const soft=(f.radius||f.type==='soften')&&soften(data,w,h,f.radius||Math.round(f.amount));
    const tone=f.smooth?soften(soft,w,h,Math.min(256,3*f.radius)):null;
    const toneGain=2**(f.lowExposure||0);
    const angle=f.amount*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle)/Math.sqrt(3);
    const gain=2**f.amount,channel=['red','green','blue'].indexOf(f.type);
    for(let i=0;i<data.length;i+=4){
      const mix=f.opacity*(mask?mask[i/4]/max:1);
      if(!mix||!data[i+3])continue;
      const lum=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
      const rgbMax=Math.max(data[i],data[i+1],data[i+2]),rgbMin=Math.min(data[i],data[i+1],data[i+2]);
      const mean=(data[i]+data[i+1]+data[i+2])/3;
      const detail=f.radius?lum-(.2126*soft[i]+.7152*soft[i+1]+.0722*soft[i+2]):0;
      const red=data[i],green=data[i+1],blue=data[i+2];
      for(let c=0;c<3;c++){
        const v=data[i+c];
        let n;
        switch(f.type){
          case 'frequencyLow':n=v+(soft[i+c]-v)*f.amount;break;
          case 'frequencyHigh':{
            const low=soft[i+c],high=v-low;
            n=(low+(tone?(tone[i+c]-low)*f.smooth:0))*toneGain+high*f.amount;
            break;
          }
          case 'highPass':n=max/2+(v-soft[i+c])*f.amount;break;
          case 'dodge':n=v+f.amount*v*(1-v/max);break;
          case 'burn':n=v-f.amount*v*(1-v/max);break;
          case 'sharpen':case 'localContrast':
            n=v+f.amount*Math.sign(detail)*Math.max(0,Math.abs(detail)-f.threshold*max/255);break;
          case 'denoise':{
            const delta=soft[i+c]-v,edge=Math.max(Math.abs(detail),Math.abs(delta));
            n=v+f.amount*delta/(1+(edge/(Math.max(1,f.threshold)*max/255))**4);break;
          }
          case 'red':case 'green':case 'blue':n=v+(c===channel?max*.5*f.amount:0);break;
          case 'shadows':case 'highlights':{
            const tone=lum/max;
            n=v+f.amount*max*2*tone*(1-tone)*(f.type==='shadows'?1-tone:tone);break;
          }
          case 'vibrance':n=v+(v-lum)*f.amount*(1-(rgbMax-rgbMin)/max);break;
          case 'hue':n=mean+(v-mean)*cos+sin*(c===0?blue-green:c===1?red-blue:green-red);break;
          case 'exposure': n=v*gain;break;
          case 'contrast': n=max/2+(v-max/2)*gain;break;
          case 'saturation': n=lum+(v-lum)*(1+f.amount);break;
          case 'temperature': n=v+(1-c)*64*f.amount*max/255;break;
          case 'invert': n=v+(max-2*v)*f.amount;break;
          case 'soften': n=soft[i+c];break;
        }
        data[i+c]=Math.round(v+mix*(Math.max(0,Math.min(max,n))-v));
      }
    }
  }
}
function mixAtop(base,layer,opacity){
  for(let i=0;i<base.length;i+=4){
    const a=layer[i+3]/(layer instanceof Uint16Array?65535:255)*opacity;
    if(a&&base[i+3])for(let c=0;c<3;c++)base[i+c]=Math.round(base[i+c]+a*(layer[i+c]-base[i+c]));
  }
}
function scaleAlpha(data,opacity){
  if(opacity!==1)for(let i=3;i<data.length;i+=4)data[i]=Math.round(data[i]*opacity);
}
const blendOf=s=>s.effects?.blend||'normal';
async function compose(render,input,recipe,w,h,dir,signal,context,emit){
  if(!photoLimits.fits(w,h))throw Error('Use up to 50.3 megapixels when compositing layers.');
  if((context?.parents.length||0)>12 || (context?.parentPixels||0)+w*h>201326592)throw Error("Reduce the nesting of large linked documents before rendering.");
  const tiles=require('./photoTiles');
  await tiles.guard(dir,w*h);
  const deep=recipe.depth16,max=deep?65535:255;
  const allocate=()=>deep?new Uint16Array(4*w*h):Buffer.alloc(4*w*h);
  const {ancestry}=require('../shared/photoGroups.cjs');
  const paths=new Map(recipe.strokes.map(s=>[s,ancestry(s,recipe.groupEffects)]));
  const levels=Math.max(0,...Array.from(paths.values(),p=>p.length));
  if((deep||levels>1)&&require('os').freemem()<w*h*(deep?8:4)*(levels+8))
    throw Error('Close other applications or reduce the canvas or group depth for this composite.');
  if(deep&&emit&&!emit.deep)throw Error('Use a high-depth master for this document.');
  const preview=context?.preview&&!context.parents.length&&!emit?context.preview:null;
  context=context||{cache:new Map(),parents:[],dir,storage:{bytes:0}};
  async function finish(pixels,fx,filters,canvas){
    if(canvas&&fx)processBand(pixels,w,h,0,{...fx,mask:await hydrate(fx.mask,dir,max)},max);
    await filterStack(pixels,filters,w,h,dir,signal,max);
    return require('./photoStyles').style(pixels,fx,w,h,deep?.working);
  }
  function native(fx){
    if(!fx)return;
    const {shadow,glow,outline,fillOpacity,blend,blendIf,bevel,overlay,...rest}=fx;
    return Object.keys(rest).length?rest:undefined;
  }
  async function raster(s){
    if(deep){
      let file=s?.filePath||input.filePath;
      if(s&&!['image','linked'].includes(s.shape)){
        if(!deep.drawingPlates)throw Error('Enable 8-bit drawing plates in 16-bit export settings for text and drawings.');
        // Only the isolated vector plate uses the Windows paint engine. Never
        // route the underlying image or group through that surface.
        const stroke={...s,brush:s.brush&&{...s.brush,paint:'normal'},opacity:1,hidden:false,clipped:false,atop:false,effects:undefined,filters:undefined};
        const out=await render('photoEditor',input,{sourceOpacity:0,strokes:[stroke]},dir,signal,undefined,undefined,true);
        try{
          const pixels=await require('./photoDeep').read(out.destinationPath,w,h,deep.working,dir,signal);
          return finish(pixels,s.effects,s.filters,true);
        }finally{await fs.remove(out.destinationPath);}
      }
      if(s?.shape==='linked'){
        if(context.parents.includes(s.projectId))throw Error('Circular photo link.');
        const doc=await openLinked(s.projectId);
        if(!doc.recipe.depth16)throw Error('Set the linked document to 16-bit mode first.');
        const child=await render('photoEditor',doc.asset,{...doc.recipe,delivery:undefined,depth16:{...doc.recipe.depth16,output:deep.working}},dir,signal,undefined,
          {...context,preview:undefined,parentPixels:(context.parentPixels||0)+w*h,parents:[...context.parents,s.projectId]});
        file=child.destinationPath;
        if((context.storage.bytes+=(await fs.stat(file)).size)>2*1024**3)throw Error('Reduce the size of linked documents.');
      }
      const pixels=await require('./photoDeep').read(file,w,h,deep.working,dir,signal,s);
      if(!s&&recipe.adjustments)require('../shared/photoFinish.cjs').adjustBand(pixels,w,h,0,recipe.adjustments,max);
      return finish(pixels,s?s.effects:recipe.sourceEffects,s?s.filters:recipe.sourceFilters,s?.shape!=='image');
    }
    let layer=s;
    if(s?.shape==='linked'){
      if(context.parents.includes(s.projectId))throw Error('This linked photo project contains a circular reference.');
      let file=context.cache.get(s.projectId);
      if(!file){
        const doc=await openLinked(s.projectId);
        if(doc.type!=='photoEditor')throw Error('The linked document must be a photo project.');
        const child=await render('photoEditor',doc.asset,{...doc.recipe,delivery:undefined},context.dir,signal,undefined,
          {...context,parentPixels:(context.parentPixels||0)+w*h,parents:[...context.parents,s.projectId]});
        file=child.destinationPath;
        if((context.storage.bytes+=(await fs.stat(file)).size)>2*1024**3)throw Error("Linked photo previews exceed 2 GB. Reduce the number or size of linked documents.");
        context.cache.set(s.projectId,file);
      }
      layer={...s,shape:'image',filePath:file,effects:undefined};
    }
    // Native-size plates already contain straight alpha. Sending them through
    // a premultiplied drawing surface again loses color on translucent pixels.
    const identity=layer?.shape==='image'&&!layer.warp&&!layer.layout&&!layer.rotation&&(layer.scale??1)===1&&
      layer.points[0][0]===0&&layer.points[0][1]===0&&layer.points[1][0]===1&&layer.points[1][1]===1&&
      Object.keys(layer.effects||{}).every(k=>k==='blend');
    if(identity||!s&&!recipe.adjustments&&!recipe.sourceEffects){
      const file=await require('./photoProfile').normalized(layer?.filePath||input.filePath,dir,signal);
      const meta=await probeVideoFile(file);
      if((meta.rotated?meta.height:meta.width)===w&&(meta.rotated?meta.width:meta.height)===h){
        const {pixels}=await readPlane(file,dir,false,undefined,signal);
        return finish(pixels,s?s.effects:recipe.sourceEffects,s?s.filters:recipe.sourceFilters,s?.shape==='linked');
      }
    }
    const sub=s?{sourceOpacity:0,strokes:[{...layer,brush:layer.brush&&{...layer.brush,paint:'normal'},atop:false,clipped:false,filters:undefined,opacity:1,hidden:false,
      effects:s.shape==='image'?native(layer.effects):undefined}]}:{strokes:[],sourceEffects:native(recipe.sourceEffects),adjustments:recipe.adjustments};
    const direct=!emit && ['rectangle','linked','image'].includes(s?.shape) &&
      !s.filters?.length && !s.effects && !s.warp && !s.layout && !s.rotation && !s.clipped && !s.atop && blendOf(s)==='normal';
    const {destinationPath}=await render('photoEditor',input,sub,dir,signal,undefined,undefined,direct);
    try{
      const {pixels}=await readPlane(destinationPath,dir,false,undefined,signal);
      return finish(pixels,s?s.effects:recipe.sourceEffects,s?s.filters:recipe.sourceFilters,!!s&&s.shape!=='image');
    }finally{await fs.remove(destinationPath);}
  }
  function blendInk(base,ink,mode){
    if(mode==='normal')return;
    const rgb=nonSeparable(mode)?[0,0,0]:null;
    for(let j=0;j<ink.length;j+=4){
      if(!ink[j+3])continue;
      if(rgb)blendRGB(base,ink,j,mode,max,rgb);
      for(let c=0;c<3;c++)ink[j+c]=Math.round(max*(rgb?rgb[c]:blendColor(base[j+c]/max,ink[j+c]/max,mode)));
    }
  }
  const base=allocate(),root=[];
  async function plate(data,s,mode,opacity,out){
    if(emit&&out&&emit.original&&await emit.original(data,s,mode,opacity,out))return;
    if(emit&&out)out.push({...await emit(data,s),name:s.name||s.shape||'Source',mode,opacity,hidden:!!s.hidden,locked:!!s.locked});
  }
  async function adjustment(target,s,out){
    const after=deep?target.slice():Buffer.from(target);
    const fx=s.effects;
    if(fx)processBand(after,w,h,0,{...fx,mask:await hydrate(fx.mask,dir,max)},max);
    await filterStack(after,s.filters,w,h,dir,signal,max);
    blendInk(target,after,blendOf(s));
    // Portable adjustment plates affect only pixels whose color changed.
    for(let i=0;i<target.length;i+=4)after[i+3]=after[i]!==target[i]||after[i+1]!==target[i+1]||after[i+2]!==target[i+2]?fx?.mask?Math.round(max*after[i+3]/(target[i+3]||max)):max:0;
    if(!emit?.bakeClips||out===root)await plate(after,s,'src-atop',s.opacity??1,out);
    if(!s.hidden)mixAtop(target,after,s.opacity??1);
  }
  const source={name:'Source',opacity:recipe.sourceOpacity??1};
  const emitLayer=emit;
  await stack([source,...recipe.strokes],base,root,true);
  return {pixels:base,layers:root};
  async function stack(layers,base,root,outer,depth=0){
    const emit=root?emitLayer:null;
    const checkpoints=preview&&tiles.checkpoints(recipe,w,h,preview,layers,paths,depth,input.filePath);
    for(let i=checkpoints?checkpoints.restore(base):0;i<layers.length;){
      checkpoints?.save(i,base);
      if(outer&&preview?.progress)await preview.progress(i,layers.length,base,w,h,deep?.working);
      const s=layers[i++];signal?.throwIfAborted();
      const groupId=paths.get(s)?.[depth],fx=recipe.groupEffects?.[groupId];
      if(fx){
        let end=i;
        while(paths.get(layers[end])?.[depth]===groupId)end++;
        const canvas=allocate();
        const portable=emit?.groups&&Object.keys(fx).every(k=>['parentId','opacity','blend','name'].includes(k)||emit.mask&&k==='mask'&&fx.mask?.shape==='matte'&&!fx.mask.combine?.length&&!fx.mask.paint?.length&&!fx.mask.expand);
        const children=portable?[]:null;
        if(portable&&emit.open)await emit.open();
        await stack(layers.slice(i-1,end),canvas,children,false,depth+1);
        const pixels=await finish(canvas,fx,fx.filters,true);
        require('./photoStyles').interact(base,pixels,fx,null,w,max);
        if(portable&&emit.close)await emit.close();
        if(portable)root.push({...(fx.mask&&emit.mask?await emit.mask(fx.mask):{}),name:fx.name||'Group',mode:fx.blend||'normal',opacity:fx.opacity,children});
        else await plate(pixels,{name:'Group'},fx.blend||'normal',fx.opacity,root);
        scaleAlpha(pixels,fx.opacity);
        await tiles.blend(base,pixels,fx.blend,w,signal);
        i=end;continue;
      }
      if(s.shape==='adjustment'){if(!s.hidden||emit)await adjustment(base,s,root);continue;}
      let end=i;
      while(end<layers.length&&layers[end].clipped)end++;
      if(s.hidden&&!emit){i=end;continue;}
      const pixels=await raster(s===source?null:s),children=[],group=end>i;
      require('./photoStyles').interact(base,pixels,s===source?recipe.sourceEffects:s.effects,s,w,max);
      const opacity=s.opacity??1,mode=s.atop||s.clipped?'src-atop':blendOf(s);
      if(!group||!emit?.bakeClips)await plate(pixels,group?{...s,hidden:false}:s,group?'normal':mode,group?1:opacity,group?children:root);
      for(;i<end;i++){
        const clipped=layers[i];
        if(clipped.hidden&&!emit)continue;
        if(clipped.shape==='adjustment'){await adjustment(pixels,clipped,children);continue;}
        const ink=await raster(clipped);
        require('./photoStyles').interact(pixels,ink,clipped.effects,clipped,w,max);
        if(blendOf(clipped)!=='normal'){
          // Isolate the blend color; coverage is applied exactly once, below.
          blendInk(pixels,ink,blendOf(clipped));
        }
        if(!emit?.bakeClips)await plate(ink,clipped,'src-atop',clipped.opacity??1,children);
        if(!clipped.hidden)mixAtop(pixels,ink,clipped.opacity??1);
      }
      if(group&&emit?.bakeClips)await plate(pixels,s,mode,opacity,root);
      else if(group&&emit)root.push({name:s.name||s.shape||'Source',mode,opacity,hidden:s.hidden,children});
      if(!s.hidden){
        if(mode==='src-atop')mixAtop(base,pixels,opacity);
        else{scaleAlpha(pixels,opacity);await tiles.blend(base,pixels,mode,w,signal);}
      }
    }
    checkpoints?.save(layers.length,base);
  }
}
module.exports={filterStack,withProjects,checkLinks,compose,pam,png};
