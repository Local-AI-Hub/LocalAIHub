const fs=require('fs-extra'),path=require('path'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'humanoid-'));
const paths={configRoot:root,projectsRoot:root,runtimesRoot:root,tempRoot:root,toolsRoot:root};
require('../electron/services/configService').getAppPaths=()=>paths;
const service=require('../electron/services/humanoit');
const graph=require('../electron/services/studioGraph');
const {studio}=require('../electron/services/studioService');
async function test(){
 const nativeGlb=path.resolve(process.argv[2]);
 const {model:d}=await require('../electron/services/studioMedia').media(nativeGlb);
 const inspect=service.inspectAnimation,report=inspect(d);
 console.log(report);
 assert.equal(report.expressions,51);
 assert.equal(report.eyeBones.length,2);
 for(const pattern of [/jacket/i,/trousers/i,/hairline/i,/eye/i,/teeth/i])assert(report.parts.some(p=>pattern.test(p.name)&&p.textured));
 assert.throws(()=>inspect({...d,images:[]}),/textures/);
 assert.throws(()=>inspect({...d,nodes:d.nodes.map(n=>({...n,extras:null}))}),/neutral/);
 const bytes=Buffer.from(d.buffers[0].uri.split(',')[1],'base64');
 const read=id=>{
   const a=d.accessors[id],v=d.bufferViews[a.bufferView];
   const Type=({5126:Float32Array,5123:Uint16Array,5121:Uint8Array})[a.componentType];
   assert(!v.byteStride||v.byteStride===4*Type.BYTES_PER_ELEMENT);
   return new Type(bytes.buffer,bytes.byteOffset+(v.byteOffset||0)+(a.byteOffset||0),a.count*4);
 };
 for(const n of d.nodes.filter(n=>n.skin!=null)){
   for(const p of d.meshes[n.mesh].primitives){
    const w=read(p.attributes.WEIGHTS_0),j=read(p.attributes.JOINTS_0);
    for(let i=0;i<w.length;i+=4){
     let sum=0;
     for(let k=i;k<i+4;k++){assert(w[k]>=0&&j[k]<1185);sum+=w[k];}
     assert(Math.abs(sum-1)<.0001);
    }
   }
 }
 const create=async config=>(await graph.execute({node:{type:'humanoitCharacter',label:'QA',config},dir:root,review:async()=>({decision:'pass'})})).outputs.character;
 const a=await create({nativeGlb});
 const b=await create({portableGlb:a.filePath});
 assert(fs.readFileSync(nativeGlb).equals(fs.readFileSync(b.filePath)));
 const project=await studio({action:'create',name:'Fixture'});
 await studio({action:'update',projectId:project.id,revision:1,operations:[{op:'add',type:'skeleton',id:'actor',patch:{source:a.filePath,clip:-1,rig:a.studio.rig}}]});
 const saved=await studio({action:'open',projectId:project.id});
 const rig=saved.objects[0].rig;
 for(const key of ['jawOpen','eyeBlinkLeft','eyeLookInLeft','tongueOut'])assert(rig.faceControls[key]);
 const T=require('three'),skin=d.skins[0],a0=d.accessors[skin.inverseBindMatrices],view=d.bufferViews[a0.bufferView];
 const inverses=new Float32Array(bytes.buffer,bytes.byteOffset+(view.byteOffset||0)+(a0.byteOffset||0),16*a0.count);
 const parents=new Map();
 d.nodes.forEach((n,i)=>n.children?.forEach(c=>parents.set(c,i)));
 function world(i){
  const n=d.nodes[i],matrix=new T.Matrix4().compose(new T.Vector3(...(n.translation||[])),new T.Quaternion(...(n.rotation||[])),new T.Vector3(...(n.scale||[1,1,1])));
  return parents.has(i)?world(parents.get(i)).multiply(matrix):matrix;
 }
 const residual=Math.max(...skin.joints.map((id,i)=>Math.max(...world(id).multiply(new T.Matrix4().fromArray(inverses,16*i)).elements.map((x,j)=>Math.abs(x-(j%5===0?1:0))))));
 console.log('Maximum bind residual',residual);
 assert(residual<1e-4);
 rig.keys=[0,1].map(frame=>({frame,offset:[0,0,0],rotations:{[rig.map.leftForearm]:[30*frame,0,0]}}));
 rig.appearance={jawOpen:.5};
 await require('../electron/services/characterService').bake(d,{scene:saved,o:saved.objects[0],settings:{start:0,end:1}});
 assert(d.animations[0].channels.some(c=>c.target.node===rig.map.leftForearm&&c.target.path==='rotation'));
 assert(d.animations[0].channels.filter(c=>c.target.path==='weights').length>=3);
 assert(rig.map.leftForearm!=null&&rig.map.leftShin!=null&&rig.map.chest!=null&&Object.keys(rig.faceControls).length>0);
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.remove(root));
