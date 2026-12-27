const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('fs-extra');
const schema=require('../electron/shared/studioNodes.cjs');
const service=name=>require('../electron/services/'+name);
const {registration,command}=service('studioPhotogrammetry');
const external=service('studioExternal');
async function test(root){
 service('configService').getAppPaths=()=>({runtimesRoot:root,toolsRoot:root});
 assert.deepEqual(await external.status(),{depth:false,colmap:false,openmvs:false});
 await assert.rejects(external.link('depth',root),/containing/);
 for(const name of external.layouts.colmap)await fs.outputFile(path.join(root,name),'fixture');
 await external.link('colmap',root);
 assert.equal((await external.status()).colmap,true);
 await external.link('colmap',null);
 assert.equal((await external.status()).colmap,false);
 assert(await fs.pathExists(path.join(root,'colmap.exe')));
 const valid='Registered images: 36\nPoints: 14172\nMean reprojection error: 0.15748px';
 assert.equal(registration(valid,36).registered,36);
 for(const text of ['',valid.replace('36','3'),valid.replace('0.15748','5'),valid.replace('14172','0')])
  assert.throws(()=>registration(text,36),/camera matches/);
 for(const [type,config] of [['depthShot',{frames:1}],['depthShot',{fps:2.5}],['depthShot',{travelY:NaN}],['photogrammetry',{focalPx:-1}]])
  assert(schema.validate({type,config}));
 const cancel=new AbortController();
 const pending=command(process.execPath,['-e','setTimeout(()=>{},30000)'],root,cancel.signal,'Fixture');
 setTimeout(()=>cancel.abort(),150);
 await assert.rejects(pending,/Fixture/);
 const exe=process.env.BLENDER_EXE,fixture=process.env.HUB_PHOTO_FIXTURE;
 if(!exe||!fixture)return;
 service('blenderService').discover=async()=>({exe});
 const graph=service('studioGraph');
 // Reopen the packed model away from the OpenMVS texture sidecars.
 const packed=path.join(root,'packed.glb');
 const source=path.join(fixture,'textured.glb');
 const before=(await service('studioMedia').media(source)).model;
 await service('studioPhotogrammetry').embedTextures(source,packed);
 const deps=new Set();
 const {model}=await service('studioMedia').media(packed,deps);
 assert.equal(deps.size,1);
 assert.deepEqual(model.meshes,before.meshes);
 const bytes=m=>Buffer.from(m.buffers[0].uri.split(',')[1],'base64');
 const data=bytes(model);
 assert(data.subarray(0,before.buffers[0].byteLength).equals(bytes(before)));
 for(const [i,image] of model.images.entries()){
  const view=model.bufferViews[image.bufferView];
  assert.equal(view.byteOffset%4,0);
  assert(data.subarray(view.byteOffset,view.byteOffset+view.byteLength)
   .equals(Buffer.from(before.images[i].uri.split(',')[1],'base64')));
 }
 const {dispatch}=require('../electron/agent/operations.cjs').createOperations({});
 const action=options=>dispatch('hub_studio_generation',options);
 const input=k=>k==='image'?{filePath:path.join(fixture,'source.png')}:k==='depth'?{filePath:path.join(fixture,'estimate.png')}:undefined;
 await external.link('depth',path.join(fixture,'depth'));
 const {outputs}=await graph.execute({node:{type:'depthShot',label:'Test shot',config:{frames:5,size:384,travelX:5}},dir:root,input});
 for(const key of ['video','depthMap','blend'])assert((await fs.stat(outputs[key].filePath)).size>0);
 assert.equal(JSON.parse(outputs.report.text).travelX,2);
 await external.link('colmap',path.join(fixture,'bin'));
 await external.link('openmvs',path.join(fixture,'vc17/x64/Release'));
 await assert.rejects(action({action:'parallax'}),/local input/);
 const images=Array.from({length:10},(_,i)=>path.join(fixture,'images','0'+i+'.png'));
 let current=await action({action:'photogrammetry',reconstruction:{images,focalPx:900}});
 const until=Date.now()+60000;
 while(['running','canceling'].includes(current.status)&&Date.now()<until){
  await new Promise(resolve=>setTimeout(resolve,100));
  current=await action({action:'status',jobId:current.id});
  if(current.status==='running'&&current.message==='Finding photo features')await action({action:'cancel',jobId:current.id});
 }
 assert.equal(current.status,'canceled',JSON.stringify(current));
 assert(!current.filePath);
}
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-photo-'));
 try{await test(root);console.log('Studio photo checks passed.');}
 finally{await fs.remove(root);}
})().catch(e=>{console.error(e);process.exitCode=1;});
