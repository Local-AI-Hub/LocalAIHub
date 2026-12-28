const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {createStudio}=require('../electron/services/studioService');
const {createBridge,MAX_BYTES}=require('../electron/agent/bridge.cjs');
const {callBridge}=require('../electron/agent/client.cjs');
async function verify(root){
  const studio=createStudio(root),descriptorPath=path.join(root,'bridge.json');
  const {dispatch}=require('../electron/agent/operations.cjs').createOperations({studio});
  const bridge=createBridge({descriptorPath,dispatch,sanitizeError:e=>e.message});
  await bridge.start();
  try{
    const call=(method,args)=>callBridge(method,args,descriptorPath);
    let p=await call('hub_studio_edit',{detail:'full',action:'create',name:'Dense animation'});
    const projectId=p.id,objectId='item0';
    const edit=async(action,operations)=>p=await call('hub_studio_edit',{detail:'full',action,projectId,revision:p.revision,operations});
    const position=Array.from({length:10000},(_,i)=>[i,[i,0.12345,-12.3456]]);
    const layer={id:'extra',name:'Extra',mode:'replace',weight:1,enabled:true,start:0,end:10000,fadeIn:0,fadeOut:0};
    const tracks={position:[...position,[10000,[0,0,0]]]};
    const rig={skin:0,keys:Array.from({length:6001},(_,frame)=>({frame,offset:[0,0,0],rotations:{}}))};
    for(const patch of [{tracks},{layers:[{...layer,tracks}]}])
      await assert.rejects(edit('update',[{op:'add',id:'overflow',type:'box',patch}]),/position track.*10,000.*Remove extra keys/);
    for(const pose of [rig,{skin:0,layers:[{...layer,keys:rig.keys}]}])
      await assert.rejects(edit('update',[{op:'add',id:'overflow',type:'skeleton',patch:{source:path.join(root,'fixture.glb'),rig:pose}}]),/pose track.*6,000.*Remove extra keys/);
    for(let n=0;n<10;n++){
      await edit('update',Array.from({length:100},(_,i)=>({op:'add',type:'box',id:'item'+(100*n+i),patch:i?{}:{tracks:{position}}})));
    }
    assert.equal(p.objects.length,1000);assert(p.compact);
    const read=args=>call('hub_studio_read',{projectId,objectId,...args});
    const tail=await read({channel:'position',offset:9997,limit:2});
    assert.equal(tail.nextOffset,9999);assert.deepEqual(tail.keys,position.slice(9997,9999));
    let offset=0,json='';
    do{
      const r=await read({offset});assert.equal(r.revision,p.revision);
      json+=r.json;offset=r.nextOffset;
    }while(offset!==null);
    assert.deepEqual(JSON.parse(json).tracks.position,position);
    const file=path.join(root,'studio-3d',projectId+'.json');
    const rec=await fs.readJson(file);
    const bytes=Buffer.byteLength(JSON.stringify(rec.scene));
    assert(bytes>MAX_BYTES);assert.equal(typeof rec.past.at(-1),'string');
    assert(rec.past.at(-1).length<bytes/2);
    await edit('undo');assert.equal(p.objects.length,900);
    await edit('redo');assert.equal(p.objects.length,1000);
    const restart=createStudio(root);
    const reopened=await restart({action:'open',projectId});
    assert.equal(reopened.objects.length,1000);
    assert.deepEqual(reopened.objects[0].tracks.position,position);
    const {portable}=require('../electron/services/studioMedia');
    const {folderPath}=await portable(root,{projectId,revision:p.revision},restart);
    const clone=await portable(folderPath,{mode:'open'},restart);
    assert.notEqual(clone.id,projectId);
    assert.equal(clone.objects.length,1000);
    assert.deepEqual(clone.objects[0].tracks.position,position);
    const character=require('../electron/shared/character.cjs');
    const validRig={keys:Array.from({length:6000},(_,i)=>({frame:i,offset:[i,0,0],rotations:{}})),
      layers:[{id:'pose',name:'Pose',mode:'replace',includeOffset:false,weight:1,enabled:true,
        start:0,end:5999,fadeIn:0,fadeOut:0,keys:[{frame:0,offset:[0,0,0],rotations:{1:[0,2,0]}}]}]};
    character.validate(validRig);
    const pose=character.poseAt(validRig,5980.5);
    assert.equal(pose.offset[0],5980.5);
    assert.equal(pose.rotations[1][1],2);
    const legacy=await fs.readJson(file);
    legacy.past=[{version:1,name:'Legacy',objects:[],camera:null,fps:24}];
    await fs.writeJson(file,legacy);
    await edit('undo');assert.equal(p.name,'Legacy');
    await edit('redo');assert.equal(p.objects.length,1000);
    console.log('Bridge, paging, 1000 objects, 100000 keys, gzip history, legacy undo, redo and restart passed.',bytes,'scene bytes,',rec.past.at(-1).length,'previous snapshot bytes.');
  }finally{await bridge.stop();}
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'scale-'));try{await verify(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
