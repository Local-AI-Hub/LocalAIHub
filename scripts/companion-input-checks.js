const assert=require('assert/strict'),fs=require('fs-extra'),path=require('path'),crypto=require('crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const {createNode,createEdge}=require('../electron/shared/pipelineSchema.cjs');
module.exports=async({request,root,store,execution,device,control,proof})=>{
  let seq=10;
  async function check(route,data,code=200){
    const r=await request(route,data);assert.equal(r.code,code,route+' '+JSON.stringify(r).slice(0,100));return r;
  }
  const other=require('../electron/companion/server').random();
  const challenge=(await control('invite')).invite.split('|')[3];
  await check('pair',{device:other,challenge,proof,name:'Other'},202);
  await control('approve',{device:other,run:true,media:true,inputs:true});
  const foreign=async(route,args)=>assert.equal((await request(route,args,other)).code,422,route);
  const make=async kind=>{
    const out=kind;
    const p=await store.savePipeline({name:'Test '+kind,nodes:[createNode(kind+'Input',{id:'source',config:kind==='text'?{text:'private original'}:{}}),createNode(out+'Output',{id:'out'})],edges:[createEdge('source',kind,'out',out)]});
    const v=await check('validate',{id:p.id});assert(!JSON.stringify(v).includes('private original'));
    return {id:p.id,revision:v.revision};
  };
  async function run(spec,value,expected){
    const v=await check('prepare',{...spec,values:[{node:'source',...value}]});
    assert(v.ready,JSON.stringify(v));
    const form={...spec,prepared:v.prepared,seq:seq++,confirm:true};
    await foreign('launch',{...form,seq:seq+100});
    const result=await check('launch',form);await check('launch',form,409);
    for(let i=0;i<200&&execution.getActiveRunSnapshot().status==='running';i++)await new Promise(r=>setTimeout(r,50));
    const current=execution.getActiveRunSnapshot();
    assert.equal(current.status,'completed',current.message);
    const query={id:result.id,offset:0};
    await foreign('runOutputs',query);
    const rows=(await check('runOutputs',query)).items;assert(rows.length);
    if(value.text){
      const part=(await check('files',{id:rows[0].id})).files[0];
      const response=await check('download',{id:part.id,offset:0});
      assert.equal(Buffer.from(response.data,'base64').toString('utf8').trim(),value.text);
    }
    const dir=path.join(root,'pipeline-runs',result.id,'outputs');
    if(value.upload){
      const artifacts=path.join(root,'pipeline-runs',result.id,'artifacts');
      const local=(await fs.readdir(artifacts)).find(n=>n.startsWith('phone-'));
      assert(local&&(await fs.readFile(path.join(artifacts,local))).equals(expected));
    }
    const files=await fs.readdir(dir,{recursive:true});
    for(const file of files){
      const f=path.join(dir,file);
      if(!(await fs.stat(f)).isFile())continue;
      const data=await fs.readFile(f);
      if(value.text){assert.equal(data.toString().trim(),value.text);return;}
      if(data.equals(expected))return;
    }
    throw Error('Output did not match '+files);
  }
  const text=await make('text');
  await check('prepare',{...text,values:[{node:'source',filePath:'C:/bad'}]},400);
  await check('prepare',{...text,revision:require('../electron/companion/server').random(),values:[]},422);
  const literal='Phone \u{1F4F1} \u00e9\n<script>alert(1)</script>\n'.repeat(350)+'End';
  await run(text,{text:literal},Buffer.from(literal));
  await check('prepare',{...text,values:[{node:'source',text:'\u{1F4F1}'.repeat(16385)}]},400);
  await check('prepare',{...text,values:[{node:'source',text:'\ud800'}]},400);
  await check('prepare',{...text,values:[{node:'source',text:'x'.repeat(40000)},{node:'two',text:'y'.repeat(30000)}]},400);
  assert.equal((await store.getPipeline(text.id)).nodes[0].config.text,'private original');
  for(const [kind,mime,name] of [['file','image/png','pipeline-runs/run-test/outputs/test.png'],['image','image/png','pipeline-runs/run-test/outputs/test.png'],['audio','audio/mp4','voice.m4a'],['video','video/mp4','clip.mp4']]){
    const bytes=await fs.readFile(path.join(root,name)),spec=await make(kind);
    const form={...spec,node:'source',mime,sha:sha(bytes),size:bytes.length};
    if(kind==='file'){
      await check('inputBegin',form,403);await control('inputs',{device,enabled:true});
      await check('inputBegin',{...form,mime:'application/javascript'},422);
    }
    const {upload}=await check('inputBegin',form);
    const send=(at,b,code=200)=>check('inputChunk',{upload,at,sha:sha(b),data:b.toString('base64')},code);
    await send(0,bytes.subarray(0,10));await check('inputFinish',{upload},422);
    assert.equal((await check('inputBegin',form)).at,10);
    await send(0,bytes,422);await send(10,bytes.subarray(10));
    await check('inputFinish',{upload});
    await foreign('prepare',{...spec,values:[{node:'source',upload}]});
    await run(spec,{upload},bytes);
    await check('prepare',{...spec,values:[{node:'source',upload}]},422);
    const bad=Buffer.from('not media');
    const x=await check('inputBegin',{...form,size:bad.length,sha:sha(bad)});
    await check('inputChunk',{upload:x.upload,at:0,sha:sha(bad),data:bad.toString('base64')});
    await check('inputFinish',{upload:x.upload},422);
  }
  const folder=path.join(root,'pipeline-runs','run-test','outputs');
  await require('./companion-glb-checks')({folder,check,foreign});
  const {resolveFfmpegPath}=require('../electron/services/mediaCompositionService');
  const ff=args=>require('child_process').execFileSync(resolveFfmpegPath(),['-v','error','-nostdin','-threads','1',...args],{windowsHide:true,timeout:20000});
  for(const ext of ['jpg','wav','mkv','webm','mp4','m4a','png']){
    const name='seek.'+ext,file=path.join(folder,name);
    if(['jpg','png'].includes(ext))ff(['-f','lavfi','-i','color=blue:s=160x90','-frames:v','1',file]);
    else if(ext==='wav')ff(['-f','lavfi','-i','sine=duration=1',file]);
    else if(ext==='webm')ff(['-i',path.join(root,'clip.mp4'),'-t','0.4','-c:v','libvpx','-c:a','libopus',file]);
    else ff(['-i',path.join(root,ext==='m4a'?'voice.m4a':'clip.mp4'),'-c','copy',file]);
    const data=await fs.readFile(file);
    const row=(await check('outputs',{offset:0})).items.find(x=>x.name===name);assert(row,name);
    await foreign('files',{id:row.id});
    const [part]=(await check('files',{id:row.id})).files;
    await foreign('download',{id:part.id,offset:0});
    for(const offset of [Math.floor(data.length/2),0]){
      const r=await check('download',{id:part.id,offset});
      const bytes=Buffer.from(r.data,'base64');assert(bytes.equals(data.subarray(offset)));
      if(!offset){
        const received=path.join(root,'received.'+ext);await fs.writeFile(received,bytes);
        ff(['-xerror','-i',received,'-f','null','-']);
      }
    }
    await check('download',{id:part.id,offset:data.length+1},422);
    await fs.appendFile(file,'changed');await check('download',{id:part.id,offset:0},422);
    await fs.remove(file);
  }
  console.log('Authenticated random reads, decode, source changes, device isolation and run navigation passed');
  await control('revoke',{device:other});
  await control('inputs',{device,enabled:false});
  console.log('Per-run text, unchanged graph, byte-exact PNG, M4A and MP4, resume, stale and corrupt input rejection passed');
};
