const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('fs-extra');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {createBridge, MAX_BYTES} = require('../electron/agent/bridge.cjs');
const {callBridge} = require('../electron/agent/client.cjs');
const {createOperations} = require('../electron/agent/operations.cjs');
const {validateArguments} = require('../electron/agent/contracts.cjs');
const root = fs.mkdtempSync(path.join(require('os').tmpdir(),'hub-catalog-'));
const paths = {librariesRoot:path.join(root,'libraries'),runtimesRoot:root};
const config = require.resolve('../electron/services/configService');
require.cache[config] = {loaded:true,exports:{getAppPaths:()=>paths,ensureStorage:async()=>paths}};
const store = require('../electron/services/pipelineOutputStoreService');
const assets = require('../electron/services/assetLibraryService');
const {discover} = require('../electron/services/agentCapabilityService');
const descriptorPath = path.join(root,'agent.json');
let outputs = [];
const ops = createOperations({discover,listOutputs:async()=>outputs,runsRoot:()=>root});
const bridge = createBridge({descriptorPath,dispatch:ops.dispatch,sanitizeError:e=>e.message});
const call = (name,args)=>callBridge(name,args,descriptorPath);
const list = args=>call('hub_outputs',args);
const libraries = args=>call('hub_discovery',{section:'assetLibraries',...args});

async function checkOutputs() {
  const dir=path.join(root,'pipeline-runs','sample','outputs');
  const original='abc"\n\\\u0001\u2603\ud83d\ude00'.repeat(105000);
  await fs.outputFile(path.join(dir,'huge.txt'),original);
  await fs.outputFile(path.join(root,'pipeline-runs','other','outputs','ok.txt'),'small');
  const [big]=await store.listPipelineOutputs({runId:'sample'});
  const [small]=await store.listPipelineOutputs({outputId:'other:ok.txt'});
  assert.equal(big.artifact.text,original);
  assert.deepEqual(await store.listPipelineOutputs({outputId:big.id}),[big]);
  assert.deepEqual(await store.listPipelineOutputs({outputId:'sample:absent'}),[]);
  const json=Buffer.from(JSON.stringify(big));
  assert(json.length>MAX_BYTES);
  outputs=[small];
  assert.deepEqual(await list({}),[small]);
  outputs.push(big);
  assert.deepEqual(await list({runId:'other'}),[small]);
  assert.deepEqual(await list({runId:'sample',outputId:small.id}),[]);
  assert((await list({outputId:big.id}))[0].metadataChunked);
  const read=await call('hub_read_output',{outputId:big.id});
  assert(read.output.metadataChunked && read.truncated && read.text.length);
  const parts=[], hash=crypto.createHash('sha256').update(json).digest('hex');
  let metadataOffset=0;
  do {
    const part=await list({metadataOffset,outputId:big.id});
    assert.equal(part.sha256,hash);
    assert.equal(part.totalBytes,json.length);
    parts.push(Buffer.from(part.data,'base64'));
    assert.equal(part.offset,metadataOffset);
    metadataOffset=part.nextMetadataOffset;
  } while(metadataOffset!==null);
  assert(Buffer.concat(parts).equals(json));
  await assert.rejects(list({outputId:big.id,metadataOffset:json.length+1}));
  outputs=Array.from({length:320},(_,i)=>({id:'o'+String(i).padStart(4,'0'),runId:'run',savedTimestamp:2,
    outputLabel:'same',artifact:{note:'\u2603"\\'.repeat(2500)}}));
  const expected=outputs.map(o=>o.id);
  outputs.reverse();
  const first=await list({});
  assert(first.nextOffset>0 && first.nextOffset<100);
  const ids=[];
  let offset=0;
  do {
    const page=await list({runId:'run',offset,limit:70});
    assert.equal(page.total,320);
    assert(page.outputs.length<=70);
    ids.push(...page.outputs.map(o=>o.id));
    outputs.reverse();
    offset=page.nextOffset;
  } while(offset!==null);
  assert.deepEqual(ids,expected);
  assert.deepEqual((await list({offset:500})).outputs,[]);
  for(const args of [{limit:0},{offset:-1},{offset:0.1},{limit:251},{metadataOffset:0},{outputId:'x',metadataOffset:1,limit:1}])
    assert.throws(()=>validateArguments('hub_outputs',args));
  console.log('Output filters, ordering, byte limits, text reads and complete metadata passed');
}

async function checkLibraries() {
  const type='soundEffects';
  const create=async name=>(await assets.createAssetLibrary(type,name)).library.id;
  const good=await create('Sounds'), broken=await create('Damaged');
  const wav=path.join(root,'silence.wav'),unknown=path.join(root,'unknown.mp3');
  execFileSync(require('ffmpeg-ffprobe-static').ffmpegPath,['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','2',wav],{windowsHide:true});
  await fs.writeFile(unknown,'fixture');
  const imported=(await assets.importAssetLibraryItems(type,good,[wav,unknown])).library.items;
  const file=path.join(assets.resolveLibraryDir(type,broken),'manifest.json');
  await fs.writeFile(file,'{"private":"C:/Users/private');
  const legacy=await libraries({});
  const damaged=legacy.soundEffects.find(l=>l.id===broken);
  assert.equal(damaged.manifestStatus,'corrupt');
  assert(damaged.manifestMessage && !damaged.manifestMessage.includes('private'));
  assert.equal((await fs.readFile(file,'utf8')),'{"private":"C:/Users/private');
  assert.equal((await libraries({libraryId:broken})).total,1);
  assert.equal((await libraries({libraryId:good,libraryType:'fonts'})).total,0);
  const healthy=legacy.soundEffects.find(l=>l.id===good);
  assert.equal(healthy.manifestStatus,'ok');
  const [sound,missing]=imported.map(row=>healthy.items.find(i=>i.id===row.id));
  assert.equal(sound.name,imported[0].displayName);
  assert.deepEqual([sound.durationSeconds,sound.channels,sound.sampleRate],[2,2,48000]);
  assert.deepEqual([missing.durationSeconds,missing.channels,missing.sampleRate],[null,null,null]);
  assert.deepEqual((await libraries({libraryId:good,itemId:sound.id})).libraries[0].items,[sound]);
  const real=assets.listAssetLibraries;
  const large=Array.from({length:610},(_,i)=>({id:'library-'+i,name:'Palette',items:[{id:'color',name:'Blue'}]}));
  large[0].items=Array.from({length:720},(_,i)=>({id:'item-'+i,name:'Color '+i}));
  large[1].manifestStatus='missing';
  large[1].manifestMessage='Cannot access C:\\Users\\private\\manifest.json';
  assets.listAssetLibraries=async t=>t==='colorPalettes'?large:[];
  try {
    const first=await libraries({});
    assert.equal(first.total,610);
    assert(first.nextOffset && !JSON.stringify(first).includes('private'));
    const seen=[];
    let offset=0;
    do {
      const page=await libraries({libraryType:'colorPalettes',offset,limit:75});
      seen.push(...page.libraries.map(l=>l.id));
      offset=page.nextOffset;
    } while(offset!==null);
    assert.deepEqual(seen,large.map(l=>l.id).sort());
    const colors=[];
    let itemOffset=0;
    do {
      const [row]=(await libraries({libraryId:large[0].id,itemOffset,itemLimit:99})).libraries;
      assert.equal(row.itemTotal,720);
      colors.push(...row.items.map(i=>i.id));
      itemOffset=row.nextItemOffset;
    } while(itemOffset!==null);
    assert.deepEqual(colors,large[0].items.map(i=>i.id).sort());
    assert.equal((await libraries({itemId:'color',limit:1})).libraries[0].items[0].name,'Blue');
  } finally {assets.listAssetLibraries=real;}
  assert.throws(()=>validateArguments('hub_discovery',{section:'providers',limit:2}));
  console.log('WAV metadata, missing values, damage isolation, redaction, library and item pages passed');
}

(async()=>{
  try {await bridge.start();await checkOutputs();await checkLibraries();}
  finally {await bridge.stop();await fs.remove(root);}
})().catch(error=>{console.error(error);process.exitCode=1;});
