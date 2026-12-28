const animation=require('./animation.cjs');
const types=['box','sphere','cylinder','plane','group','camera','asset','skeleton','layer'];
const channels=['position','rotation','scale'];
const allowed=['finishes','landscape','links','lamp','aim','surface','layers','rig','texture','material','clip','curve','focus','aperture','opacity','name','parent','visible','color','source','fov','tracks',...channels];
function check(ok,message='Check the scene values and try again.'){
  if(!ok)throw Error(message);
}
function title(value){
  check(typeof value==='string' && value.trim() && value.length<=120,'Use a name of 1 to 120 characters.');
  return value.trim();
}
function vector(v,key){
  check(Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=100000&&(key!=='scale'||x>=.001)),'Use three finite coordinates and positive scales.');
}
function validate(scene){
  check(JSON.stringify(scene).length<=8000000,'Use a scene smaller than eight million characters.');
  title(scene.name);
  require('./performance.cjs').reference(scene.reference);
  scene.light??='studio';
  scene.background??='#18222d';
  check(['studio','sunset','soft','night'].includes(scene.light)&&typeof scene.background==='string'&&/^#[a-f0-9]{6}$/i.test(scene.background),'Choose a lighting preset and background color.');
  check(scene.objects.length<=1000,'Use up to 1000 scene objects.');
  const map=new Map(scene.objects.map(o=>[o.id,o]));
  check(map.size===scene.objects.length,'Object IDs must be unique.');
  check(scene.camera===null||map.get(scene.camera)?.type==='camera','Select a scene camera.');
  check(Number.isInteger(scene.fps)&&scene.fps>=1&&scene.fps<=120,'Use 1 to 120 frames per second.');
  for(const o of scene.objects){
    check(types.includes(o.type)&&typeof o.id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(o.id));
    title(o.name);
    if(o.rig!=null){
      check(['asset','skeleton'].includes(o.type)&&o.source&&/\.gl(tf|b)$/i.test(o.source)&&Number.isInteger(o.rig.skin)&&o.rig.skin>=0,'Choose a model and skin before posing.');
      require('./character.cjs').validate(o.rig);
      for(const d of o.rig.directions||[]){
        if(d.sharedWith==null)continue;
        const partner=map.get(d.sharedWith);
        const pair=partner?.rig?.directions?.find(p=>p.id===d.id&&p.sharedWith===o.id);
        check(partner!==o&&pair&&pair.enabled===d.enabled&&pair.start===d.start&&pair.end===d.end&&
          (o.clip??-1)===-1&&(partner.clip??-1)===-1,
          'Edit or remove both sides in Shared contacts before changing either character.');
      }
    }
    o.texture??='';o.clip??=-1;o.curve??='linear';o.focus??=5;o.aperture??=0;o.opacity??=1;
    check(['linear','smooth','hold'].includes(o.curve)&&Number.isInteger(o.clip)&&o.clip>=-1&&o.clip<=999);
    check([o.focus,o.aperture,o.opacity].every(Number.isFinite)&&o.focus>=.01&&o.focus<=10000&&o.aperture>=0&&o.aperture<=128&&o.opacity>=0&&o.opacity<=1);
    check(typeof o.texture==='string'&&o.texture.length<=2048&&(!o.texture||/\.(png|jpe?g|webp)$/i.test(o.texture)),'Choose PNG, JPEG or WebP.');
    if(o.material!=null){
      check(Object.keys(o.material).every(k=>['metalness','roughness'].includes(k))&&[o.material.metalness,o.material.roughness].every(v=>Number.isFinite(v)&&v>=0&&v<=1),'Use material values from zero to one.');
    }
    check(typeof o.visible==='boolean'&&/^#[a-f0-9]{6}$/i.test(o.color)&&typeof o.color==='string');
    check(Number.isFinite(o.fov)&&o.fov>=5&&o.fov<=150,'Camera field of view must be 5 to 150 degrees.');
    check(typeof o.source==='string'&&!o.source.includes('\0')&&o.source.length<=2048&&(!o.source||(o.type==='layer'?/\.(png|jpe?g|webp)$/i.test(o.source):['asset','skeleton'].includes(o.type)&&/\.(glb|gltf|blend)$/i.test(o.source))),'Reference a GLB, glTF or Blender file.');
    let node=o;
    for(let depth=0;node.parent!==null;depth++){
      node=map.get(node.parent);
      check(depth<24&&node?.type==='group'&&node!==o,'Parent must be a group without a cycle, up to 24 levels.');
    }
    channels.forEach(k=>vector(o[k],k));
    validateTracks(o);
    animation.layers(o.layers,validateTracks);
  }
  require('./stage.cjs').stage(scene,map);
  require('./interactions.cjs').order(scene);
  return scene;
}
function validateTracks(o){
    check(o.tracks&&typeof o.tracks==='object'&&!Array.isArray(o.tracks));
    for(const [k,keys] of Object.entries(o.tracks)){
      check(channels.includes(k)&&Array.isArray(keys));
      check(keys.length<=10000,`Each ${k} track can have up to 10,000 keyframes. Remove extra keys or split the animation across layers.`);
      let last=-1;
      for(const pair of keys){
        check(Array.isArray(pair)&&(pair.length===2||pair.length===3)&&Number.isInteger(pair[0])&&pair[0]>last&&pair[0]<=100000,'Order keys by increasing frame.');
        animation.curve(pair[2]);vector(pair[1],k); last=pair[0];
      }
    }
}
const {evaluate}=animation;
function apply(before,operations){
  check(Array.isArray(operations)&&operations.length>0&&operations.length<=100);
  const s=structuredClone(before);
  for(const {op,id,type,patch={}} of operations){
    check(patch&&typeof patch==='object'&&!Array.isArray(patch),'Supply a property patch.');
    if(op==='scene'){
      check(Object.keys(patch).every(k=>['stage','name','camera','fps','light','background','reference'].includes(k)));
      if(patch.camera&&!patch.stage&&s.stage?.shots?.[0]?.[0]===0)s.stage.shots[0]=[0,patch.camera];
      Object.assign(s,patch); continue;
    }
    let o=s.objects.find(item=>item.id===id);
    if(op==='add'){
      check(!o&&types.includes(type),'Choose a new ID and a supported object type.');
      o={id,type,name:type,parent:null,position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],visible:true,color:'#72b9c6',fov:48,source:'',tracks:{}};
      s.objects.push(o);
    }else{
      check(o,'Select an existing object.');
      if(op==='animate'){animation.edit(o,patch);continue;}
      if(op==='remove'){
        check(!s.objects.some(v=>v.parent===id),'Move children out of this group first.');
        s.objects.splice(s.objects.indexOf(o),1);
        if(s.stage?.shots)s.stage.shots=s.stage.shots.filter(([,camera])=>camera!==id);
        if(s.camera===id)s.camera=s.stage?.shots?.[0]?.[1]??null;
        for(const item of s.objects)if(item.aim?.target===id)delete item.aim;
        continue;
      }
      check(op==='edit','Choose add, edit, remove or scene.');
    }
    check(Object.keys(patch).every(k=>allowed.includes(k)),'Unknown object property.');
    if(typeof patch.source==='string'&&/\.blend$/i.test(patch.source))
      throw Error('Use Blender inspection or rig extraction for .blend files. Add a GLB or glTF model to the scene.');
    Object.assign(o,patch);
  }

  return validate(s);
}
function visibleObjects(scene){
  const objects=new Map(scene.objects.map(o=>[o.id,o]));
  return scene.objects.filter(o=>{
    for(let at=o;at;at=objects.get(at.parent))if(!at.visible)return false;
    return true;
  });
}
// Studio and Blender compose rotations in intrinsic XYZ order. Build a
// Z-up view first, then decompose into the same order used by both renderers.
function threeQuarter(scene,frame,T){
  const nodes=new Map(),bounds=new T.Box3();
  for(const raw of visibleObjects(scene)){
    const o=evaluate(raw,frame),node=new T.Object3D();
    node.position.fromArray(o.position);
    node.rotation.set(...o.rotation.map(T.MathUtils.degToRad));
    node.scale.fromArray(o.scale);
    nodes.set(o.id,node);
  }
  for(const o of scene.objects)if(nodes.has(o.id))nodes.get(o.parent)?.add(nodes.get(o.id));
  for(const o of scene.objects){
    const node=nodes.get(o.id);
    if(!node||o.lamp||['camera','group','plane'].includes(o.type))continue;
    node.updateWorldMatrix(true,false);
    const box=new T.Box3(new T.Vector3(-.5,-.5,o.rig?0:-.5),new T.Vector3(.5,.5,o.rig?1.9:.5));
    bounds.union(box.applyMatrix4(node.matrixWorld));
  }
  const center=bounds.getCenter(new T.Vector3());
  const distance=Math.max(5,bounds.getSize(new T.Vector3()).length()*.58/Math.sin(Math.PI*24/180));
  const camera=new T.PerspectiveCamera(48);
  camera.up.set(0,0,1);
  camera.position.copy(center).addScaledVector(new T.Vector3(1,-1,.8).normalize(),distance);
  camera.lookAt(center);
  return {position:camera.position.toArray(),rotation:camera.rotation.toArray().slice(0,3).map(T.MathUtils.radToDeg),fov:48};
}
module.exports={threeQuarter,visibleObjects,shot:require("./stage.cjs").shot,types,channels,title,apply,evaluate,validate};
