const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const fs = require('fs-extra');
const path = require('node:path');
const sockets = [];
let mode = 'ok';
const pcm = Buffer.alloc(48000);
for (let i = 0; i < 24000; i++) pcm.writeInt16LE(i - 12000, i * 2);

class MockSocket extends EventEmitter {
  constructor(url, options) {
    super();
    Object.assign(this, { url, options, sent: [], mode });
    sockets.push(this);
    queueMicrotask(() => this.event('session.created'));
  }
  event(type, data = {}) { this.emit('message', Buffer.from(JSON.stringify({type,...data})), false); }
  close() { this.closed = true; }
  terminate() { this.closed = true; }
  send(json) {
    const request = JSON.parse(json);
    this.sent.push(request);
    queueMicrotask(() => {
      if (request.type === 'session.update') {
        if (this.mode === 'wrong format') request.session.audio.output.format.rate = 8000;
        this.event('session.updated', {session:request.session});
      }
      if (request.type !== 'response.create') return;
      this.event('response.created', {response:{id:'r'}});
      const chunk = delta => this.event('response.output_audio.delta', {response_id:'r',delta});
      if (this.mode !== 'empty') chunk(pcm.subarray(0,13001).toString('base64'));
      switch(this.mode) {
        case 'hang': return;
        case 'error': return this.event('error',{error:{message:this.options.headers.Authorization}});
        case 'disconnect': return this.emit('close');
        case 'socket': return this.emit('error', Error(this.options.headers.Authorization));
        case 'bad': return chunk('!!!');
        case 'json': return this.emit('message', Buffer.from('{'));
        case 'odd': case 'empty': break;
        default: chunk(pcm.subarray(13001).toString('base64'));
      }
      if (this.mode !== 'missing') this.event('response.output_audio.done', {response_id:'r'});
      const status = ['incomplete','failed','cancelled'].includes(this.mode) ? this.mode : 'completed';
      this.event('response.done',{response:{id:this.mode === 'foreign'?'other':'r',status}});
    });
  }
}
const ws = require('ws');
const id = require.resolve('ws');
require.cache[id] = {id,filename:id,loaded:true,exports:MockSocket};

module.exports = async function verify({provider, schema, execution, definition, generate, providers, secret, now, ffmpeg, at}) {
  const model = 'gpt-realtime-2.1-mini';
  const operationId = 'audioGenerate';
  const payload = {model, operationId, spokenText:'Hello', instruction:'Slow', voice:'cedar'};
  const legacy = ['tts-1','tts-1-hd','gpt-4o-mini-tts','gpt-4o-mini-tts-2025-12-15'];
  const cutoff = Date.UTC(2027,0,6);
  global.fetch = async url => {
    assert(String(url).endsWith('/models'));
    return Response.json({data:[model,...legacy,'gpt-4o','gpt-realtime-2.1'].map(id=>({id}))});
  };
  await provider.listProviderModels({providerId:'openai',operationId});
  const saved = (await provider.readProviderSettings()).providers.openai.selectedModel;
  assert(legacy.includes(saved));
  for(const retired of [false,true]) {
    Date.now = () => cutoff - (retired ? 0 : 1);
    const connection = (await provider.listProviderConnections()).find(p=>p.id==='openai');
    assert.equal(connection.speech.realtime.model,model);
    assert.equal(connection.speech.models.includes('tts-1'),!retired);
    assert(!JSON.stringify(connection).includes(secret));
    const list = await provider.listProviderModels({providerId:'openai',operationId});
    assert.deepEqual(list.models.map(m=>m.id).sort(),[model,...(retired?[]:legacy)].sort());
    assert.equal((await provider.readProviderSettings()).providers.openai.selectedModel,saved);
    if (retired) assert.equal(list.selectedModel,'');
    for (const map of [false,true]) {
      const pipeline = definition('audio',map);
      const node = pipeline.nodes[1];
      const contract = require('../electron/agent/nodeConfiguration.cjs').describeNode(schema,schema.getNodeTypeDefinition(node.type),{});
      assert.equal(contract.choices.openAiRealtimeSpeech.model,model);
      assert(contract.choices.openAiRealtimeSpeech.audioVoice.includes('cedar'));
      Object.assign(node.config,{model,audioVoice:'nova'});
      const analyze = () => schema.analyzePipeline(pipeline,{providers});
      assert(!analyze().executable);
      assert.equal(analyze().pipeline.nodes[1].config.audioVoice,'nova');
      node.config.audioVoice='cedar';
      assert(analyze().executable,JSON.stringify(analyze().issues));
      assert(analyze().issues.some(i=>/verbatim/.test(i.message)));
    }
  }
  global.fetch = async () => {throw Error('Unexpected HTTP request');};
  const epoch = now();
  Date.now = () => cutoff + now()-epoch;
  for (const bad of [{voice:'nova'},{speed:2},{cloudInference:{temperature:1}},...legacy.map(model=>({model}))])
    await assert.rejects(generate({...payload,...bad}));
  assert.equal(sockets.length,0);
  Date.now = () => cutoff-1;
  const early = await generate({...payload,voice:''});
  assert.equal(early.audios[0].voice,'alloy');
  assert(early.audios[0].buffer.subarray(44).equals(pcm));
  Date.now = () => cutoff + now()-epoch;
  for (mode of ['error','socket','disconnect','bad','json','odd','empty','incomplete','cancelled','failed','missing','foreign','wrong format']) {
    await assert.rejects(generate(payload),e=>/Realtime/.test(e.message)&&!e.message.includes(secret));
    assert(sockets.at(-1).closed);
  }
  mode='hang';
  await assert.rejects(require('../electron/services/openAiRealtimeSpeech').streamSpeech(secret,payload,25),/timed out/);
  assert(sockets.at(-1).closed);
  for(const map of [false,true]) for(const cancel of [false,true]) {
    mode=cancel?'hang':'ok';
    const pipeline=definition('audio',map);
    Object.assign(pipeline.nodes[1].config,{model,audioVoice:'cedar',instruction:'Slow'});
    const start=sockets.length;
    const {runId}=await execution.runPipeline(pipeline);
    const deadline=now()+6500;
    const snapshot=execution.getActiveRunSnapshot;
    if(cancel){
      while(sockets.length===start && now()<deadline) await delay(10);
      execution.cancelPipelineRun(runId);
    }
    while(snapshot().status==='running'&&now()<deadline) await delay(10);
    const run=snapshot();
    assert.equal(run.status,cancel?'cancelled':'completed',run.message);
    assert(!JSON.stringify(run).includes(secret));
    assert(sockets.at(-1).closed);
    if(cancel) {
      assert.equal((await fs.readdir(run.directories.outputsDir)).length,0);
      continue;
    }
    const texts=map?['first','second']:['test'];
    assert.equal(sockets.length-start,texts.length);
    for(const [i,socket] of sockets.slice(start).entries()){
      assert.equal(socket.url,'wss://api.openai.com/v1/realtime?model='+model);
      assert(socket.options.headers.Authorization==='Bearer '+secret);
      assert(!JSON.stringify(socket.sent).includes(secret));
      const [config,input,response]=socket.sent;
      assert.deepEqual(config.session.audio.output,{voice:'cedar',format:{type:'audio/pcm',rate:24000}});
      assert.match(config.session.instructions,/Slow/);
      assert.equal(input.item.content[0].text,texts[i]);
      assert.equal(response.type,'response.create');
    }
    const files=await fs.readdir(run.directories.outputsDir,{recursive:true});
    const waves=files.filter(file=>file.endsWith('.wav'));
    assert.equal(waves.length,texts.length,JSON.stringify(files));
    for(const file of waves){
      const decoded=ffmpeg('-xerror','-i',path.join(run.directories.outputsDir,file),'-f','s16le','-');
      assert(decoded.equals(pcm));
    }
    const summary=JSON.stringify(run.terminalResults);
    for(const value of ['realtime-websocket',model,'cedar','spokenText']) assert(summary.includes(value),value+' '+summary.slice(0,350));
  }
  await loopback(secret, payload);
  console.log('Realtime mock WebSocket, discovery, MCP, pipeline WAV, cancellation and failure checks passed');
};

// Exercise the actual installed client and HTTP upgrade with a synthetic key only.
async function loopback(secret, payload) {
  const server = new ws.WebSocketServer({host:'127.0.0.1',port:0});
  const transport = require.resolve('../electron/services/openAiRealtimeSpeech');
  const original = require.cache[transport];
  try {
    await require('node:events').once(server,'listening');
    const url = 'ws://127.0.0.1:' + server.address().port;
    require.cache[id].exports = class extends ws {
      constructor(_, options) { super(url, options); }
    };
    delete require.cache[transport];
    const {streamSpeech} = require(transport);
    server.on('connection',(client,req)=>{
      assert(req.headers.authorization === 'Bearer '+secret);
      const send = event => client.send(JSON.stringify(event));
      send({type:'session.created'});
      client.on('message',data=>{
        const event=JSON.parse(data);
        if(event.type==='session.update') send({type:'session.updated',session:event.session});
        if(event.type==='response.create'){
          send({type:'response.created',response:{id:'a'}});
          send({type:'response.output_audio.delta',response_id:'a',delta:pcm.toString('base64')});
          send({type:'response.output_audio.done',response_id:'a'});
          send({type:'response.done',response:{id:'a',status:'completed'}});
        }
      });
    });
    assert((await streamSpeech(secret,payload,3000)).equals(pcm));
  } finally {
    require.cache[id].exports=MockSocket;
    require.cache[transport]=original;
    for(const client of server.clients) client.terminate();
    server.close();
  }
}
