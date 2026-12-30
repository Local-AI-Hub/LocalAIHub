const {visibleObjects}=require('../shared/studio.cjs');
const fs=require('fs-extra'),path=require('path'),T=require('three');
const {randomUUID}=require('crypto');
const {promisify}=require('util');
const {world}=require('./characterService');
const {check,number}=require('../shared/stage.cjs');
const safe=require('./pathSafetyService').assertNoReparsePointTraversal;
let running=false;
function clothModel(data,start,fps,color){
 const chunks=[],bufferViews=[],accessors=[];
 let length=0;
 function add(values,type='VEC3',indices=false){
  const array=indices?Uint32Array.from(values):Float32Array.from(values);
  const bytes=Buffer.from(array.buffer),size=type==='SCALAR'?1:3;
  chunks.push(bytes);
  const bufferView=bufferViews.push({buffer:0,byteOffset:length,byteLength:bytes.length})-1;
  length+=bytes.length;
  const min=Array(size).fill(Infinity),max=Array(size).fill(-Infinity);
  array.forEach((v,i)=>{const j=i%size;min[j]=Math.min(v,min[j]);max[j]=Math.max(v,max[j]);});
  return accessors.push({bufferView,type,componentType:indices?5125:5126,count:array.length/size,min,max})-1;
 }
 const frames=data.frames.map(points=>{
  const out=[];
  for(let i=0;i<points.length;i+=3){
   check(points.slice(i,i+3).every(v=>Number.isFinite(v)&&Math.abs(v)<1e5),'Cloth moved too far. Reduce speed or increase solver steps.');
   out.push(points[i],points[i+2],-points[i+1]);
  }
  return out;
 });
 const attributes={POSITION:add(frames[0])},indices=add(data.indices,'SCALAR',true);
 const targets=frames.slice(1).map(f=>({POSITION:add(f.map((v,i)=>v-frames[0][i]))}));
 const input=add(frames.map((_,i)=>(i+start)/fps),'SCALAR'),output=add(frames.flatMap((_,i)=>targets.map((t,j)=>+(i===j+1))),'SCALAR');
 const baseColorFactor=new T.Color(color).toArray().concat(1);
 return {asset:{version:'2.0'},extras:{studioCloth:true},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:'Cloth'}],
  materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor,metallicFactor:0,roughnessFactor:.85}}],
  meshes:[{primitives:[{attributes,indices,targets,material:0}],weights:targets.map(()=>0)}],
  animations:[{name:'Drape',channels:[{sampler:0,target:{node:0,path:'weights'}}],samplers:[{input,output,interpolation:'LINEAR'}]}],
  buffers:[{byteLength:length,uri:'data:application/octet-stream;base64,'+Buffer.concat(chunks).toString('base64')}],bufferViews,accessors};
}
async function simulate(scene,p,save,ctx,jobs,app,paths){
 check(app?.exe,'Link Blender before simulating.');
 check(!running&&!jobs?.busy()&&!require('./studioGeneration').busy(),'Wait for the current Blender job to finish.');
 const cloth=p.task==='cloth',start=number(p.start??0,0,100000,true),end=number(p.end,start+1,Math.min(start+(cloth?119:599),100000),true);
 const ids=p.ids??[p.id];
 check(Array.isArray(ids)&&ids.length&&ids.length<=32&&new Set(ids).size===ids.length,'Choose 1 to 32 distinct bodies.');
 const objects=ids.map(ctx.get);
 check(objects.every(o=>o&&!o.parent&&!o.layers?.length&&(!o.links?.length||!cloth&&o.links.at(-1).end===start-1&&o.links.at(-1).hold)&&(cloth?o.type==='plane'&&!o.landscape:['sphere','box','cylinder'].includes(o.type))),'Select top-level primitives without layers. To drop a held object, start one frame after the attachment ends. Cloth needs a free plane.');
 check(!cloth||objects.length===1,'Simulate one cloth plane at a time.');
 check(p.colliders===undefined||Array.isArray(p.colliders)&&p.colliders.every(i=>ctx.get(i)&&!ids.includes(i)),'Select existing, separate colliders.');
 const passive=visibleObjects(scene).filter(o=>!ids.includes(o.id)&&o.visible&&['sphere','box','cylinder','plane'].includes(o.type)&&(!p.colliders||p.colliders.includes(o.id)));
 check(passive.length<=100,'Choose at most 100 collision objects.');
 const job={task:p.task,count:end-start+1,fps:scene.fps,gravity:number(p.gravity??9.81,0,50),quality:number(p.quality??8,2,32,true),mass:number(p.mass??(cloth ? .25 : 1),.001,10000),
  bounce:number(p.bounce??.2,0,1),friction:number(p.friction??.55,0,1),bodies:[]};
 if(!cloth&&p.joint){
  const {type,pivot,axis='z',low=-90,high=90}=p.joint;
  check(ids.length===2&&['HINGE','FIXED','POINT'].includes(type)&&['x','y','z'].includes(axis)&&Array.isArray(pivot)&&pivot.length===3&&pivot.every(Number.isFinite),'Choose two bodies, a joint, axis and world pivot.');
  job.joint={type,pivot,axis:['x','y','z'].map(k=>+(axis===k)),low:number(low,-180,180),high:number(high,low,180)};
 }
 for(const o of [...objects,...passive]){
  const dynamic=ids.includes(o.id),sheet=dynamic&&cloth;
  const matrix=world(scene,o,start),size=new T.Vector3().setFromMatrixScale(matrix);
  if(o.type==='plane'&&!o.landscape){size.x*=4;size.y*=4;size.z=sheet?1:.02;}
  const poses=[];
  for(let f=start;f<=(dynamic&&!sheet?start:end);f++){
   const m=world(scene,o,f),v=new T.Vector3().setFromMatrixPosition(m);
   const q=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(m));
   if(o.type==='plane'&&!sheet&&!o.landscape)v.add(new T.Vector3(0,0,-.01).applyQuaternion(q));
   poses.push([v.toArray(),q.toArray()]);
  }
  if(poses.every(a=>JSON.stringify(a)===JSON.stringify(poses[0])))poses.length=1;
  const body={id:o.id,dynamic,landscape:o.landscape,type:o.type,poses,size:size.toArray(),mass:number(p.masses?.[o.id]??job.mass,.001,10000)};
  if(sheet){
   job.sheet=body;job.grid=number(p.grid??12,4,28,true);job.pin=p.pin??'none';
   check(['none','edge','corners'].includes(job.pin),'Choose an edge, corners or free cloth.');
   job.self=p.self!==false;job.bending=number(p.bending??.4,0,100);
  }else job.bodies.push(body);
 }
 if(p.floor!==undefined&&p.floor!==null)job.bodies.push({type:'box',dynamic:false,size:[200,200,.2],mass:1,poses:[[[0,0,number(p.floor,-1000,1000)-.1],[0,0,0,1]]]});
 const helper=path.join(process.resourcesPath&&require('electron').app?.isPackaged?path.join(process.resourcesPath,'helpers'):path.join(__dirname,'../helpers'),'studio_dynamics.py');
 running=true;
 let tmp;
 try{
  await fs.ensureDir(paths.tempRoot);
  tmp=await fs.mkdtemp(path.join(paths.tempRoot,'physics-'));
  await fs.writeJson(path.join(tmp,'input.json'),job);
  try{const resources=require('./workerResources');
   await resources.shared.schedule({exclusive:true},()=>require('util').promisify(require('child_process').execFile)(app.exe,resources.args(['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P',helper,'--',tmp]),{env:resources.env(),windowsHide:true,timeout:210000,maxBuffer:8*1024*1024}));}
  catch(e){throw Error(e.killed?'Simulation took too long. Reduce frames or subdivisions.':'Blender could not simulate these objects. Check collider sizes and initial overlaps.');}
  const data=await fs.readJson(path.join(tmp,'result.json'));
  if(cloth){
   const o=objects[0],id=randomUUID(),dir=path.join(paths.runtimesRoot,'pipeline-runs','studio-'+id,'outputs');
   await safe(paths.runtimesRoot,dir);await fs.ensureDir(dir);
   const source=path.join(dir,'Cloth.gltf');
   await fs.writeJson(source,clothModel(data,start,scene.fps,o.color));
   await require('./studioMedia').media(source);
   return {...await save([{op:'edit',id:o.id,patch:{visible:false}},{op:'add',id,type:'asset',patch:{name:'Simulated cloth',source,clip:0}}]),source};
  }
  const operations=objects.map(o=>{
   const tracks=structuredClone(o.tracks);
   for(const key of ['position','rotation']){
    const keys=(tracks[key]||[]).filter(([f])=>f<start||f>end);
    if(start>0&&!keys.some(([t])=>t===start-1)){
     const base=require('../shared/animation.cjs').evaluate({...o,constraintFrames:undefined},start-1);
     keys.push([start-1,base[key],'hold']);
    }
    let last;
    for(const [i,[pos,q]] of data[o.id].entries()){
     const rot=new T.Euler().setFromQuaternion(new T.Quaternion(q[1],q[2],q[3],q[0])).toArray().slice(0,3).map(T.MathUtils.radToDeg);
     if(last)rot.forEach((a,j)=>rot[j]+=360*Math.round((last[j]-a)/360));
     keys.push([start+i,key==='position'?pos:rot,'linear']);last=rot;
    }
    tracks[key]=keys.sort((a,b)=>a[0]-b[0]);
   }
   const patch={tracks};
   if(o.links?.length){
    patch.links=structuredClone(o.links);

    patch.links.at(-1).hold=false;
   }
   return {op:'edit',id:o.id,patch};
  });
  return {...await save(operations),frames:job.count,bodies:objects.length};
 }finally{running=false;if(tmp)await fs.remove(tmp);}
}
module.exports={simulate,busy:()=>running};
