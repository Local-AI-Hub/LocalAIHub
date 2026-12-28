const assert=require('node:assert/strict');
const fs=require('fs-extra'),path=require('path'),os=require('os');
const {createStudio}=require('../electron/services/studioService');
const {createOperations}=require('../electron/agent/operations.cjs');
const {evaluate}=require('../electron/shared/studio.cjs');
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-check-'));
  try{
    const {dispatch}=createOperations({studio:createStudio(root)});
    const read=projectId=>dispatch('hub_studio_read',projectId?{projectId}:{});
    const edit=args=>dispatch('hub_studio_edit',{detail:'full',...args});
    const {id}=await edit({action:'create',name:'Orbit test'});
    const update=(revision,...operations)=>edit({action:'update',projectId:id,revision,operations});
    const change=patch=>({op:'edit',id:'subject',patch});
    assert.equal((await read())[0].id,id);
    const file=path.join(root,'reference.glb');
    const s=await update(1,{op:'add',id:'root',type:'group'},
      {op:'add',id:'subject',type:'sphere',patch:{parent:'root',tracks:{position:[[0,[0,0,0]],[10,[2,4,6]]]}}},
      {op:'add',id:'ref',type:'skeleton',patch:{source:file}},
      {op:'add',id:'lens',type:'camera'},{op:'scene',patch:{camera:'lens'}});
    assert.deepEqual(s.missing,['ref']);
    assert.deepEqual(evaluate(s.objects[1],5).position,[1,2,3]);
    assert.deepEqual(evaluate(s.objects[1],20).position,[2,4,6]);
    await assert.rejects(update(1,change({name:'stale'})),/Reload/);
    await assert.rejects(update(2,change({name:'lost'}),change({scale:[0,1,1]})));
    await assert.rejects(update(2,{op:'edit',id:'root',patch:{parent:'root'}}));
    await assert.rejects(update(2,{op:'remove',id:'root'}));
    await assert.rejects(read('../bad'));
    assert.equal((await read(id)).objects[1].name,'sphere');
    await fs.writeFile(file,'fixture');
    assert.deepEqual((await read(id)).missing,[]);
    const results=await Promise.allSettled([update(2,{op:'remove',id:'lens'}),update(2,change({visible:false}))]);
    assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected']);
    assert.equal((await read(id)).camera,null);
    assert.equal((await edit({projectId:id,revision:3,action:'undo'})).camera,'lens');
    assert.equal((await edit({projectId:id,revision:4,action:'redo'})).camera,null);
    const p=await createStudio(root)({action:'open',projectId:id});
    assert.equal(p.revision,5);
    console.log('3D Studio dispatcher, persistence, history, conflicts, references and evaluation passed.');
  }finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
