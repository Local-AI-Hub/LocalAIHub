const assert=require('node:assert/strict');
const path=require('path'),os=require('os'),fs=require('fs-extra');
const {randomUUID}=require('crypto');
const ref=require('../electron/services/studioRefinement');
const {defaults}=require('../electron/shared/assetRefinement.cjs');

// Simulate a worker that left a partial file behind. Exercise real storage,
// validation and restart paths independently of Blender or a model install.
async function test(root,guard){
  const job={id:randomUUID(),action:'generate',mesh:{faces:1},warnings:[]};
  const dir=path.join(root,job.id),destination=path.join(root,'pipeline-runs','studio-'+job.id,'outputs');
  await fs.ensureDir(dir);
  await fs.ensureDir(destination);
  const source=path.join(dir,'input.glb'),output=path.join(dir,'output.glb'),config=path.join(dir,'job.json');
  const data=Buffer.from(JSON.stringify({asset:{version:'2.0'},nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'}]}));
  const padded=Buffer.alloc(Math.ceil(data.length/4)*4,32);
  data.copy(padded);
  const bytes=Buffer.alloc(28+padded.length+36);
  bytes.write('glTF');bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(bytes.length,8);
  bytes.writeUInt32LE(padded.length,12);bytes.write('JSON',16);padded.copy(bytes,20);
  bytes.writeUInt32LE(36,20+padded.length);bytes.write('BIN',24+padded.length);
  bytes.writeFloatLE(1,bytes.length-24);bytes.writeFloatLE(1,bytes.length-8);
  await fs.writeFile(source,bytes);
  await fs.copyFile(source,output);
  const settings={...defaults,target:64,transfer:true};
  const controller=new AbortController();
  const info={job,dir,source,destination,settings,inputs:[{path:source}],started:Date.now()};
  const execute=()=>ref.refine({...info,args:{},o:settings,config,output,signal:controller.signal,
    checkpoint:()=>ref.publish({...info,checkpoint:true}),
    blender:async()=>{
      const params=await fs.readJson(config);
      if(guard){
        await fs.writeFile(params.output,'unfinished');
        await fs.writeFile(path.join(dir,'TransferColor.png'),'unfinished');
        if(guard==='abort')controller.abort();
        throw Error(guard);
      }
      await fs.copyFile(params.source,params.output);
      return {warnings:[]};
    }});
  if(!guard){
    job.bake={status:'fallback'};
    Object.assign(settings,{project:true,transfer:false,preset:'matte'});
    await execute();
    assert.equal(job.selectedStage,'Detail');
    assert.deepEqual(job.failures.map(f=>f.stage),['Photo','PBR']);
  }else if(guard==='abort'||guard==='disk error'){
    await assert.rejects(execute,guard==='abort'?/abort/i:/disk error/);
  }else{
    await execute();
    assert.equal(job.failures[0].message,guard);
    assert.equal(job.selectedStage,'High');
    job.filePath=path.join(destination,'Prop-'+job.id.slice(0,8)+'.glb');
    await fs.rename(output,job.filePath);
    await ref.publish(info);
  }
  await fs.remove(dir);
  const saved=await ref.read(root,job.id);
  assert.equal(saved.status,'partial');
  assert.deepEqual(await fs.readFile(saved.highPath),bytes);
  assert.deepEqual(await fs.readFile(saved.rawPath),bytes);
  assert(!saved.transferColorPath);
  assert.equal(!!saved.detailPath,!guard);
  await fs.writeFile(saved.highPath,Buffer.alloc(bytes.length));
  const damaged=await ref.read(root,job.id);
  assert(!damaged.highPath&&damaged.rawPath);
  assert(damaged.warnings.some(w=>w.includes('High.glb')));
}
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'refinement-test-'));
 try{
   for(const guard of ['Detail UVs overlap.','Too many uncovered detail samples.','abort','disk error',null])await test(root,guard);
   console.log('Checkpoint recovery, rejected detail, no-atlas reduction, cancellation and corruption checks passed.');
 }finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
