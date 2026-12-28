const fs=require('fs-extra'),path=require('path'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'humanoid-'));
const paths={configRoot:root,projectsRoot:root,runtimesRoot:root,tempRoot:root,toolsRoot:root};
require('../electron/services/configService').getAppPaths=()=>paths;
const service=require('../electron/services/humanoit');
const graph=require('../electron/services/studioGraph');
const {studio}=require('../electron/services/studioService');
function inspect(file){
 const b=fs.readFileSync(file),n=b.readUInt32LE(12),d=JSON.parse(b.subarray(20,20+n));
 const read=id=>{
   const a=d.accessors[id],v=d.bufferViews[a.bufferView];
   const array=({5126:Float32Array,5123:Uint16Array,5121:Uint8Array})[a.componentType];
   return new array(b.buffer,b.byteOffset+28+n+(v.byteOffset||0)+(a.byteOffset||0),a.count*(a.type==='VEC3'?3:4));
 };
 const rows=d.meshes.map(m=>{
   const p=m.primitives[0],indices=read(p.attributes.JOINTS_0),weights=read(p.attributes.WEIGHTS_0);
   for(let i=0;i<indices.length;i+=4){
     let sum=0;
     for(let j=i;j<i+4;j++){assert(indices[j]<52);sum+=weights[j];}
     assert(Math.abs(sum-1)<1e-4);
   }
   const positions=read(p.attributes.POSITION);
   const delta=k=>read(p.targets[m.extras.targetNames.indexOf(k)].POSITION);
   const max=(key,w=1)=>{
     const x=delta(key);let peak=0;
     for(let i=0;i<x.length;i+=3)peak=Math.max(peak,Math.hypot(x[i],x[i+1],x[i+2]));
     return peak*1000*w;
   };
   return {positions,tongue:[0,.5,1].map(w=>max('tongueOut',w)),eye:max('eyeLookOutLeft'),jaw:max('jawOpen')};
 });
 assert(d.skins.every(s=>s.joints.length===52));assert(d.meshes.every(m=>m.extras.targetNames.length===51));
 assert(d.meshes[0].primitives[0].attributes.TEXCOORD_0!=null);
 console.log('geometry',d.materials.length,'materials',d.images?.length||0,'images',rows.map(({positions,...x})=>x));
 return rows;
}
async function test(){
 const bin=process.argv[2];assert(path.isAbsolute(bin));
 await service.action('link',bin);
 const create=async config=>(await graph.execute({node:{type:'humanoitCharacter',label:'Test',config},dir:root,review:async()=>({decision:'pass'})})).outputs.character;
 const diagnose=()=>require('../electron/services/agentEditorTools').diagnose('humanoit');
 const checks=Promise.all([diagnose(),diagnose(),diagnose()]);
 await new Promise(resolve=>setTimeout(resolve,250));
 const first=create({});
 assert((await checks).every(s=>s.ready));
 const a=await first;
 const controller=new AbortController();
 const checking=service.action('check');
 const waiting=service.exportCharacter(root,{},controller.signal);
 await assert.rejects(service.action('disconnect'),/Wait for/);
 await assert.rejects(service.exportCharacter(root,{}),/Wait for/);
 controller.abort();
 await assert.rejects(waiting,{name:'AbortError'});
 await checking;
 const second=create({anatomy:true,identity:'iris',faceValues:{faceWidth:70},profile:'godot'});
 await new Promise(resolve=>setTimeout(resolve,250));
 const [b,...results]=await Promise.all([second,diagnose(),diagnose()]);
 assert(results.every(s=>s.ready));
 const neutral=inspect(a.filePath),rich=inspect(b.filePath);
 assert.equal(neutral.length,1);assert.equal(rich.length,4);
 assert(rich[1].tongue[2]>10&&rich[1].jaw>20&&rich[2].eye>5&&rich[3].eye<.01);
 const width=x=>{
   let l=0,r=0;
   for(let i=0;i<x.length;i+=3)if(x[i+1]>1.55){l=Math.min(l,x[i]);r=Math.max(r,x[i]);}
   return 1000*(r-l);
 };
 const sizes=[neutral,rich].map(m=>width(m[0].positions));
 console.log('head widths mm',sizes);
 assert(Math.abs(sizes[0]-sizes[1])>1);
 const copy=await create({portableGlb:b.filePath});
 assert(fs.readFileSync(copy.filePath).equals(fs.readFileSync(b.filePath)));
 const project=await studio({action:'create',name:'Fixture'});
 await studio({action:'update',projectId:project.id,revision:1,operations:[{op:'add',type:'skeleton',id:'actor',patch:{source:b.filePath,clip:-1,rig:b.studio.rig}}]});
 const saved=await studio({action:'open',projectId:project.id});
 assert(saved.objects[0].rig.map.leftShin!=null);
 if(process.env.HUB_TEST_EDITOR==='1'){
   assert(await fs.pathExists(path.join(bin,'output/web/editor.html')));
   const conflict=require('net').createServer();
   await new Promise((ok,fail)=>conflict.once('error',fail).listen(5848,'127.0.0.1',ok));
   try{await assert.rejects(service.action('launch'),/occupied/);assert(!(await service.action('status')).address);}
   finally{await new Promise(ok=>conflict.close(ok));}
   const info=await service.action('launch');assert.equal(info.address,service.address);
   assert.equal((await service.action('launch')).address,info.address);
   assert(!(await service.action('stop')).address);
   console.log('Loopback launch, repeat launch and stop passed');
 }
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{service.stop();return fs.remove(root);});
