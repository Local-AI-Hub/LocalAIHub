const T=require('three');
const {create,boneRole}=require('../shared/character.cjs');
const {media}=require('./studioMedia');
const {world}=require('./characterService');
const {randomUUID}=require('crypto');
const {check}=require('../shared/performance.cjs');
const Q=a=>new T.Quaternion().fromArray(a);
const vec=a=>new T.Vector3(...a);
const round=x=>+x.toFixed(5);
const token=name=>name.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');
async function load(o){
  check(o&&['asset','skeleton'].includes(o.type)&&o.source,'Choose a skinned GLB or glTF character.');
  const {model}=await media(o.source);
  const solver=create(T,model,o.rig?.skin??0);
  const map={...o.rig?.map};
  for(const [role,id] of Object.entries(solver.suggested)){
    if(map[role]==null&&!Object.values(map).includes(id))map[role]=id;
  }
  const rest=solver.solve({},0,'linear').transforms;
  return {o,model,solver,rest,map,bones:solver.bones};
}
function match(source,target,override={}){
  check(override&&typeof override==='object'&&!Array.isArray(override),'Map source joint IDs to destination joints.');
  const entries=[],used=new Set(),unmatched=[];
  for(const id of Object.keys(override))check(source.bones.some(b=>String(b.id)===id),'Choose a listed source joint.');
  // Reserve explicit choices first so a manual override can displace a guess.
  const priority=b=>Object.hasOwn(override,b.id)?0:Object.values(source.map).includes(b.id)?1:2;
  for(const b of [...source.bones].sort((a,b)=>priority(a)-priority(b))){
    const manual=Object.hasOwn(override,b.id);
    const role=Object.keys(source.map).find(k=>source.map[k]===b.id);
    const byName=target.bones.filter(t=>token(t.name)===token(b.name));
    const id=manual?override[b.id]:source===target?b.id:target.map[role]??(byName.length===1?byName[0].id:null);
    if(id==null||(!manual&&used.has(id))){unmatched.push(b.name);continue;}
    const dest=target.bones.find(t=>t.id===id);
    check(dest,'Choose a listed target joint.');
    check(!used.has(id),'Two source bones map to '+dest.name+'. Skip one or select another target.');
    used.add(id);
    entries.push({from:b.id,to:id,source:b.name,target:dest.name,role});
  }
  return {entries,unmatched};
}
// MPFB standard rig. Explicit choices reserve targets before distribution.
function mpfb(source,bones,manual={}){
  check(manual&&typeof manual==='object'&&!Array.isArray(manual),'Supply a mapping object.');
  const names=new Map(bones.map(b=>[token(b.name),b.id]));
  const find=(...keys)=>keys.map(k=>names.get(k)).find(Boolean);
  const spine=['spine05','spine04','spine03','spine02','spine01'].map(k=>find(k)).filter(Boolean);
  const neck=['neck01','neck02','neck03'].map(k=>find(k)).filter(Boolean);
  const trunk=source.bones.filter(b=>/^(spine\d*|chest|upperchest)$/.test(token(b.name))||[source.map.spine,source.map.chest].includes(b.id))
    .sort((a,b)=>token(a.name).replace('chest','z').localeCompare(token(b.name).replace('chest','z')));
  const used=new Set(),entries=[],unmatched=[];
  for(const id of Object.keys(manual))check(source.bones.some(b=>String(b.id)===id),'Choose a listed source joint.');
  for(const b of [...source.bones].sort((a,b)=>Number(Object.hasOwn(manual,b.id))-Number(Object.hasOwn(manual,a.id)))){
    const role=Object.keys(source.map).find(k=>source.map[k]===b.id);
    const name=token(b.name),key=role?.toLowerCase()||name;
    const override=Object.hasOwn(manual,b.id);
    let ids=[];
    if(override){
      const id=manual[b.id];
      check(id==null||bones.some(t=>t.id===id)&&!used.has(id),'Select a unique listed target bone.');
      if(id!=null)ids=[id];
    }else if(trunk.includes(b))ids=spine.filter((_,i)=>Math.floor(i*trunk.length/spine.length)===trunk.indexOf(b));
    else if(key==='hips')ids=[find('hips','pelvis','root')];
    else if(key==='neck'&&neck.length)ids=neck;
    else if(/^(left|right)/.test(key)){
      const side=key[0],part=key.replace(/^(left|right)(hand(?=.{3,}1$|.{3,}2$|.{3,}3$))?/,'');
      const finger=/^(thumb|index|middle|ring|pinky|little)([123])$/.exec(part);
      const chain={arm:'upperarm',forearm:'lowerarm',thigh:'upperleg',shin:'lowerleg'}[part];
      if(finger){
        const digit=({thumb:1,index:2,middle:3,ring:4,pinky:5,little:5})[finger[1]];
        ids=[find('finger'+digit+'0'+finger[2]+side,'finger'+digit+finger[2]+side)];
      }else if(part==='hand')ids=[find('wrist'+side,'hand'+side)];
      else if(chain)ids=[find(chain+'01'+side,chain+side),find(chain+'02'+side)];
      else ids=[find(({shoulder:'clavicle',toebase:'toe1-1',toe:'toe1-1'}[part]||part).replace('-','')+side,'toe'+(part.startsWith('toe')?side:'!'))];
    }
    if(!override&&!ids.some(Boolean))ids=[find(name)];
    ids=ids.filter(id=>id&&!used.has(id));
    if(!ids.length)unmatched.push(b.name);
    for(const id of ids){
      used.add(id);
      entries.push({from:b.id,to:id,source:b.name,target:id,role,weight:1/ids.length,...(ids.length===2&&/Arm|Forearm|Thigh|Shin/.test(role)?{twist:ids.indexOf(id)===0?'base':'segment'}:{}),confidence:override?'manual':token(id)===name?'exact':'preset'});
    }
  }
  return {entries,unmatched,unmappedTargets:bones.filter(b=>!used.has(b.id)).map(b=>b.name),preset:'mpfb'};
}
// Read only animation buffers already checked and inlined by Studio media.
function clipReader(src,index){
  const {model,rest,map}=src,clip=model.animations?.[index];
  check(Number.isInteger(index)&&index>=0&&clip,'Choose an embedded animation clip.');
  const buffers=new Map();
  function values(id,width){
    const a=model.accessors?.[id],v=model.bufferViews?.[a?.bufferView],uri=model.buffers?.[v?.buffer]?.uri;
    check(a&&!a.sparse&&a.componentType===5126&&a.type===({1:'SCALAR',3:'VEC3',4:'VEC4'})[width]&&
      Number.isSafeInteger(a.count)&&a.count>0&&a.count<=1000000&&uri?.startsWith('data:'),'Use dense floating-point glTF animation channels.');
    if(!buffers.has(v.buffer))buffers.set(v.buffer,Buffer.from(uri.slice(uri.indexOf(',')+1),'base64'));
    const buf=buffers.get(v.buffer),stride=v.byteStride??width*4,base=(v.byteOffset??0)+(a.byteOffset??0);
    check(Number.isSafeInteger(base)&&base>=0&&Number.isSafeInteger(stride)&&stride>=width*4&&base+(a.count-1)*stride+width*4<=buf.length,'Check the animation buffer bounds.');
    return {n:a.count,get:i=>Array.from({length:width},(_,j)=>buf.readFloatLE(base+i*stride+j*4))};
  }
  const channels=[],ignored=new Set();
  let duration=0;
  check(Array.isArray(clip.channels)&&Array.isArray(clip.samplers),'Check the animation clip channels.');
  const seen=new Set();
  for(const {target,sampler} of clip.channels){
    check(target&&clip.samplers[sampler],'Check the animation target and sampler.');
    const id=target.node,rotation=target.path==='rotation';
    if(!rest[id]||!rotation&&!(target.path==='translation'&&id===map.hips)){ignored.add(target.path);continue;}
    const key=id+':'+target.path;
    check(!seen.has(key),'Remove duplicate animation channels for this joint.');
    seen.add(key);
    const s=clip.samplers[sampler],times=values(s.input,1),data=values(s.output,rotation?4:3);
    const mode=s.interpolation||'LINEAR',cubic=mode==='CUBICSPLINE';
    check(['STEP','LINEAR','CUBICSPLINE'].includes(mode)&&data.n===times.n*(cubic?3:1),'Check the animation interpolation and sample count.');
    duration=Math.max(duration,times.get(times.n-1)[0]);
    channels.push(t=>{
      let a=0,b=times.n-1;
      while(a<b){const mid=Math.ceil((a+b)/2);if(times.get(mid)[0]<=t)a=mid;else b=mid-1;}
      b=Math.min(a+1,times.n-1);
      const dt=times.get(b)[0]-times.get(a)[0],u=dt&&mode!=='STEP'?T.MathUtils.clamp((t-times.get(a)[0])/dt,0,1):0;
      let value;
      if(cubic){
        const x=data.get(3*a+1),y=data.get(3*b+1),m=data.get(3*a+2),n=data.get(3*b);
        value=x.map((v,j)=>v*(1-u)**2*(1+2*u)+y[j]*u*u*(3-2*u)+dt*u*(1-u)*((1-u)*m[j]-u*n[j]));
      }else value=rotation?Q(data.get(a)).slerp(Q(data.get(b)),u).toArray():vec(data.get(a)).lerp(vec(data.get(b)),u).toArray();
      check(value.every(Number.isFinite)&&(!rotation||Math.hypot(...value)>1e-8),'Check the animation for invalid joint coordinates.');
      const base=rest[id];
      return rotation?[id,Q(base.rotation).invert().multiply(Q(value).normalize())]:
        [null,vec(value).sub(vec(base.translation)).applyQuaternion(Q(base.orientation).multiply(Q(base.rotation).invert()))];
    });
  }
  check(channels.length&&channels.length<=src.bones.length+1&&Number.isFinite(duration),'This clip has no supported joint rotations or mapped hip motion.');
  return {duration,ignored:[...ignored],read(t){
    const rotations={},offset=new T.Vector3();
    for(const fn of channels){const [id,v]=fn(t);if(id===null)offset.copy(v);else rotations[id]=v;}
    return {rotations,offset};
  }};
}
async function motion(scene,src,args){
  const {o,solver}=src;
  const clip=args.clip??o.clip??-1;
  const reader=clip===-1?null:clipReader(src,clip);
  if(!reader)solver.checkRig(o.rig||{});
  const start=args.start??0,end=args.end??(reader?Math.ceil(reader.duration*scene.fps-1e-4):start);
  check([start,end].every(f=>Number.isInteger(f)&&f>=0&&f<100000)&&end>=start&&end-start<6000&&
    (end-start+1)*src.bones.length<=500000,'Choose at most 6,000 frames and 500,000 joint samples.');
  const frames=[];
  for(let f=start;f<=end;f++){
    if((f-start)%32===0)await new Promise(resolve=>setImmediate(resolve));
    let pose;
    if(reader)pose=reader.read(Math.fround(f/scene.fps));
    else{
      const p=solver.solve(o.rig||{},f,o.curve,world(scene,o,f)).solvedPose;
      pose={offset:vec(p.offset),rotations:Object.fromEntries(Object.entries(p.rotations).map(([id,v])=>
        [id,new T.Quaternion().setFromEuler(new T.Euler(...v.map(T.MathUtils.degToRad)))]))};
    }
    const rotations={};
    for(const [id,q] of Object.entries(pose.rotations)){
      const basis=Q(src.rest[id].orientation);
      if(Math.abs(q.w)<1-1e-12)rotations[id]=basis.clone().multiply(q).multiply(basis.invert()).toArray();
    }
    frames.push({offset:pose.offset.toArray(),rotations});
  }
  return {frames,fps:scene.fps,ignored:reader?.ignored||[]};
}
function clips(src,fps){
  const animations=src.model.animations||[];
  return {
    clips:animations.map((a,i)=>a.name||'Clip '+(i+1)),
    clipEnds:animations.map(a=>Math.max(0,Math.ceil(fps*a.samplers.reduce((v,s)=>
      Math.max(v,src.model.accessors?.[s.input]?.max?.[0]||0),0)-1e-4)))
  };
}
async function transfer(scene,args,studio){
  const src=await load(scene.objects.find(o=>o.id===args.sourceId));
  const dst=args.objectId===args.sourceId?src:await load(scene.objects.find(o=>o.id===args.objectId));
  const mapping=match(src,dst,args.mapping);
  if(args.action==='mapMotion')return {...mapping,sourceBones:src.bones,targetBones:dst.bones,
    ...clips(src,scene.fps)};
  check(mapping.entries.length,'Map at least one joint before applying motion.');
  const {frames,ignored}=await motion(scene,src,args);
  const start=args.at??0,end=start+frames.length-1;
  const gain=args.rootScale??1;
  check(Number.isInteger(start)&&start>=0&&end<100000&&Number.isFinite(gain)&&gain>=0&&gain<=100,'Check the destination frame and root motion scale.');
  const prior={},active=mapping.entries.filter(m=>frames.some(f=>f.rotations[m.from]));
  const hips=mapping.entries.find(m=>m.from===src.map.hips)?.to;
  const keys=frames.map((f,i)=>{
    const rotations={};
    for(const {from,to} of active){
      const q=Q(dst.rest[to].orientation);
      const local=q.clone().invert().multiply(Q(f.rotations[from]||[0,0,0,1])).multiply(q);
      const angles=new T.Euler().setFromQuaternion(local).toArray().slice(0,3).map((v,j)=>{
        const deg=T.MathUtils.radToDeg(v);
        return round(deg+360*Math.round(((prior[to]?.[j]??deg)-deg)/360));
      });
      prior[to]=rotations[to]=angles;
    }
    return {frame:start+i,rotations,offset:f.offset.map(v=>round(hips==null?0:v*gain))};
  });
  check(active.length||keys.some(k=>k.offset.some(Boolean)),'No motion reaches the mapped joints in this range.');
  const rig={...(dst.o.rig||{skin:0,map:dst.solver.suggested})};
  if(keys.some(k=>k.offset.some(Boolean))){
    check(rig.map?.hips==null||rig.map.hips===hips,'Map the moving hips to the destination hip joint or set hip travel scale to zero.');
    rig.map={...rig.map,hips};
  }
  const layer={id:randomUUID(),includeOffset:keys.some(k=>k.offset.some(Boolean)),name:args.name||'Transferred motion',enabled:true,mode:'replace',weight:1,start,end,fadeIn:0,fadeOut:0,keys};
  const p=await studio({action:'update',projectId:scene.id,revision:scene.revision,operations:[{op:'edit',id:dst.o.id,
    patch:{clip:-1,rig:{...rig,layers:[...(rig.layers||[]),layer]}}}]});
  return {revision:p.revision,projectId:p.id,layerId:layer.id,start,end,animated:active.length,ignored,unmatched:mapping.unmatched};
}
async function blenderJob(scene,args,jobs,app){
  const sel=jobs.status().selection;
  const shot=sel?.scenes.find(v=>v.name===args.scene);
  const arm=shot?.armatures.find(a=>a.name===args.armature);
  check(app&&sel&&sel.id===args.selectionId&&arm&&!arm.truncated,'Inspect Blender again and choose a rig of up to 512 bones.');
  const extracting=args.action==='extractRig';
  const start=extracting?(args.start??shot.start):(args.at??shot.start);
  const end=extracting?(args.end??shot.end):start;
  check([start,end].every(n=>Number.isInteger(n)&&Math.abs(n)<=1048574)&&end>=start&&end-start<6000,'Choose a range of up to 6,000 frames.');
  const settings={scene:shot.name,armature:arm.name,start,end,format:extracting?'glb':'blend'};
  const request={settings,selectionId:sel.id,character:{}};
  if(extracting)return jobs.start(app,request);
  const src=await load(scene.objects.find(o=>o.id===args.sourceId));
  const bones=arm.bones.map(b=>({id:b.name,name:b.name}));
  const map={};
  for(const b of bones){
    const role=boneRole(b.name);
    if(role)map[role]=Object.hasOwn(map,role)?null:b.id;
  }
  const preset=args.preset??(bones.some(b=>token(b.name)==='spine05')&&bones.some(b=>token(b.name)==='spine01')?'mpfb':'standard');
  check(['mpfb','standard'].includes(preset),'Choose mpfb or standard mapping.');
  const result=preset==='mpfb'?mpfb(src,bones,args.mapping):match(src,{bones,map},args.mapping);
  const {entries}=result;
  if(args.action==='mapBlender')return {...result,sourceBones:src.bones,targetBones:bones,...clips(src,scene.fps)};
  const {frames,fps}=await motion(scene,src,args);
  const active=[...new Set(entries.filter(e=>frames.some(f=>f.rotations[e.from])).map(e=>String(e.from)))];
  const gain=args.rootScale??1;
  check(Number.isFinite(gain)&&gain>=0&&gain<=100,'Choose root scale from 0 to 100.');
  for(const frame of frames)frame.offset=frame.offset.map(x=>x*gain);
  const translate=entries.some(e=>e.from===src.map.hips)&&frames.some(f=>f.offset.some(Boolean));
  check(active.length||translate,'Map at least one moving joint.');
  check(start+(frames.length-1)*shot.fps/fps<=1048574,'Choose an earlier Blender start frame.');
  request.character={relative:args.rootMode==="relative",entries,active,hips:String(src.map.hips),translate,frames,fps};
  return jobs.start(app,request);
}
module.exports={mpfb,transfer,load,motion,match,blenderJob};
