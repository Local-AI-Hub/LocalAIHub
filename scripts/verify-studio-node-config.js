const assert = require('node:assert/strict');
const schema = require('../electron/shared/pipelineSchema.cjs');
const studio = require('../electron/shared/studioNodes.cjs');
const { instantiatePipelineTemplate } = require('../electron/shared/pipelineTemplates.cjs');
const { createOperations } = require('../electron/agent/operations.cjs');

// Exercise the assistant routes with the same analyzer as a run, without starting workers.
const { dispatch } = createOperations({
  schema,
  execution: { analyzeWithCurrentContext: definition => ({ analysis: schema.analyzePipeline(definition) }) },
});

async function test() {
  let menus = 0;
  for (const type of Object.keys(studio.definitions)) {
    const info = await dispatch('hub_node_types', { type });
    const config = { ...info.configDefaults };
    if (type === 'meshInput') config.filePath = 'fixture.glb';
    if (type === 'studioScene') config.projectId = 'fixture';
    const validate = patch => studio.validate({ type, config: { ...config, ...patch } });
    assert.equal(validate({}), undefined, type);
    for (const [key, values] of Object.entries(studio.choices(type))) {
      menus++;
      assert.deepEqual(info.choices[key], values);
      assert.deepEqual(info.configSchema.properties[key].enum, values);
      assert(values.includes(config[key]), type + '.' + key);
      for (const value of values) assert.equal(validate({ [key]: value }), undefined, type + '.' + key);
      assert(validate({ [key]: typeof config[key] === 'number' ? -123 : 'unsupported' }));
    }
  }
  const describe = (type, config = {}) => dispatch('hub_node_types', { type, config });
  assert.deepEqual((await describe('imageTo3D')).choices.engine, ['triposr', 'rounded', 'relief']);
  assert.deepEqual((await describe('multiView3D')).choices.engine, ['hull']);
  assert.deepEqual((await describe('characterPreparation')).choices.method, ['packageCharacter', 'fit', 'skeleton']);
  assert.deepEqual((await describe('studioPhysics')).choices.task, ['rigid', 'cloth', 'collisions']);
  assert.deepEqual((await describe('motionCapture3D')).choices.mode, ['body', 'face']);
  const human = patch => studio.validate({type:'humanoitCharacter',config:patch});
  assert(!human({heightCm:176,pose:'a',face:true}));
  for(const patch of [{color:'red'},{heightCm:0},{shouldersCm:100},{muscularity:-1},{pose:'custom'},{face:1}])assert(human(patch));
  const clean = patch => studio.validate({type:'meshCleanup',config:patch});
  assert(!clean({target:8000,transfer:true,quads:true,preset:'wood',delight:.5}));
  const cameras=[{filePath:'front.png',yaw:0},{filePath:'side.png',yaw:90}];
  assert(!clean({geometry:true,frameSpan:1.45,views:cameras}));
  assert(clean({geometry:true,views:cameras.slice(0,1)}));
  assert(clean({geometry:true,frameSpan:0,views:cameras}));
  assert(clean({target:-1}));
  assert(clean({target:8000,ratio:.5}));
  assert(clean({views:[{filePath:'fixture.png',yaw:500}]}));
  assert(clean({project:true}));
  assert(clean({delight:.5}));
  const render = await describe('studioRender', { mode: 'mp4' });
  assert.deepEqual(render.choices.engine, ['cycles', 'eevee']);
  assert.equal(render.configSchema.properties.size.minimum, 64);
  assert.equal(render.configSchema.properties.size.maximum, 3840);
  assert.deepEqual(render.configuredPorts.outputs.map(p => p.id), ['video', 'render']);
  assert.deepEqual((await describe('studioPreview')).choices.mode, ['thumbnail', 'turntable']);

  async function check(type, patch, valid) {
    const template = type === 'characterPreparation' ? 'studio-speech' : 'studio-shot';
    const definition = instantiatePipelineTemplate(template).pipeline;
    for (const node of definition.nodes) {
      if (node.type === 'studioScene') node.config.projectId = 'fixture';
      if (node.type === 'meshInput') node.config.filePath = 'fixture.glb';
      if (node.type === 'audioInput') node.config.filePath = 'fixture.wav';
      if (node.type === type) Object.assign(node.config, patch);
    }
    const result = await dispatch('hub_validate_pipeline', { definition });
    assert.equal(result.executable, valid, JSON.stringify({ patch, issues: result.issues }));
    if (!valid) assert(result.issues.some(issue => issue.nodeId === definition.nodes.find(n => n.type === type).id));
  }
  for (const patch of [{engine:'invalid'}, {size:0}, {size:63}, {size:3841}, {size:128.5},
    {samples:129}, {device:'invalid'}, {options:{threads:0}}, {options:{blur:'false'}}, {lod:0}]) {
    await check('studioRender', patch, false);
  }
  await check('studioRender', {engine:'eevee', size:64, samples:1}, true);
  await check('studioRender', {engine:'cycles', size:3840, samples:128}, true);
  await check('characterPreparation', {method:'bogus'}, false);
  await check('characterPreparation', {method:'fit', pose:'T'}, true);
  console.log('Studio discovery and preflight passed for', menus, 'menus.');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
