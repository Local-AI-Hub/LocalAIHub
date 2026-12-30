// Engine implementations are main-process dependencies, never IPC/MCP values.
// Each implementation resolves its own trusted tools and validates engine-specific
// settings and checkpoint contents. No commands or paths in the public request.
const {uuid}=require('./workerJobs');
const types=Object.freeze({
  capture:{source:'planId',artifact:'motion',gpu:true},
  motionQC:{source:'selectionId',artifact:'report',gpu:false},
  cloth:{source:'selectionId',artifact:'clothCache',gpu:false},
  hair:{source:'selectionId',artifact:'hairCache',gpu:false}
});
function bind(engine,backend){
  const spec=types[engine];
  if(!Object.hasOwn(types,engine))throw Error('Choose a supported worker engine.');
  function validate(input){
    if(!backend)throw Error('This worker engine is not installed.');
    if(!input||typeof input[spec.source]!=='string'||!uuid.test(input[spec.source])||
       !Number.isSafeInteger(input.revision)||input.revision<1||
       Object.keys(input).some(k=>![spec.source,'revision'].includes(k)))
      throw Error('Select a saved worker plan or source and its revision.');
  }
  return {
    resources(input){
      validate(input);
      return {lock:input[spec.source],gpu:spec.gpu,requireCuda:spec.gpu,blender:engine!=='capture',...backend.resources?.(input)};
    },
    async identity(input){
      validate(input);
      const stamps=await backend.fingerprints(input);
      for(const key of ['inputs','settings','tool','solver',...(spec.gpu?['model']:[])])
        if(!/^[a-f0-9]{64}$/.test(stamps[key]))throw Error('Missing worker fingerprint for '+key+'.');
      return {schema:1,engine,input,stamps};
    },
    async run(ctx){
      validate(ctx.input);
      if(ctx.checkpoint&&!await backend.verifyCheckpoint(ctx.input,ctx.checkpoint))
        throw Error('Worker checkpoint failed verification. Start a fresh job.');
      ctx.signal.throwIfAborted();
      return backend.run(ctx);
    },
    verify(result,input){
      return result.artifact?.kind===spec.artifact&&backend.verifyArtifact(input,result.artifact);
    }
  };
}
function adapters(backends={}){
  return Object.fromEntries(Object.keys(types).map(engine=>[engine,bind(engine,backends[engine])]));
}
module.exports={adapters};
