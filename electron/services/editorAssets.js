const fs=require('fs/promises');
const path=require('path');
const {createHash}=require('crypto');
const types={image:/\.(png|jpe?g|bmp|gif|tiff?|avif|webp)$/i,video:/\.(mxf|mp4|m4v|mov|mkv|avi|webm|wmv|mpe?g)$/i,audio:/\.(wav|mp3|m4a|aac|ogg|opus|flac|aiff?|wma)$/i};
const kind=file=>Object.keys(types).find(k=>types[k].test(file));
function local(file){
  if(typeof file!=='string'||!path.isAbsolute(file)||/^[/\\]{2}/.test(file))throw Error('Choose an absolute local path.');
  return path.normalize(file);
}
const key=file=>path.normalize(file).toLowerCase();
function derivedId(project,file){
  const hex=createHash('sha256').update(project+'\0'+key(file)).digest('hex');
  return [hex.slice(0,8),hex.slice(8,12),'5'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-');
}
function photoMattes(doc){
  if(doc.type!=='photoEditor')return [];
  return [...Object.values(doc.layout?.groupEffects||{}).flatMap(f=>[f.mask,...(f.filters||[]).map(v=>v.mask)]),doc.layout?.selection,doc.layout?.sourceEffects?.mask,...(doc.layout?.sourceFilters||[]).map(f=>f.mask),
    ...(doc.layers||[]).flatMap(s=>[s.effects?.mask,...(s.filters||[]).map(f=>f.mask)])]
    .flatMap(s=>[s,...(s?.combine||[]).map(v=>v.selection)]).filter(s=>s?.shape==='matte').concat(doc.layout?.alphaChannels||[]);
}
function inventory(doc){
  const byPath=new Map(),ids=new Set();
  function asset(file,id){
    const k=key(file);
    if(!byPath.has(k)){
      let candidate=id||derivedId(doc.asset.id,file);
      while(ids.has(candidate))candidate=derivedId(candidate,file);
      byPath.set(k,{id:candidate,filePath:file,kind:kind(file),uses:[]});ids.add(candidate);
    }
    return byPath.get(k);
  }
  asset(doc.asset.filePath,doc.asset.id).uses.push({kind:'source',id:doc.layers?.[0].id||doc.asset.id});
  for(const a of doc.mediaBin||[])asset(a.filePath,a.id);
  for(const [index,layer] of (doc.layers||[]).entries())if(layer.filePath)asset(layer.filePath).uses.push({kind:'layer',id:layer.id,index});
  for(const [index,matte] of photoMattes(doc).entries())asset(matte.filePath).uses.push({kind:'alpha',id:matte.name||'mask',index});
  for(const track of doc.sequence?.tracks||[])for(const [index,c] of track.clips.entries()){
    if(track.kind==='title'||c.gap||c.nestedId)continue;
    if(c.multicam)asset(c.multicam.other.filePath);
    for(const take of c.takes||[])asset(take.filePath);
    asset(c.filePath||doc.asset.filePath,c.assetId).uses.push({kind:'clip',id:c.id,trackId:track.id,trackKind:track.kind,index});
  }
  return [...byPath.values()];
}
function normalizedBin(doc){
  const assets=inventory(doc);
  doc.mediaBin=assets.filter(a=>a.id!==doc.asset.id).map(({id,filePath})=>({id,filePath}));
  const paths=new Map(assets.map(a=>[key(a.filePath),a.id]));
  for(const track of doc.sequence?.tracks||[])for(const c of track.clips)if(track.kind!=='title'&&!c.gap&&!c.nestedId)c.assetId=paths.get(key(c.filePath||doc.asset.filePath));
}
async function inspect(doc){
  return Promise.all(inventory(doc).map(async a=>({...a,missing:!await fs.stat(a.filePath).then(s=>s.isFile(),()=>false)})));
}
async function requireDependencies(doc){
  const missing=(await inspect(doc)).filter(a=>a.missing&&a.uses.length);
  if(missing.length)throw Error('Relink missing project media before rendering: '+missing.map(a=>a.filePath).join(', '));
}
async function change(doc,action,args){
  normalizedBin(doc);
  const assets=inventory(doc),byPath=new Set(assets.map(a=>key(a.filePath)));
  if(action==='importMedia'){
    const files=new Set();
    async function scan(folder){
      for(const entry of await fs.readdir(folder,{withFileTypes:true})){
        const file=path.join(folder,entry.name);
        if(entry.isDirectory())await scan(file);
        else if(entry.isFile()&&kind(file)&&(doc.type!=='photoEditor'||kind(file)==='image'))files.add(file);
        if(files.size>1000)throw Error('Import up to 1,000 media files at once.');
      }
    }
    if(args.folderPath)await scan(local(args.folderPath));
    for(const file of args.files||[])files.add(local(file));
    if(!files.size)throw Error('Choose supported media files or a folder containing media.');
    for(const file of files){
      if(!kind(file)||(doc.type==='photoEditor'&&kind(file)!=='image')||!await fs.stat(file).then(s=>s.isFile(),()=>false))throw Error('Choose an existing compatible media file: '+file);
      if(!byPath.has(key(file))){doc.mediaBin.push({id:require('crypto').randomUUID(),filePath:file});byPath.add(key(file));}
    }
    return;
  }
  let moves;
  if(action==='relinkAsset'){
    const a=assets.find(a=>a.id===args.assetId);
    if(!a)throw Error('Choose an asset in this project.');
    moves=[[a,local(args.filePath)]];
  }else{
    const from=local(args.fromFolder),to=local(args.folderPath);
    moves=assets.flatMap(a=>{
      const rel=path.relative(from,a.filePath);
      return !rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)?[]:[[a,path.join(to,rel)]];
    });
    if(!moves.length)throw Error('No project assets use that original folder.');
  }
  const changes=new Map();
  // Validate a bounded batch before changing any reference.
  for(let start=0;start<moves.length;start+=16)await Promise.all(moves.slice(start,start+16).map(async ([a,file])=>{
    if(a.uses.some(u=>u.kind==='alpha')&&path.extname(file).toLowerCase()!=='.png')throw Error('Relink an alpha channel to a grayscale PNG.');
    if(kind(file)!==a.kind||!await fs.stat(file).then(s=>s.isFile(),()=>false))throw Error('Missing or incompatible replacement: '+file);
    if(byPath.has(key(file))&&key(file)!==key(a.filePath))throw Error('The replacement is already a separate project asset.');
    changes.set(key(a.filePath),file);
  }));
  for(const item of [doc.asset,...doc.mediaBin,...photoMattes(doc),...(doc.layers||[]),...(doc.sequence?.tracks||[]).flatMap(t=>t.clips.flatMap(c=>[c,...(c.takes||[]),...(c.multicam?[c.multicam.other]:[])]))]){
    if(item.filePath&&changes.has(key(item.filePath)))item.filePath=changes.get(key(item.filePath));
  }
}
function matches(doc,media){
  return Object.fromEntries((doc.smartBins||[]).map(q=>[q,media.filter(a=>{
    const text=[a.kind,a.filePath,a.missing?'missing':'online',a.uses.length?'used':'unused',JSON.stringify(doc.camera?.[a.id]||{}),JSON.stringify(doc.production?.[a.id]||{})].join(' ').toLowerCase();
    return q.toLowerCase().trim().split(/\s+/).every(token=>token==='used'?a.uses.length>0:text.includes(token));
  }).map(a=>a.id)]));
}
module.exports={matches,inspect,change,normalizedBin,requireDependencies};

