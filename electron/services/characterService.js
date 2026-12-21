const T=require('three');
const character=require('../shared/character.cjs');
const {evaluate}=require('../shared/studio.cjs');
function world(scene,o,f){
  const m=new T.Matrix4();
  while(o){
    const v=evaluate(o,f);
    const q=new T.Quaternion().setFromEuler(new T.Euler(...v.rotation.map(T.MathUtils.degToRad)));
    m.premultiply(new T.Matrix4().compose(new T.Vector3(...v.position),q,new T.Vector3(...v.scale)));
    o=scene.objects.find(item=>item.id===o.parent);
  }
  return m;
}
async function inspectFrames(scene,id,frames,skin){
  const o=scene.objects.find(n=>n.id===id);
  if(!o||!['skeleton','asset'].includes(o.type)||!frames.every(frame=>Number.isInteger(frame)&&frame>=0&&frame<=100000))throw Error('Choose a character and valid frame.');
  const {model}=await require('./studioMedia').media(o.source);
  const index=skin??o.rig?.skin??0;
  const solver=character.create(T,model,index);
  const rig=index===(o.rig?.skin??0)?o.rig||{}:{};
  solver.checkRig(rig);
  const skins=model.skins.map((s,i)=>s.name||'Skin '+(i+1));
  return frames.map(frame=>({skin:index,skins,expressions:solver.expressions,bones:solver.bones,suggested:solver.suggested,
    ...solver.solve(rig,frame,o.curve,world(scene,o,frame))}));
}
async function inspect(scene,id,frame=0,skin){
  return (await inspectFrames(scene,id,[frame],skin))[0];
}
// Add a temporary glTF animation. The user's source and embedded clips stay unchanged.
async function bake(doc,{scene,o,settings,signal}){
  const {start,end}=settings,solver=character.create(T,doc,o.rig.skin);
  solver.checkRig(o.rig);
  const count=end-start+1;
  if(count*solver.bones.length>1000000)throw Error('Render a shorter range for this character.');
  const animation={name:'Studio pose',channels:[],samplers:[]};
  const used=new Set((o.rig.directions||[]).filter(d=>d.enabled).flatMap(d=>d.keys.flatMap(k=>Object.keys(k.weights||{}))));
  for(const name of Object.keys(o.rig.appearance||{}))used.add(name);
  const faces=[];
  doc.nodes.forEach((node,id)=>{
    const mesh=doc.meshes?.[node.mesh],names=mesh?.extras?.targetNames;
    if(!names?.some(n=>used.has(n)))return;
    if(names.length!==mesh.primitives[0].targets?.length)throw Error('Check the expression names in the model.');
    faces.push({id,node,names,base:node.weights||mesh.weights||[],values:[]});
  });
  if(count*faces.reduce((s,f)=>s+f.names.length,0)>2000000)throw Error('Render fewer expression frames.');
  const sampled=require('../shared/performance.cjs').compile(o.rig);
  const times=[],tracks=solver.bones.map(({id})=>({id,rotation:[],translation:[]}));
  for(let f=start;f<=end;f++){
    if((f-start)%16===0){
      await new Promise(resolve=>setImmediate(resolve));
      signal?.throwIfAborted();
    }
    const {transforms,weights}=solver.solve(sampled,f,o.curve,world(scene,o,f));
    for(const face of faces)face.names.forEach((n,i)=>face.values.push(Object.hasOwn(weights,n)?weights[n]:face.base[i]??0));
    times.push((settings.relativeTime?f-start:f)/scene.fps);
    for(const row of tracks){
      const {rotation,translation}=transforms[row.id];
      const prev=row.rotation.slice(-4);
      const flip=prev.reduce((s,v,i)=>s+v*rotation[i],0)<0;
      row.rotation.push(...rotation.map(v=>flip?-v:v));
      row.translation.push(...translation);
    }
  }
  const chunks=[];
  let length=0;
  function accessor(values,type,extra={}){
    const bytes=Buffer.from(Float32Array.from(values).buffer);
    chunks.push(bytes);
    const bufferView=doc.bufferViews.push({buffer:doc.buffers.length,byteOffset:length,byteLength:bytes.length})-1;
    length+=bytes.length;
    return doc.accessors.push({bufferView,componentType:5126,count:type==='SCALAR'?values.length:count,type,...extra})-1;
  }
  const input=accessor(times,'SCALAR',{min:[times[0]],max:[times.at(-1)]});
  for(const row of tracks){
    const node=doc.nodes[row.id];
    if(node.matrix){
      const scale=new T.Vector3();
      new T.Matrix4().fromArray(node.matrix).decompose(new T.Vector3(),new T.Quaternion(),scale);
      node.scale=scale.toArray();delete node.matrix;
    }
    node.rotation=row.rotation.slice(0,4);node.translation=row.translation.slice(0,3);
    for(const [path,size] of [['rotation',4],['translation',3]]){
      if(!row[path].some((v,i)=>Math.abs(v-row[path][i%size])>1e-7))continue;
      const output=accessor(row[path],'VEC'+size);
      const sampler=animation.samplers.push({input,output,interpolation:'LINEAR'})-1;
      animation.channels.push({sampler,target:{node:row.id,path}});
    }
  }
  for(const {node,id,names,values} of faces){
    node.weights=values.slice(0,names.length);
    const output=accessor(values,'SCALAR');
    const sampler=animation.samplers.push({input,output,interpolation:'LINEAR'})-1;
    animation.channels.push({sampler,target:{node:id,path:'weights'}});
  }
  doc.buffers.push({byteLength:length,uri:'data:application/octet-stream;base64,'+Buffer.concat(chunks).toString('base64')});
  if(animation.channels.length)doc.animations=[animation];
  else delete doc.animations;
}
module.exports={inspect,inspectFrames,bake,world};
