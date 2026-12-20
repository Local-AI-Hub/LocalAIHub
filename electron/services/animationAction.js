const T=require('three');
const character=require('../shared/character.cjs');
const {frame,check}=require('../shared/performance.cjs');
const {world}=require('./characterService');

// Sample evaluated local motion only. The destination retains its placement, camera and reference.
async function sample(scene,o,rig,{start,end,smoothing=0,name='Motion polish'}){
  check(frame(start)&&frame(end)&&end>=start&&end-start<600,'Choose an action of 1 to 600 frames.');
  check(Number.isFinite(smoothing)&&smoothing>=0&&smoothing<=1,'Choose a smoothing amount from zero to one.');
  const {model}=await require('./studioMedia').media(o.source);
  const solver=character.create(T,model,rig.skin);
  solver.checkRig(rig);
  check((end-start+1)*solver.bones.length<=150000,'Choose a shorter action for this skeleton.');
  const keys=[],bones=new Set(),faces=new Set(),defaults=new Map();
  for(const node of model.nodes){
    const mesh=model.meshes?.[node.mesh];
    mesh?.extras?.targetNames?.forEach((n,i)=>defaults.set(n,node.weights?.[i]??mesh.weights?.[i]??0));
  }
  let translated=false;
  for(let f=start;f<=end;f++){
    if(f%16===0)await new Promise(resolve=>setImmediate(resolve));
    const {solvedPose:p,weights}=solver.solve(rig,f,o.curve,world(scene,o,f));
    Object.keys(p.rotations).forEach(id=>bones.add(id));
    Object.keys(weights).forEach(id=>faces.add(id));
    translated||=p.offset.some(Boolean);
    keys.push({frame:f,...p,weights});
  }
  check(bones.size||faces.size||translated,'Select a range with character motion or expressions.');
  const output=keys.map((k,i)=>{
    const a=keys[i-1]||k,b=keys[i+1]||k;
    const blend=i&&i<keys.length-1?smoothing:0;
    const mix=(x,y,z)=>blend?y+blend*((x+z)/2-y):y;
    const row={frame:k.frame,rotations:{}};
    if(translated)row.offset=k.offset.map((y,j)=>mix(a.offset[j],y,b.offset[j]));
    for(const id of bones){
      const angles=k.rotations[id]||[0,0,0];
      if(!blend){row.rotations[id]=angles;continue;}
      const quat=v=>new T.Quaternion().setFromEuler(new T.Euler(...(v.rotations[id]||[0,0,0]).map(T.MathUtils.degToRad)));
      const q=quat(k).slerp(quat(a).slerp(quat(b),.5),blend);
      row.rotations[id]=new T.Euler().setFromQuaternion(q).toArray().slice(0,3).map(T.MathUtils.radToDeg);
    }
    if(faces.size)row.weights=Object.fromEntries([...faces].map(id=>{
      const get=v=>Object.hasOwn(v.weights,id)?v.weights[id]:defaults.get(id);
      return [id,mix(get(a),get(k),get(b))];
    }));
    return row;
  });
  const plan={name,start,end,curve:'linear',keys:output,contacts:[]};
  check(JSON.stringify(plan).length<480000,'Use a shorter action to fit the Studio project.');
  return plan;
}
module.exports={sample};
