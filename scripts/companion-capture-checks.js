const assert=require('assert/strict'),fs=require('fs-extra'),path=require('path'),crypto=require('crypto');
const {execFileSync}=require('child_process');
const {resolveFfmpegPath}=require('../electron/services/mediaCompositionService');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
module.exports=async({request,root,paths,store,execution,reset,device,control})=>{
  const ff=(name,args)=>execFileSync(resolveFfmpegPath(),['-v','error','-f','lavfi','-i',...args,'-threads','1',name],{windowsHide:true});
  const pc='recording-20261230151200-12345678';
  const {createNode,createEdge}=require('../electron/shared/pipelineSchema.cjs');
  const check=async(route,a,expected=200)=>{
    const result=await request(route,a);
    assert.equal(result.code,expected,route+' '+result.code);
    return result;
  };
  await check('clock',{},403);
  await control('capture',{device,enabled:true});
  const clock=await check('clock',{});
  assert.equal(clock.pc,pc);
  const png=path.join(root,'pipeline-runs','run-test','outputs','test.png');
  await fs.ensureDir(path.dirname(png));
  ff(png,['color=c=cyan:s=160x90','-frames:v','1']);
  const image=(await check('outputs',{offset:0})).items.find(x=>x.name==='test.png');
  assert(image);assert((await check('preview',{id:image.id})).data.startsWith('/9j'));
  execution.setPipelineRecordingController({start(){throw Error()},stop(){},cancel:async()=>{}});
  const p=await store.savePipeline({name:'Phone capture',nodes:[createNode('recordInput',{id:'rec',config:{mode:'microphone',microphoneId:'phone-companion'}}),createNode('audioOutput',{id:'out'})],edges:[createEdge('rec','audio','out','audio')]});
  const valid=await check('validate',{id:p.id});assert(valid.ready);
  await check('start',{id:p.id,revision:valid.revision,seq:4,confirm:true});
  const wait=async status=>{
    for(let i=0;i<100;i++){
      if(execution.getActiveRunSnapshot().status===status)return;
      await new Promise(r=>setTimeout(r,50));
    }
    throw Error(execution.getActiveRunSnapshot().message);
  };
  await wait('paused');
  const {input}=await check('status',{});
  assert(input.ticket);
  for(const video of [true,false]){
    const file=path.join(root,video?'clip.mp4':'voice.m4a');
    ff(file,video?['testsrc2=size=320x180:rate=25','-f','lavfi','-i',"sine=frequency=1900:sample_rate=44100,volume='if(between(t,0.50,0.55),5,0)':eval=frame",'-t','2','-c:v','libx264','-c:a','aac']:['sine=frequency=800','-t','1','-c:a','aac']);
    const bytes=await fs.readFile(file),take=crypto.randomBytes(16).toString('hex');
    const spec={take,size:bytes.length,sha:sha(bytes),started:Date.now(),elapsed:1000,offset:1,uncertainty:4,
      pc:video?pc:'',session:video?clock.session:'',mode:video?'webcamMic':'microphone',ticket:video?'':input.ticket,lens:video?'back':'none',rotation:0};
    if(video){
      const bad=Buffer.from('invalid video data');
      for(const digest of [sha(bad),sha('incorrect')]){
        const invalid={...spec,take:crypto.randomBytes(16).toString('hex'),sha:digest,size:bad.length};
        await check('begin',invalid);
        await check('chunk',{take:invalid.take,at:0,data:bad.toString('base64'),sha:sha(bad)});
        await check('finish',{take:invalid.take},422);
        await check('discard',{take:invalid.take});
      }
      await check('begin',{...spec,session:'x'.repeat(43)},422);
    }
    await check('begin',{...spec,take:'../x'},400);
    await check('begin',{...spec,size:3000000000},400);
    await check('begin',spec);
    const chunk=(at,b)=>({take,at,data:b.toString('base64'),sha:sha(b)});
    const first=chunk(0,bytes.subarray(0,2345));
    await check('chunk',{...first,sha:sha('bad')},422);
    await check('chunk',first);await check('chunk',first,422);
    await check('finish',{take},422);
    if(video){
      const {endpoint}=await control('state');
      const url=new URL(endpoint);
      await control('disable');
      await control('enable',{address:url.hostname,port:Number(url.port)});
    }
    reset();
    assert.equal((await check('begin',spec)).at,2345);
    await check('chunk',chunk(2345,bytes.subarray(2345)));
    for(let i=0;i<2;i++)assert.equal((await check('finish',{take})).sha,spec.sha);
    const items=(await check('recordings',{offset:0})).items;
    const row=items.find(r=>r.name.endsWith(video?'.mp4':'.m4a'));
    assert(row&&row.seconds>0);
    assert.equal(sha(await fs.readFile(path.join(paths().recordingsRoot,row.name))),spec.sha);
    if(video){
      assert((await check('preview',{id:row.id})).data.startsWith('/9j'));
      const meta=await fs.readJson(path.join(paths().recordingsRoot,row.name.replace('.mp4','.recording.json')));
      const webcam=path.join(root,'webcam.mkv');
      ff(webcam,['testsrc2=size=320x180:rate=25','-f','lavfi','-i',"sine=frequency=1900:sample_rate=44100,volume='if(between(t,0.75,0.80),5,0)':eval=frame",'-t','2','-c:v','libx264','-c:a','aac']);
      const {link}=require('../electron/services/performanceService');
      const refs=await Promise.all([link(path.join(paths().recordingsRoot,row.name)),link(webcam)]);
      const peaks=await require('../electron/services/captureGeometry').sync(refs);
      const shift=peaks[1].time-peaks[0].time;
      assert(Math.abs(shift-.25)<.08);
      console.log('Synthetic 250 ms clap offset, measured',Math.round(shift*1000),'ms');
      assert.equal(meta.phone.pc,pc);assert.equal(meta.timing.packets,50);
      await check('deliver',{take,ticket:input.ticket,confirm:true,seq:5},422);
    }else{
      await check('deliver',{take,ticket:input.ticket,confirm:true,seq:6});
      await wait('completed');
      await check('deliver',{take,ticket:input.ticket,confirm:true,seq:7},422);
    }
  }
  await check('start',{id:p.id,revision:valid.revision,seq:8,confirm:true});
  await wait('paused');
  const waiting=await check('status',{});
  assert.notEqual(waiting.input.ticket,input.ticket);
  await check('cancel',{id:waiting.run.id,seq:9});
  assert(!(await check('status',{})).input);
  const testTake='a'.repeat(32),payload=Buffer.alloc(524288,255);
  const spec={take:testTake,sha:sha(payload),size:payload.length,started:Date.now(),elapsed:1000,
    offset:0,uncertainty:0,pc:'',session:'',mode:'microphone',ticket:waiting.input.ticket,lens:'none',rotation:0};
  await check('begin',spec,422);
  await check('begin',{...spec,ticket:''});
  const full={take:testTake,at:0,sha:sha(payload),data:payload.toString('base64')};
  await control('capture',{device,enabled:false});
  await check('chunk',{...full,data:'AQ=='},403);
  await control('capture',{device,enabled:true});
  assert.equal((await check('chunk',full)).at,524288);
  await check('discard',{take:testTake});
  console.log('PNG/MP4 previews, clock link, resume, verified imports and live Record Input passed');
};
