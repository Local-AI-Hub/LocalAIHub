// No live config, credentials, repair commands or remote fetches.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('fs-extra');
const {execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {setTimeout:delay} = require('node:timers/promises');
const root = fs.mkdtempSync(path.join(require('os').tmpdir(),'hub-final-'));
const at = (...parts) => path.join(root,...parts);
const service = name => require('../electron/services/'+name);
const stub = (name,exports) => {
  const id = require.resolve('../electron/services/'+name);
  require.cache[id] = {id,filename:id,loaded:true,exports};
};
const paths = {root,configRoot:root,managedRoot:root, ...Object.fromEntries(
  ['projects','libraries','runtimes','recordings','tools','models','temp','logs'].map(n=>[n+'Root',at(n)]))};
const logger = {info:async()=>{},warn:async()=>{},error:async()=>{}};
stub('configService',{ensureStorage:async()=>paths,getAppPaths:()=>paths,readConfig:async()=>({tools:{}}),
  upsertTool:async()=>{},humanizeError:e=>e.message});
stub('logService',{createLogger:()=>logger});
stub('hardwareService',{getNvidiaRuntimeDetails:async()=>({}),detectHardwareSnapshot:async()=>({})});
stub('installerService',{repairToolInstallation:async()=>({lastRepairMessage:'simulated'})});
stub('supportEventService',{recordSupportEvent:()=>{},appendSupportGuidance:x=>x});
stub('toolRegistry',{getToolManifest:()=>null,getToolCatalog:()=>[],getToolDefinitions:()=>[],initializeToolRegistry:async()=>{}});
stub('toolStateService',{buildMergedToolStateList:async()=>[]});
stub('pipelineToolOrchestrationService',{createPipelineToolOrchestrator:()=>({
  ensureToolForNode:async()=>{},releaseToolForNode:async()=>{},dispose:async()=>{}})});
const verifyRealtime = require('./check-realtime-speech');
const secret = 'offline-'+randomUUID();
stub('credentialService',{maskSecret:()=>'masked',resolveProviderCredential:async()=>({apiKey:secret}),setProviderSecret:async()=>{}});
const localFetch = global.fetch;
global.fetch = async()=>{throw Error('Network disabled')};
const bin = name => path.resolve(__dirname,'../node_modules/ffmpeg-ffprobe-static',name+'.exe');
const ffmpeg = (...args)=>execFileSync(bin('ffmpeg'),['-nostdin','-v','error',...args],{windowsHide:true});
const wav = at('silent.wav');
const sound = (file,...args)=>ffmpeg('-f','lavfi','-i','anullsrc=r=24000:cl=mono','-t','1',...args,file);
async function fault(method, nth, task) {
  const original = fs[method];
  fs[method] = async(...args)=>{
    if (--nth===0) throw Error('ENOSPC '+secret);
    return original(...args);
  };
  try { await task(); assert(nth<=0); } finally {fs[method]=original;}
}

async function libraries() {
  const wave = service('waveMetadata');
  sound(wav);
  const bytes = await fs.readFile(wav);
  assert(bytes.includes('LIST'));
  assert.equal(wave(wav).durationSeconds,1);
  const junk = Buffer.concat([bytes.subarray(0,12),Buffer.from('4a554e4b010000000000','hex'),bytes.subarray(12)]);
  junk.writeUInt32LE(junk.length-8,4);
  assert.equal(wave(junk).durationSeconds,1);
  assert.equal(wave(junk.subarray(0,-1)),null);
  junk.writeUInt16LE(0,42);
  assert.equal(wave(junk),null);
  sound(at('float.wav'),'-ac','2','-c:a','pcm_f32le');
  assert.deepEqual(wave(at('float.wav')),{durationSeconds:1,channels:2,bitDepth:32,sampleRate:24000});
  const a = service('assetLibraryService'), type = 'soundEffects';
  const create = async name=>(await a.createAssetLibrary(type,name)).library.id;
  const id = await create('main'), other = await create('healthy');
  const dir = at('libraries','sound-effects',id), file = path.join(dir,'manifest.json');
  const items = ()=>fs.readdir(path.join(dir,'items'));
  const add = (...files)=>a.importAssetLibraryItems(type,id,files);
  const original = (await add(wav,wav)).library;
  assert.equal(original.items.length,2);
  assert.notEqual(original.items[0].id,original.items[1].id);
  const before = await items(), manifest = await fs.readFile(file);
  const unchanged = async()=>{assert.deepEqual(await items(),before);assert.deepEqual(await fs.readFile(file),manifest);};
  for(const second of [at('missing.wav'),at('wrong.txt')]) {
    await assert.rejects(add(wav,second));await unchanged();
  }
  for(const [method,n] of [['copyFile',2],['writeJson',1],['rename',1]]) {
    await fault(method,n,()=>assert.rejects(add(wav,wav),/ENOSPC/));await unchanged();
  }
  await fault('rename',1,()=>assert.rejects(a.removeAssetLibraryItem(type,id,original.items[0].id)));await unchanged();
  const old = JSON.parse(manifest);
  old.items[0].durationSeconds=999;
  await fs.writeJson(file,old);
  const list = ()=>a.listAssetLibraries(type);
  assert.equal((await list()).find(l=>l.id===id).items[0].durationSeconds,1);
  for(const broken of ['{','{}',JSON.stringify({...old,items:[null]}),JSON.stringify({...old,items:[]}),null]) {
    if(broken) await fs.writeFile(file,broken); else await fs.unlink(file);
    await assert.rejects(add(wav),/manifest/);
    await assert.rejects(a.renameAssetLibrary(type,id,'lost'),/manifest/);
    assert.equal(await fs.readFile(file,'utf8').catch(()=>null),broken);
    assert.deepEqual(await items(),before);
    assert.equal((await list()).find(l=>l.id===other).manifestStatus,'ok');
  }
  const palette=(await a.createAssetLibrary('colorPalettes','colors')).library;
  const colors=at('libraries','color-palettes',palette.id,'manifest.json');
  await fs.writeFile(colors,'{');
  await assert.rejects(a.updateColorPaletteItem(palette.id,{hex:'#abcdef'}),/manifest/);
  assert.equal(await fs.readFile(colors,'utf8'),'{');
  console.log('K-M library isolation, import rollback and RIFF passed');
}

async function readiness() {
  const {probeUrl,waitForReady}=service('toolReadiness');
  let mode=503, calls=0;
  const server=require('node:http').createServer((req,res)=>{
    calls++;
    if(mode==='hang') return;
    res.writeHead(mode==='retry' ? (calls===1?503:200) : mode); res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  global.fetch=(target,options)=>{assert.equal(new URL(target).origin,url);return localFetch(target,options);};
  try {
    assert.equal(await probeUrl(url),false);
    const recover=async signal=>service('runtimeRecoveryService').attemptAutomaticLaunchRecovery(
      {id:'facefusion',name:'Fixture',source:'managed',healthUrl:url},"ModuleNotFoundError: No module named 'cv2'",
      {logger,signal,retryLaunch:async()=>({status:'running'})});
    const stop=new AbortController();
    setTimeout(()=>stop.abort(),200);
    assert.equal((await recover(stop.signal)).recovered,false);
    calls=0;mode='retry';
    assert.equal((await recover()).recovered,true);assert.equal(calls,2);
    mode='hang';
    const start=Date.now();
    assert.equal(await waitForReady(url,()=>start+200,()=>false),false);
    assert(Date.now()-start<1500);
    const wait=service('processService').__testing.waitForToolReady;
    assert.equal(await wait({healthUrl:url},200),false);
    const state={};
    setTimeout(()=>{state.stopping=true;},100);
    assert.equal(await wait({healthUrl:url},30000,state),false);
    assert(Date.now()-start<2500);
    const now=Date.now;
    try {
      global.fetch=async(_,options)=>{assert(options.signal);Date.now=()=>now()+40000;return {ok:true};};
      assert.equal((await recover()).recovered,false);
      Date.now=now;
      assert.equal(await wait({healthUrl:url},30000),false);
    } finally {Date.now=now;}
  } finally {server.closeAllConnections();server.close();}
  console.log('N bounded readiness and simulated launch recovery passed');
}

async function recordings() {
  const create=service('recordingService').createRecordingService;
  const recordings=create();
  const ids=Array.from({length:7},()=>randomUUID());
  for(const [i,id] of ids.entries()){
    const name=id+(i===4||i===6?'.mkv':'.wav');
    await fs.outputJson(at('recordings',id+'.recording.json'),{id,outputRelativePath:name,status:i===5?'completed':'recording'});
    if(i===6) ffmpeg('-i',wav,at('recordings',name));
    else if(i!==2) await fs.writeFile(at('recordings',name),i===1||i===4?Buffer.from('RIFF'):await fs.readFile(wav));
  }
  recordings.setOtherActiveRecording(()=>({id:ids[3]}));
  const rows=await require('../electron/agent/operations.cjs').createOperations({recordings}).dispatch('hub_recordings',{});
  const row=i=>rows.find(r=>r.id===ids[i]);
  assert.equal(row(0).durationSeconds,1);assert(row(0).recoverable && row(0).sizeBytes>0);
  for(const i of [1,2,4]) assert.equal(row(i).recoverable,false);
  assert.equal(row(6).recoverable,true);
  const failed = create({runOneShot:async()=>{throw Error('timeout');}});
  assert.equal((await failed.listRecentRecordings()).find(r=>r.id===ids[6]).recoverable,false);
  assert.equal(row(3).status,'recording');assert.equal(row(5).status,'completed');
  assert.equal((await create().listRecentRecordings()).find(r=>r.id===ids[3]).status,'interrupted');
  assert.equal((await fs.readJson(at('recordings',ids[0]+'.recording.json'))).status,'recording');
  console.log('O interrupted recordings and MCP readback passed');
}

async function companions() {
  const download=service('modelService')._test.downloadOptionalCompanionFiles;
  const tool={id:'rvc',appDir:at('rvc')};
  const get=(catalogRepositoryId,artifact='logs/one/same.index',cancelSignal)=>download(tool,
    {catalogRepositoryId,fileName:'voice.pth',source:'huggingface',downloadPlan:{
      optionalArtifacts:[{path:artifact,fileName:'same.index',artifactKind:'rvc-index'}]}},{},logger,{cancelSignal});
  const file=at('rvc','logs','one','same.index');
  await fs.outputFile(file,'legacy');
  let requests=0;
  global.fetch=async url=>{requests++;return new Response(String(url).includes('A/voice')?'A':'B');};
  assert.equal((await get('A/voice')).failed.length,1);
  assert.equal(await fs.readFile(file,'utf8'),'legacy');
  assert.equal(requests,0);
  await fs.unlink(file);
  const results=await Promise.all([get('A/voice'),get('B/voice')]);
  assert.equal(results[0].installed.length,1);assert.equal(results[1].failed.length,1);
  assert.equal((await get('A/voice')).installed.length,1);
  assert.equal((await get('A/voice','logs/one/SAME.index')).failed.length,1);
  assert.equal(requests,1);assert.equal(await fs.readFile(file,'utf8'),'A');
  await fs.unlink(file);
  global.fetch=async()=>new Response('',{status:503});
  assert.equal((await get('B/voice')).failed.length,1);
  await assert.rejects(get('B/voice',undefined,AbortSignal.abort()));
  global.fetch=async()=>new Response('B');
  assert.equal((await get('B/voice')).installed.length,1);
  assert.equal(await fs.readFile(file,'utf8'),'B');
  console.log('P concurrent RVC conflicts, legacy, cancellation and retry passed');
}

async function cloud() {
  const provider = service('providerService');
  const schema = require('../electron/shared/pipelineSchema.cjs');
  const {AUDIO_GENERATE,IMAGE_GENERATE,LLM_PROMPT}=schema.PIPELINE_OPERATION_IDS;
  const execution=service('pipelineExecutionService');
  const now=Date.now;
  Date.now=()=>Date.UTC(2026,11,27);
  const audio={operationId:AUDIO_GENERATE,model:'gpt-4o-mini-tts',prompt:'fixture',instruction:'calm'};
  const text={operationId:LLM_PROMPT,model:'gpt-4o-mini',messages:[{role:'user',content:'fixture'}]};
  const image={operationId:IMAGE_GENERATE,model:'gpt-image-1',prompt:'fixture'};
  const generate=(payload,id='openai')=>provider.runProviderOperation(id,payload);
  const bytes=await fs.readFile(wav);
  sound(at('test.mp3'));
  const mp3=await fs.readFile(at('test.mp3'));
  const response=(data=bytes,type='audio/wav')=>new Response(data,{headers:{'content-type':type}});
  const chat=()=>Response.json({choices:[{message:{content:'done'}}]});
  let requests=[];
  global.fetch=async(url,options)=>{
    assert.equal(options.headers['Content-Type'],'application/json');
    requests.push(JSON.parse(options.body));
    return response();
  };
  const result=await generate(audio);
  assert.equal(requests[0].response_format,'wav');assert(!('format' in requests[0]));
  assert.equal(requests[0].instructions,'calm');
  await generate({...audio,model:'tts-1-hd'});
  assert(!('instructions' in requests[1]));
  await generate({...audio,model:''},'xai');
  assert.equal(requests[2].output_format.codec,'wav');
  const decode=async item=>{
    const file=at(randomUUID()+'.wav');
    await fs.writeFile(file,item.audios[0].buffer);
    ffmpeg('-xerror','-i',file,'-f','null','-');
    assert.equal(service('waveMetadata')(file).durationSeconds,1);
  };
  await decode(result);
  for (const [data,type] of [[mp3,'audio/wav'],[mp3,'audio/mpeg'],[bytes,'audio/mpeg'],['{}','application/json']]) {
    global.fetch=async()=>response(data,type);
    for(const id of ['openai','xai']) await assert.rejects(generate(audio,id),/valid WAV/);
  }
  for(const [data,mimeType,ok] of [[Buffer.alloc(48000),'audio/L16;codec=pcm;rate=24000',true],
    [bytes,'audio/wav',true],[mp3,'audio/mpeg',false],[mp3,'audio/L16;rate=24000',false],[bytes,'audio/pcm;rate=16000',false]]) {
    global.fetch=async()=>Response.json({candidates:[{content:{parts:[{inlineData:{mimeType,data:data.toString('base64')}}]}}]});
    const pending=generate({...audio,model:'gemini-2.5-flash-preview-tts'},'google');
    if(ok) await decode(await pending);else await assert.rejects(pending);
  }
  const definition=(kind,map=false)=>{
    const {operationId,model}={text,image,audio}[kind];
    const out=map?'collection':kind;
    return schema.createEmptyPipeline({name:'Fixture',nodes:[
      schema.createNode(map?'collectionInput':'textInput',{id:'input',config:map?
        {itemType:'text',items:[{text:'first'},{text:'second'}]}:{text:'test'}}),
      schema.createNode(map?'collectionMap':'llmPrompt',{id:'step',config:{
        executionMode:'cloud',providerId:'openai',model,operationId,
        ...(map?{mappingId:kind==='audio'?'textToAudio':'textToImage'}:{})}}),
      schema.createNode(out+'Output',{id:'out',config:{itemKind:kind}})],
      edges:[schema.createEdge('input',map?'collection':'text','step',map?'collection':'prompt'),
        schema.createEdge('step',out,'out',out)]});
  };
  const providers=await provider.listProviderConnections();
  for(const map of [false,true]){
    const pipeline=definition('audio',map);
    const description=require('../electron/agent/nodeConfiguration.cjs').describeNode(
      schema,schema.getNodeTypeDefinition(pipeline.nodes[1].type),{});
    assert.match(description.choices.openAiSpeech,/January 6/);
    const analysis=schema.analyzePipeline(pipeline,{providers});
    assert(analysis.executable,JSON.stringify(analysis.issues));
    assert(analysis.issues.some(i=>i.tone==='warn'&&/January 6/.test(i.message)));
    Date.now=()=>Date.UTC(2027,0,6);
    const capabilities=require('../electron/shared/pipelineCapabilities.cjs');
    assert(capabilities.getProviderIdsForPipelineOperation(AUDIO_GENERATE).includes('openai'));
    assert(!capabilities.getProviderModelOperation('openai',audio.model,AUDIO_GENERATE));
    const retired=schema.analyzePipeline(pipeline,{providers});
    assert(!retired.executable && retired.issues.some(i=>i.tone==='error'&&/January 6/.test(i.message)));
    assert.equal(retired.pipeline.nodes[1].config.model,audio.model);
    global.fetch=async()=>{throw Error('Unexpected network request');};
    await assert.rejects(generate(audio),/Disabled since/);
    Date.now=()=>Date.UTC(2026,11,27);
  }
  await verifyRealtime({provider,schema,execution,definition,generate,providers,secret,now,ffmpeg,at});
  if(process.argv.includes('--speech')) { Date.now=now; return; }
  const epoch=now();
  Date.now=()=>Date.UTC(2026,11,27)+now()-epoch;
  console.log('R speech transport, decoded fixtures and retirement checks passed');
  const prefs=at('provider-connections.json'), before=await fs.readFile(prefs);
  global.fetch=async url=>String(url).includes('speech')?response():chat();
  const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
  const imageResponse=()=>Response.json({data:[{b64_json:pixel}]});
  const prior=global.fetch;
  global.fetch=async url=>String(url).includes('/images/')?imageResponse():prior(url);
  for (const payload of [audio,text,image]) {
    await fault('rename',1,async()=>{
      const value=await generate(payload);
      assert(value.audios?.[0].buffer.equals(bytes)||value.images?.[0].base64Data===pixel||value.message?.content==='done');
      assert.match(value.warnings[0],/succeeded/);
      assert(!JSON.stringify(value).includes(secret));
    });
    assert.deepEqual(await fs.readFile(prefs),before);
  }
  await fault('rename',1,()=>assert.rejects(provider.disconnectProvider('openai'),/save provider/));
  await fault('writeJson',1,()=>assert.rejects(provider.saveProviderConnection('openai',secret),/save provider/));
  global.fetch=async()=>new Response(JSON.stringify({error:{message:'rejected '+secret}}),{status:400});
  await assert.rejects(generate(text),e=>e.message.includes('rejected')&&!e.message.includes(secret));
  global.fetch=async()=>chat();
  await Promise.all(['openai','xai'].map(id=>generate({...text,model:id+'-test'},id)));
  delete require.cache[require.resolve('../electron/services/providerService')];
  const settings=await service('providerService').readProviderSettings();
  for(const id of ['openai','xai'])assert.equal(settings.providers[id].selectedModel,id+'-test');
  assert(!JSON.stringify(settings).includes(secret));
  console.log('T atomic provider preferences, redaction and nonfatal failure passed');
  let late,start;
  const entered = new Promise(resolve=>{start=resolve;});
  const cancel = new AbortController();
  global.fetch = async (_,options)=>new Promise(resolve=>{late=resolve;start(options.signal);});
  const pending = generate({...image,signal:cancel.signal});
  const transport = await entered;
  global.fetch=async()=>chat();
  const parallel=generate(text);
  cancel.abort();
  assert(transport.aborted);
  try {
    await Promise.race([assert.rejects(pending,/cancel/i),delay(1000).then(()=>{throw Error('Still waiting after cancellation');})]);
    assert.equal((await parallel).message.content,'done');
  } finally {late(imageResponse());}
  for(const [kind,map,follow] of [['text'],['image'],['audio'],['image',true,true],['audio',true]]) {
    let signal,count=0,unblock;
    global.fetch=async(url,options)=>{
      count++;
      if(follow && count===1)return Response.json({data:[{url:'https://example.invalid/image.png'}]});
      signal=options.signal;
      return new Promise((resolve,reject)=>{
        unblock=()=>resolve(kind==='audio'?response():chat());
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      });
    };
    const {runId}=await execution.runPipeline(definition(kind,map));
    const end=now()+3000;
    while(!signal && now()<end)await delay(10);
    assert(signal,execution.getActiveRunSnapshot().message);
    execution.cancelPipelineRun(runId);
    assert(signal.aborted);
    unblock();
    while(execution.getActiveRunSnapshot().status==='running'&&now()<end)await delay(10);
    const run=execution.getActiveRunSnapshot();
    assert.equal(run.status,'cancelled',run.message);
    assert.equal(count,follow?2:1);
    assert.equal((await fs.readdir(run.directories.outputsDir)).length,0);
  }
  global.fetch=async(_,options)=>{assert(!options.signal.aborted);return chat();};
  await execution.runPipeline(definition('text'));
  const deadline=now()+3000;
  while(execution.getActiveRunSnapshot().status==='running'&&now()<deadline)await delay(10);
  assert.equal(execution.getActiveRunSnapshot().status,'completed',execution.getActiveRunSnapshot().message);
  Date.now=now;
  console.log('S offline service pipeline text/image/audio/collection cancellation and completion passed');
}

(async()=>{try {if(process.argv.includes('--speech')) {sound(wav);await cloud();return;}await libraries();await readiness();await recordings();await companions();await cloud();} finally {await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
