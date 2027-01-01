const photoLimits=require('../shared/photoLimits.cjs');
const fs=require('fs-extra');
const path=require('path');
const {randomUUID}=require('crypto');
const {pipeline}=require('stream/promises');
const {promisify}=require('util');
const {compose,png}=require('./photoCompositeService');
const {renderMediaEdit}=require('./mediaEditorService');
const {resolveFfmpegPath,probeVideoFile}=require('./mediaCompositionService');
const {runCommand}=require('./commandService');
const xml=s=>String(s).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
const modes=[...require('../shared/layerEffects.cjs').modes,'src-atop'];
function stackXml(nodes){
  return [...nodes].reverse().map(n=>{
    const attrs='name="'+xml(n.name)+'" opacity="'+n.opacity+'" composite-op="svg:'+(n.mode==='normal'?'src-over':n.mode)+
      '" visibility="'+(n.hidden?'hidden':'visible')+'" edit-locked="'+!!n.locked+'"';
    return n.children?'<stack '+attrs+' isolation="isolate">'+stackXml(n.children)+'</stack>':'<layer '+attrs+' src="'+n.src+'" x="0" y="0"/>';
  }).join('');
}
async function writeOra(doc,dir,target){
  const size=await probeVideoFile(doc.asset.filePath),w=size.rotated?size.height:size.width,h=size.rotated?size.width:size.height;
  const files=[];
  const deep=doc.recipe.depth16;
  let bytesWritten=0;
  async function save(file,data){
    if(!deep)return png(file,data,w,h);
    const raw=path.join(dir,'plate.raw');
    try{
      await fs.writeFile(raw,Buffer.from(data.buffer,data.byteOffset,data.byteLength));
      await runCommand(resolveFfmpegPath(),['-v','error','-f','rawvideo','-pixel_format','rgba64le','-video_size',w+'x'+h,'-i',raw,'-frames:v','1','-pix_fmt','rgba64be','-threads','1',file],{errorMessage:'Could not encode the 16-bit OpenRaster layer.'});
      await require('./photoProfile').tag(file,w,h,require('./photoICC').profile(deep.working).bytes);
      const {size}=await fs.stat(file);
      if(size>210*1024**2||(bytesWritten+=size)>1024**3)throw Error('Reduce layer sizes for OpenRaster interchange.');
    }finally{await fs.remove(raw);}
  }
  async function emit(data){
    const file=path.join(dir,'layer-'+files.length+'.png'),src='data/'+path.basename(file);
    await save(file,data);files.push({file,src});return {src};
  }
  emit.deep=!!deep;emit.groups=true;
  const {pixels,layers}=await compose(renderMediaEdit,doc.asset,doc.recipe,w,h,dir,undefined,undefined,emit);
  const merged=path.join(dir,'merged.png'),thumb=path.join(dir,'thumbnail.png');
  await save(merged,pixels);
  await runCommand(resolveFfmpegPath(),['-v','error','-i',merged,'-vf',"scale=w='min(iw,256)':h='min(ih,256)':force_original_aspect_ratio=decrease",'-frames:v','1',thumb],{errorMessage:'Could not make the OpenRaster thumbnail.'});
  const archive=require('archiver')('zip',{store:true}),out=fs.createWriteStream(target,{flags:'wx'});
  const done=pipeline(archive,out);
  archive.on('warning',e=>archive.destroy(e));
  archive.append('image/openraster',{name:'mimetype',store:true});
  archive.append('<?xml version="1.0" encoding="UTF-8"?><image version="0.0.3" w="'+w+'" h="'+h+'" name="'+xml(doc.name)+'"'+(deep?' hub-working="'+deep.working+'" hub-output="'+deep.output+'"':'')+'><stack>'+stackXml(layers)+'</stack></image>',{name:'stack.xml'});
  for(const {file,src} of files)archive.file(file,{name:src});
  archive.file(merged,{name:'mergedimage.png'});archive.file(thumb,{name:'Thumbnails/thumbnail.png'});
  await Promise.all([archive.finalize(),done]);
}
function parseStack(bytes){
  const parser=require('sax').parser(true),chain=[];
  let root,count=0;
  parser.ondoctype=()=>{throw Error('Use an OpenRaster file without external document declarations.');};
  parser.onopentag=({name,attributes:a})=>{
    const parent=chain.at(-1);
    if(!['image','layer','stack'].includes(name))throw Error('This OpenRaster file contains an unsupported element: '+name);
    if(++count>1000||chain.length>32)throw Error('This OpenRaster stack is too large or deeply nested.');
    const node={...a,tag:name,children:[]};
    if(parent){
      if(parent.tag==='layer'||name==='image')throw Error('Invalid OpenRaster layer nesting.');
      parent.children.push(node);
    }else root=node;
    chain.push(node);
  };
  parser.onclosetag=()=>chain.pop();
  try{parser.write(bytes.toString('utf8')).close();}catch(e){throw Error('Could not read the OpenRaster layer stack. '+e.message.split('\n')[0]);}
  if(root?.tag!=='image'||root.children.length!==1||root.children[0].tag!=='stack')throw Error('The OpenRaster file needs one root layer stack.');
  return root;
}
function dimension(n){return Number.isInteger(n)&&n>0&&n<=65536;}
async function readOra(file,assetDir){
  const zip=await promisify(require('yauzl').open)(file,{lazyEntries:true,autoClose:false});
  try{
    const entries=new Map();
    await new Promise((resolve,reject)=>{
      zip.on('error',reject);zip.once('end',resolve);
      zip.on('entry',e=>{
        if(entries.size>4096||entries.has(e.fileName))return reject(Error('Too many or duplicate entries in the OpenRaster file.'));
        entries.set(e.fileName,e);zip.readEntry();
      });zip.readEntry();
    });
    async function stream(name,limit){
      const ent=entries.get(name);
      if(!ent||ent.uncompressedSize>limit)throw Error('Missing or oversized OpenRaster entry: '+String(name).slice(0,200));
      return promisify(zip.openReadStream.bind(zip))(ent);
    }
    async function bytes(name,limit){
      const input=await stream(name,limit);
      return new Promise((resolve,reject)=>{
        const parts=[];let size=0;
        input.on('error',reject);input.on('end',()=>resolve(Buffer.concat(parts)));
        input.on('data',chunk=>{
          size+=chunk.length;
          if(size>limit){input.destroy();reject(Error('The OpenRaster metadata exceeds its size limit.'));}
          else parts.push(chunk);
        });
      });
    }
    if((await bytes('mimetype',64)).toString()!=='image/openraster')throw Error('Choose an OpenRaster (.ora) document.');
    const root=parseStack(await bytes('stack.xml',2097152)),w=Number(root.w),h=Number(root.h);
    if(!dimension(w)||!dimension(h)||!photoLimits.fits(w,h))throw Error('Use an OpenRaster canvas of up to 50.3 megapixels.');
    const blank=path.join(assetDir,'canvas.png');await png(blank,Buffer.alloc(w*h*4),w,h);
    const documents=[],images=new Map();let total=0;
    async function image(src){
      if(images.has(src))return images.get(src);
      if(typeof src!=='string'||!src.endsWith('.png'))throw Error('This importer supports PNG raster layers.');
      total+=entries.get(src)?.uncompressedSize||0;
      if(total>1024**3)throw Error('The OpenRaster layer assets exceed 1 GB.');
      const filePath=path.join(assetDir,randomUUID()+'.png');
      await pipeline(await stream(src,210*1024**2),fs.createWriteStream(filePath,{flags:'wx'}));
      const f=await fs.open(filePath,'r'),head=Buffer.alloc(25);
      try{await fs.read(f,head,0,25,0);}finally{await fs.close(f);}
      const width=head.readUInt32BE(16),height=head.readUInt32BE(20);
      if(!head.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||!dimension(width)||!dimension(height)||!photoLimits.fits(width,height))
        throw Error('An OpenRaster layer is not a supported PNG image.');
      const info={filePath,width,height,deep:head[24]===16};images.set(src,info);return info;
    }
    async function document(stack,name){
      let source=blank,sourceOpacity=0;
      const strokes=[];
      async function place(nodes,inheritedHidden=false,groupId){
        for(const n of [...nodes].reverse()){
          const op=n['composite-op']||'svg:src-over',mode=op==='svg:src-over'?'normal':op.replace(/^svg:/,'');
          if(!modes.includes(mode))throw Error('Unsupported OpenRaster blend mode: '+op);
          const opacity=Number(n.opacity??1),hidden=inheritedHidden||n.visibility==='hidden';
          const layer={id:randomUUID(),name:(n.name||'Layer').slice(0,200),color:'#ffffff',width:.01,opacity,hidden,groupId,
            locked:n['edit-locked']==='true',points:[[0,0],[1,1]],atop:mode==='src-atop',effects:{blend:mode==='src-atop'?'normal':mode}};
          if(n.tag==='stack'){
            if(n.isolation==='auto'&&opacity===1&&mode==='normal'){
              await place(n.children,hidden,randomUUID());continue;
            }
            layer.shape='linked';layer.projectId=await document(n,n.name||'Layer group');
          }else{
            const img=await image(n.src),x=Number(n.x||0),y=Number(n.y||0);
            layer.shape='image';layer.filePath=img.filePath;
            if(x||y||img.width!==w||img.height!==h)layer.layout={x,y,width:img.width,height:img.height,anchorX:0,anchorY:0};
            // The source is separate from the 256 editable layer slots.
            if(!strokes.length&&source===blank&&!layer.layout&&!hidden&&mode==='normal'&&n.name==='Source'&&!layer.locked){
              source=img.filePath;sourceOpacity=opacity;continue;
            }
          }
          strokes.push(layer);
        }
      }
      await place(stack.children);
      const id=randomUUID();documents.push({id,name:(name||'Composite').slice(0,200),source,recipe:{compositeLayers:true,sourceOpacity,strokes}});return id;
    }
    await document(root.children[0],root.name||path.parse(file).name);
    if([...images.values()].some(img=>img.deep)){
      const depth16={working:root['hub-working']||'srgb',output:root['hub-output']||'srgb'};
      for(const doc of documents){
        doc.recipe.depth16=depth16;
      }
    }
    return documents;
  }finally{zip.close();}
}
module.exports={writeOra,readOra};
