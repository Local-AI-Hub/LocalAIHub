const photoLimits=require('../shared/photoLimits.cjs');
const path=require('path');
const fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {AsyncLocalStorage}=require('async_hooks');
const {coverage,composite,blendColor}=require('../shared/layerEffects.cjs');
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
  const input=Buffer.from(data),line=new Float64Array(Math.max(w,h)*4);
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
    const mask=f.mask&&coverage(await hydrate(f.mask,dir),w,h,data,top,max);
    const soft=f.type==='soften'&&soften(data,w,h,Math.round(f.amount));
    const gain=2**f.amount;
    for(let i=0;i<data.length;i+=4){
      const mix=f.opacity*(mask?mask[i/4]/255:1);
      if(!mix||!data[i+3])continue;
      const lum=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
      for(let c=0;c<3;c++){
        const v=data[i+c];
        let n;
        switch(f.type){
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
    const a=layer[i+3]/255*opacity;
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
  context=context||{cache:new Map(),parents:[],dir,storage:{bytes:0}};
  async function raster(s){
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
      layer={...s,shape:'image',filePath:file};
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
        await filterStack(pixels,s?s.filters:recipe.sourceFilters,w,h,dir,signal);
        return pixels;
      }
    }
    const sub=s?{sourceOpacity:0,strokes:[{...layer,atop:false,clipped:false,filters:undefined,opacity:1,hidden:false,
      effects:layer.effects&&{...layer.effects,blend:'normal'}}]}:{strokes:[],sourceEffects:recipe.sourceEffects,adjustments:recipe.adjustments};
    const direct=!emit && ['rectangle','linked','image'].includes(s?.shape) &&
      !s.filters?.length && !s.effects && !s.warp && !s.layout && !s.rotation && !s.clipped && !s.atop && blendOf(s)==='normal';
    const {destinationPath}=await render('photoEditor',input,sub,dir,signal,undefined,undefined,direct);
    try{
      const {pixels}=await readPlane(destinationPath,dir,false,undefined,signal);
      await filterStack(pixels,s?s.filters:recipe.sourceFilters,w,h,dir,signal);
      return pixels;
    }finally{await fs.remove(destinationPath);}
  }
  const base=Buffer.alloc(4*w*h),root=[];
  async function plate(data,s,mode,opacity,out){
    if(emit)out.push({...await emit(data,s),name:s.name||s.shape||'Source',mode,opacity,hidden:!!s.hidden,locked:!!s.locked});
  }
  async function adjustment(target,s,out){
    const after=Buffer.from(target);
    await filterStack(after,s.filters,w,h,dir,signal);
    // Portable adjustment plates affect only pixels whose color changed.
    for(let i=0;i<target.length;i+=4)after[i+3]=after[i]!==target[i]||after[i+1]!==target[i+1]||after[i+2]!==target[i+2]?255:0;
    if(!emit?.bakeClips||out===root)await plate(after,s,'src-atop',s.opacity??1,out);
    if(!s.hidden)mixAtop(target,after,s.opacity??1);
  }
  const source={name:'Source',opacity:recipe.sourceOpacity??1};
  const layers=[source,...recipe.strokes];
  for(let i=0;i<layers.length;){
    const s=layers[i++];signal?.throwIfAborted();
    if(s.shape==='adjustment'){if(!s.hidden||emit)await adjustment(base,s,root);continue;}
    let end=i;
    while(end<layers.length&&layers[end].clipped)end++;
    if(s.hidden&&!emit){i=end;continue;}
    const pixels=await raster(s===source?null:s),children=[],group=end>i;
    const opacity=s.opacity??1,mode=s.atop||s.clipped?'src-atop':blendOf(s);
    if(!group||!emit?.bakeClips)await plate(pixels,group?{...s,hidden:false}:s,group?'normal':mode,group?1:opacity,group?children:root);
    for(;i<end;i++){
      const clipped=layers[i];
      if(clipped.hidden&&!emit)continue;
      if(clipped.shape==='adjustment'){await adjustment(pixels,clipped,children);continue;}
      const ink=await raster(clipped);
      if(blendOf(clipped)!=='normal'){
        // Isolate the blend color; coverage is applied exactly once, below.
        for(let j=0;j<ink.length;j+=4)for(let c=0;c<3;c++)ink[j+c]=Math.round(255*blendColor(pixels[j+c]/255,ink[j+c]/255,blendOf(clipped)));
      }
      if(!emit?.bakeClips)await plate(ink,clipped,'src-atop',clipped.opacity??1,children);
      if(!clipped.hidden)mixAtop(pixels,ink,clipped.opacity??1);
    }
    if(group&&emit?.bakeClips)await plate(pixels,s,mode,opacity,root);
    else if(group&&emit)root.push({name:s.name||s.shape||'Source',mode,opacity,hidden:s.hidden,children});
    if(!s.hidden){
      if(mode==='src-atop')mixAtop(base,pixels,opacity);
      else{scaleAlpha(pixels,opacity);composite(base,pixels,mode);}
    }
  }
  return {pixels:base,layers:root};
}
module.exports={filterStack,withProjects,checkLinks,compose,pam,png};
