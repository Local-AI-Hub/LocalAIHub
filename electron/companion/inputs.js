const fs=require('fs-extra'),path=require('path'),crypto=require('crypto');
const exec=require('util').promisify(require('child_process').execFile);
const {assertNoReparsePointTraversal}=require('../services/pathSafetyService');
const {random,hash}=require('./server');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const check=v=>{if(!v)throw Error();};
const formats={
  'image/png':['png','png_pipe','png'],'image/jpeg':['jpg','jpeg_pipe','mjpeg'],
  'audio/wav':['wav','wav','pcm_s16le'],'audio/mpeg':['mp3','mp3','mp3'],
  'audio/mp4':['m4a','mov','aac'],'video/mp4':['mp4','mov','h264']
};
function fields(p){
  return p.nodes.filter(n=>['textInput','imageInput','videoInput','audioInput','fileInput','recordInput'].includes(n.type))
    .map(n=>({node:n.id,type:n.type,saved:!!String(n.type==='textInput'?n.config.text||'':n.config.filePath||'').trim(),
      connections:p.edges?.filter(e=>e.source?.nodeId===n.id).length||0}));
}
async function inspect(u){
  const tools=require('../services/mediaCompositionService');
  const [,fmt,codec]=formats[u.mime];
  const args=['-v','error','-max_alloc','134217728','-protocol_whitelist','file','-f',fmt,...(fmt==='mov'?['-enable_drefs','0','-use_absolute_path','0']:[])];
  const opts={windowsHide:true,timeout:12000,maxBuffer:65536};
  const {streams,format}=JSON.parse((await exec(tools.resolveFfprobePath(),[...args,'-show_entries','stream=codec_type,codec_name,width,height,channels,sample_rate:format=duration','-of','json',u.file],opts)).stdout);
  const video=streams.find(s=>s.codec_type==='video'),audio=streams.find(s=>s.codec_type==='audio');
  check(streams.length===Number(!!video)+Number(!!audio));
  check(u.mime.startsWith('audio/')?!video&&audio?.codec_name===codec:video?.codec_name===codec);
  if(video)check(video.width>0&&video.height>0&&video.width*video.height<=24000000&&Math.max(video.width,video.height)<=8192);
  if(audio)check(audio.channels<=2&&audio.sample_rate<=96000&&(!video||audio.codec_name==='aac'));
  if(!u.mime.startsWith('image/'))check(format.duration>0&&format.duration<=7200);
  await exec(tools.resolveFfmpegPath(),['-nostdin','-xerror','-threads','1',...args,'-i',u.file,'-t','1','-f','null','-'],opts);
}
function createInputs(paths){
  const uploads=new Map(),plans=new Map();
  let busy=false,initialized=false;
  const root=()=>path.join(paths().runtimesRoot,'phone-inputs');
  async function safe(file){
    await assertNoReparsePointTraversal(path.parse(file).root,file);
    const st=await fs.lstat(file);
    check(st.isFile()&&st.nlink===1);return st;
  }
  async function remove(u){
    if(u.removing)return;
    u.removing=true;
    try{await safe(u.file);await fs.unlink(u.file);uploads.delete(u.key);}catch{u.removing=false;}
  }
  function sweep(device){
    for(const [key,p] of plans)if(key===device||p.until<Date.now())plans.delete(key);
    for(const u of uploads.values()){
      if(u.owner.device===device||u.until<Date.now())u.expired=true;
      if(u.expired&&!u.used&&!u.lock)void remove(u);
    }
  }
  setInterval(sweep,60000).unref();
  async function verify(u){
    check((await safe(u.file)).size===u.size);
    const h=crypto.createHash('sha256');
    for await(const b of fs.createReadStream(u.file))h.update(b);
    check(h.digest('hex')===u.sha);
  }
  async function transfer(route,a,d,guard,store){
    check(!busy&&d.scopes.includes('run'));busy=true;
    let u;
    try{
      sweep();
      if(route==='inputBegin'){
        const p=await store.getPipeline(a.id),n=p.nodes.find(x=>x.id===a.node);
        check(p.id===a.id&&hash(JSON.stringify(p))===a.revision&&Object.hasOwn(formats,a.mime)&&
          (n?.type==='fileInput'||n?.type===a.mime.split('/')[0]+'Input'));
        const list=[...uploads.values()];
        const match=list.find(x=>x.owner===d&&!x.used&&!x.expired&&['id','node','revision','sha','mime','size'].every(k=>x[k]===a[k]));
        if(match)return {upload:match.key,ready:!!match.ready,at:(await safe(match.file)).size};
        const reserved=list.reduce((v,x)=>v+x.size,a.size);
        check(list.length<16&&reserved<=1073741824);
        const dir=root();
        await assertNoReparsePointTraversal(path.parse(dir).root,dir);await fs.ensureDir(dir);
        if(!initialized){
          for(const name of await fs.readdir(dir))if(/^[\w-]{43}\.(png|jpg|mp4|m4a|wav|mp3)$/.test(name)){
            const f=path.join(dir,name);await safe(f);await fs.unlink(f);
          }
          initialized=true;
        }
        const disk=await require('fs/promises').statfs(dir);
        check(disk.bavail*disk.bsize>reserved+268435456);
        guard();
        const key=random(),file=path.join(dir,random()+'.'+formats[a.mime][0]);
        await fs.writeFile(file,'',{flag:'wx'});
        uploads.set(key,{...a,file,key,owner:d,until:Date.now()+3600000});
        return {upload:key,at:0};
      }
      u=uploads.get(a.upload);
      check(u&&u.owner===d&&!u.used&&!u.expired&&!u.ready);
      u.lock=true;
      if(route==='inputChunk'){
        const data=Buffer.from(a.data,'base64');
        check(data.length&&data.length<=524288&&sha(data)===a.sha&&a.at+data.length<=u.size&&(await safe(u.file)).size===a.at);
        guard();await fs.appendFile(u.file,data);u.until=Date.now()+3600000;
        return {at:a.at+data.length};
      }
      try{await verify(u);await inspect(u);}catch(e){
        if((await safe(u.file)).size===u.size)u.expired=true;
        throw e;
      }
      guard();u.ready=true;return {ready:true};
    }finally{if(u)u.lock=false;busy=false;}
  }
  async function apply(p,a,d,launch){
    const plan=plans.get(d.device);
    if(launch){
      check(plan?.owner===d&&plan.id===a.id&&plan.key===a.prepared&&plan.revision===a.revision&&plan.until>Date.now());
      plans.delete(d.device);
    }
    const values=launch?plan.values:a.values,seen=new Set(),files=[];
    for(const v of values){
      const n=p.nodes.find(x=>x.id===v.node);
      check(n&&!seen.has(v.node));seen.add(v.node);
      if(n.type==='textInput'){check(typeof v.text==='string');n.config.text=v.text;}
      else{
        const u=uploads.get(v.upload);
        check(d.scopes.includes('inputs')&&u?.owner===d&&u.ready&&!u.used&&!u.expired&&u.node===n.id&&u.id===p.id&&u.revision===a.revision);
        files.push(u);n.config.filePath=u.file;
      }
    }
    if(launch){
      for(const u of files)u.used=true;
      try{for(const u of files)await verify(u);}catch(e){for(const u of files)u.used=false;throw e;}
    }
    return {
      async stage({artifactsDir},nodes){
        // Move each sealed selection once on the same volume. No phone-supplied path.
        for(const u of files){
          const node=nodes.get(u.node);
          check(node?.config.filePath===u.file);
          const target=path.join(artifactsDir,'phone-'+path.basename(u.file));
          await assertNoReparsePointTraversal(path.parse(target).root,target);
          check(!await fs.pathExists(target));
          await safe(u.file);
          await fs.rename(u.file,target);
          u.file=target;
          node.config.filePath=target;
        }
      },
      release(accepted=false){
        for(const u of files){
          if(accepted)uploads.delete(u.key);
          else{u.used=false;u.expired=true;void remove(u);}
        }
      },
      prepare(){const key=random();plans.set(d.device,{id:a.id,key,owner:d,values,revision:a.revision,until:Date.now()+120000});return key;}};
  }
  return {transfer:require('../services/storageOperations').writer(transfer),apply,sweep};
}
module.exports={createInputs,fields};
