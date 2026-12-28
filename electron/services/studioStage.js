const {visibleObjects}=require('../shared/studio.cjs');
const {randomUUID}=require('crypto');
const {number,check}=require('../shared/stage.cjs');
const {evaluate}=require('../shared/studio.cjs');
// Rig offsets are already in world units (character.solve adds them
// after applying the object matrix). Bake to ordinary editable tracks so
// viewport, render, auto-focus and scene interchange use the same samples.
function tracking(scene,subject,p,start,duration){
 const {world}=require('./characterService');
 const {poseAt}=require('../shared/character.cjs');
 const rig=subject.rig&&require('../shared/performance.cjs').compile(subject.rig);
 const radius=number(p.smoothing??0,0,12,true);
 check(duration<10000&&start+duration<=100000,'Shorten the tracking range to fit the position track.');
 const points=Array.from({length:duration+1},(_,tick)=>{
  const f=start+tick,m=world(scene,subject,f).elements;
  const delta=rig?poseAt(rig,f,subject.curve).offset:[0,0,0];
  return [m[12]+delta[0],m[13]+delta[1],m[14]+(p.vertical===true?delta[2]:0)];
 });
 return points.map((point,i)=>{
  const n=Math.min(radius,i,duration-i);
  if(!n)return point;
  const range=points.slice(i-n,i+n+1);
  return point.map((_,j)=>range.reduce((sum,row)=>sum+row[j],0)/range.length);
 });
}
function plan(scene,p){
 const ops=[],find=id=>scene.objects.find(o=>o.id===id),obj=find(p.id);
 const edit=(id,patch)=>ops.push({op:'edit',id,patch});
 const stage=patch=>ops.push({op:'scene',patch:{stage:{...scene.stage,...patch}}});
 function add(type,name,position,scale=[1,1,1],color='#beb6a6',extra={}){
  const id=randomUUID();ops.push({op:'add',type,id,patch:{name,position,scale,color,...extra}});return id;
 }
 const at=p.position??[0,0,0],unit=[1,1,1];
 const selected=()=>{
  const list=(p.ids||[p.id]).map(find);
  check(list.length&&list.every(o=>o&&o.parent===list[0].parent),'Choose objects with the same parent.');
  return list;
 };
 switch(p.task){
 case 'snap':case 'align':case 'array':case 'collect':{
  const list=selected(),axis='xyz'.indexOf(p.axis??'x');
  check(axis>=0&&axis<3);
  const parent=p.task==='collect'?add('group',p.name||'Collection',[0,0,0],unit,undefined,{parent:list[0].parent}):null;
  const names=new Set(scene.objects.map(o=>o.name.toLowerCase()));
  for(const o of list){
   const step=number(p.step??1,.001,1000);
   if(parent){edit(o.id,{parent});continue;}
   check(!o.links?.length,'Remove the attachment or hinge in Physics before using layout tools, or choose a free object.');
   check(!o.tracks.position?.length&&!o.layers?.length,'Use unanimated objects for layout.');
   if(p.task==='array'){
    check(!['group','skeleton'].includes(o.type)&&!o.rig,'Array a single static prop or primitive.');
    const {id,type,constraintFrames,...patch}=o;
    for(let i=1;i<number(p.count??3,2,50,true);i++){
     const position=o.position.slice();position[axis]+=i*step;
     let suffix=2,name;
     do{
      const end=' '+suffix++;
      name=o.name.slice(0,120-end.length).trimEnd()+end;
     }while(names.has(name.toLowerCase()));
     names.add(name.toLowerCase());
     add(type,name,position,o.scale,o.color,{...patch,position,name});
    }
   }else edit(o.id,{position:o.position.map((v,i)=>p.task==='snap'?Math.round(v/step)*step:i===axis?list[0].position[i]:v)});
  }
  break;
 }
 case 'landscape':{
  const n=number(p.resolution??40,4,96,true),w=number(p.width??12,1,1000),d=number(p.depth??12,1,1000);
  const amplitude=number(p.relief??1,0,100),heights=[];
  let seed=number(p.seed??77,0,2147483647,true);
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const waves=Array.from({length:12},(_,i)=>[rand()*6.28,rand()*6.28,4*1.35**i,1/(1+i*.45)**2]);
  for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){
   const z=waves.reduce((sum,[a,phase,f,gain])=>sum+gain*Math.sin(phase+f*(Math.cos(a)*j+Math.sin(a)*i)/n),0);
   heights.push(+(amplitude*z*.45).toFixed(5));
  }
  add('plane',p.name||'Landscape',at,[w/4,d/4,1],p.color||'#698456',{landscape:{n,heights}});
  break;
 }
 case 'door':{
  const width=number(p.width??.95,.35,5),height=number(p.height??2.1,.7,6);
  const parent=add('group',p.name||'Door hinge',at);
  add('box','Door leaf',[width/2,0,height/2],[width,.06,height],'#825536',{parent});
  add('box','Door inset',[width/2,-.033,height*.64],[width*.77,.02,height*.46],'#996d49',{parent});
  add('cylinder','Handle stem',[width-.12,-.07,height*.47],[.045,.045,.1],'#c9a347',{parent,rotation:[90,0,0]});
  add('box','Handle',[width-.18,-.125,height*.47],[.17,.032,.032],'#c9a347',{parent});
  break;
 }
 case 'chair':{
  const parent=add('group',p.name||'Chair',at);
  const h=number(p.height??.46,.25,1);
  add('box','Seat cushion',[0,0,h-.05],[.55,.53,.1],'#537880',{parent});
  for(const x of [-.21,.21])for(const y of [-.2,.2])add('box','Chair leg',[x,y,(h-.1)/2],[.06,.06,h-.1],'#805638',{parent});
  add('box','Backrest',[0,.24,h+.23],[.54,.05,.52],'#805638',{parent,rotation:[-7,0,0]});
  break;
 }
 case 'room':case 'building':case 'terrain':case 'table':case 'trees':{
  const parent=add('group',p.name||p.task,at),part=(name,pos,size,color,type='box')=>add(type,name,pos,size,color,{parent});
  const w=number(p.width??6,2,100),d=number(p.depth??5,2,100),h=number(p.height??3,2,20);
  if(['room','building'].includes(p.task)){
   const count=p.task==='building'?number(p.floors??3,1,12,true):1;
   for(let i=0;i<count;i++){
    const z=i*h;
    part('Floor',[0,0,z-.06],[w,d,.12],'#89694d');
    part('Back',[0,d/2,z+h/2],[w,.14,h],'#b9c6c5');
    for(const sign of [-1,1])part('Side',[sign*w/2,0,z+h/2],[.14,d,h],'#ded1bd');
    if(p.task==='building'){
     part('Facade',[0,-d/2,z+h/2],[w,.14,h],'#a89176');
     for(const sign of [-1,1])part('Window',[sign*w/4,-d/2-.08,z+h*.56],[w*.28,.05,h*.45],'#43617b');
    }
   }
   if(p.task==='building')part('Roof',[0,0,count*h],[w+.3,d+.3,.2],'#4b5260');
  }else if(p.task==='table'){
   part('Top',[0,0,.8],[1.6,.9,.08],'#915e3d');
   for(const x of [-.68,.68])for(const y of [-.36,.36])part('Leg',[x,y,.38],[.09,.09,.76],'#4d3527');
  }else{
   let seed=number(p.seed??77,0,2147483647,true);
   const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
   const n=number(p.count??6,1,9,true);
   if(p.task==='terrain'){
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
     const z=.1+rand()*number(p.relief??.65,0,10);
     part('Ground',[(i+.5)*w/n-w/2,(j+.5)*d/n-d/2,z/2-.1],[w/n,d/n,z],'#678259');
    }
   }else for(let i=0;i<n;i++){
    const x=(i+.5)*w/n-w/2,y=(rand()-.5)*d;
    part('Trunk',[x,y,.7],[.2,.2,1.4],'#67422d','cylinder');
    part('Crown',[x,y,1.7],[1.3,1.3,1.6],'#407457','sphere');
   }
  }
  break;
 }
 case 'set':{
  const commands=p.steps;
  check(Array.isArray(commands)&&commands.length&&commands.length<=32,'Use 1 to 32 scene construction steps.');
  for(const command of commands){
   check(command&&command.task!=='set','Do not nest production sets.');
   const current=ops.length?require('../shared/studio.cjs').apply(scene,ops):scene;
   ops.push(...plan(current,command));
  }
  break;
 }
 case 'place':{
  const base=find(p.target);
  check(!obj?.layers?.some(l=>l.enabled&&l.tracks.position?.length),'Mute position layers before placing this prop.');
  check(obj&&base&&obj!==base&&base.type==='box'&&!obj.tracks.position?.length&&!obj.links?.length,'Choose a freely movable prop and a box surface.');
  const T=require('three'),{world}=require('./characterService');
  const f=p.frame??0,baseWorld=world(scene,base,f),inverse=baseWorld.clone().invert();
  const bounds=o=>new T.Box3(new T.Vector3(-.5,-.5,-.5),new T.Vector3(.5,.5,.5))
    .applyMatrix4(inverse.clone().multiply(world(scene,o,f)));
  const size=bounds(obj).getSize(new T.Vector3());
  const obstacles=visibleObjects(scene).filter(o=>o!==base&&o!==obj&&o.visible&&['box','sphere','cylinder'].includes(o.type)).map(bounds);
  const parentInverse=world(scene,find(obj.parent),f).invert();
  const offsets=[0,-.1,.1,-.2,.2,-.3,.3,-.4,.4,-.45,.45];
  for(const x of offsets)for(const y of offsets){
   if(Math.abs(x)+size.x/2>.500001||Math.abs(y)+size.y/2>.500001)continue;
   const center=new T.Vector3(x,y,(1+size.z)/2);
   const candidate=new T.Box3().setFromCenterAndSize(center,size).expandByScalar(-.000001);
   if(obstacles.some(box=>box.intersectsBox(candidate)))continue;
   edit(obj.id,{position:center.applyMatrix4(baseWorld).applyMatrix4(parentInverse).toArray()});return ops;
  }
  throw Error('No clear space on this surface.');
 }
 case 'light':{
  const lamp={kind:p.kind??'AREA',energy:p.energy??500,size:p.size??3,keys:p.keys??[]};
  if(obj?.lamp)edit(obj.id,{lamp,color:p.color??obj.color});
  else add('group',p.name||'Key light',p.position??[1,-2,4],unit,p.color??'#ffedcd',{lamp,rotation:p.rotation??[28,0,0]});
  break;
 }
 case 'surface':{
  check(obj,'Select a surface.');
  const slot=p.slot??-1;
  const prior=slot<0||obj.surface?.slot===slot?obj:(obj.finishes||[]).find(v=>v.surface.slot===slot);
  const finishes=slot<0?[]:(obj.finishes||[]).filter(v=>v.surface.slot!==slot);
  if(slot>=0&&obj.surface?.slot>=0&&obj.surface.slot!==slot&&obj.material){
   const {surface,color,material,texture}=obj;
   finishes.push({surface,color,material,texture});
  }
  edit(obj.id,{finishes,color:p.color??prior?.color??obj.color,texture:p.texture??prior?.texture??'',material:{metalness:p.metalness??0,roughness:p.roughness??.5},surface:{slot,emission:p.emission??0,glass:p.glass??0,coat:p.coat??0}});break;
 }
 case 'resetSurfaces':check(obj,'Choose an object.');edit(obj.id,{finishes:[],surface:null,material:null,texture:''});break;
 case 'environment':stage(p.settings);break;
 case 'cuts':
  check(Array.isArray(p.shots),'Supply a list of cuts.');
  if(p.shots.length&&!scene.camera)ops.push({op:'scene',patch:{camera:p.shots[0][1]}});
  stage({shots:p.shots});break;
 case 'camera':case 'dialogue':{
  const ids=p.task==='camera'?[p.target||p.id]:p.ids;
  check(Array.isArray(ids)&&ids.length&&ids.length<=16,'Select up to sixteen subjects.');
  // Cache obstacle transforms across camera angles and dialogue participants.
  const sightlines=new Map();
  const cameras=ids.map((id,i)=>{
   const mode=p.rootMotion??'off';
   check(['off','aim','follow'].includes(mode),'Choose off, aim or follow for root motion.');
   const subject=find(id);check(subject&&(mode!=='off'||!subject.parent),'Frame a top-level object or enable root tracking.');
   const follow=mode==='follow';
   const height=p.height??(subject.rig?1.5:0),fov=number(p.fov??40,5,150);
   const distance=number(p.span??2.4,.01,1000)/(2*Math.tan(fov*Math.PI/360));
   const travel=number(p.travel??0,-1000,1000),duration=number(p.duration??72,1,10000,true);
   const start=number(p.frame??0,0,100000,true);
   const path=mode!=='off'&&tracking(scene,subject,p,start,duration);
   const [x,y,z]=path?path[0]:evaluate(subject,start).position;
   const origin=[x,y,z+number(height,-1000,1000)];
   const {weight}=require('../shared/animation.cjs');
   const aimTarget=path?add('group','Tracking target '+subject.name.slice(0,40),[x,y,z],unit,undefined,
     {curve:'linear',tracks:{position:path.map((v,t)=>[start+t,v])}}):id;
   const eyeAt=t=>{
    const [a,b,c]=follow?path[t]:[x,y,z];
    return [a+travel*weight(t/duration,'smooth'),b,c+height];
   };
   const keys=follow?path.map((_,t)=>[start+t,eyeAt(t)]):[[start,origin],[start+duration,eyeAt(duration)]];
   const parent=add('group','Camera rig',origin,unit,undefined,travel||follow?{curve:follow?'linear':'smooth',tracks:{position:keys}}:{});
   let offset=[(i%2?-.28:.28)*distance,-distance,.08];
   if(p.avoid!==false){
    const T=require('three'),{world}=require('./characterService');
    const intervals=Math.min(12,duration);
    const samples=Array.from({length:intervals+1},(_,j)=>{
     const tick=Math.round(duration*j/intervals),f=start+tick;
     if(!sightlines.has(f))sightlines.set(f,visibleObjects(scene)
      .filter(o=>o.visible&&['box','sphere','cylinder'].includes(o.type))
      .map(o=>({id:o.id,inverse:world(scene,o,f).invert()})));
     const aim=new T.Vector3(...(path?path[tick]:evaluate(subject,f).position));aim.z+=height;
     return {aim,base:eyeAt(tick),obstacles:sightlines.get(f)};
    });
    const box=new T.Box3(new T.Vector3(-.51,-.51,-.51),new T.Vector3(.51,.51,.51));
    const side=i%2?-1:1;
    let best=Infinity;
    for(const azimuth of [.27,-.27,.63,-.63,1,-1,1.5,-1.5,2.4,-2.4,Math.PI]){
     const candidate=[side*Math.sin(azimuth)*distance,-Math.cos(azimuth)*distance,.08];
     let score=0;
     for(const {aim,base,obstacles} of samples){
      if(score>=best)break;
      const eye=new T.Vector3(...base).add(new T.Vector3(...candidate));
      for(const {id:other,inverse} of obstacles){
       if(other===id)continue;
       const a=eye.clone().applyMatrix4(inverse),b=aim.clone().applyMatrix4(inverse);
       if(box.containsPoint(b))continue;
       const hit=new T.Ray(a,b.clone().sub(a).normalize()).intersectBox(box,new T.Vector3());
       if(hit&&hit.distanceTo(a)<a.distanceTo(b))score++;
      }
     }
     if(score<best){best=score;offset=candidate;}
     if(!score)break;
    }
   }
   return add('camera','Coverage '+(i+1),offset,unit,undefined,{parent,fov,aperture:p.aperture??4,aim:{target:aimTarget,height,autoFocus:true}});
  });
  ops.push({op:'scene',patch:{camera:cameras[0]}});
  const dialogue=p.task==='dialogue'?ids.flatMap(id=>(find(id).rig?.directions||[])
    .filter(d=>d.enabled!==false&&['Directed performance','Voice and face'].includes(d.name))
    .map(d=>[d.start,id])).sort((a,b)=>a[0]-b[0]):[];
  const turns=p.turns??(dialogue.length?dialogue.filter(([t],i)=>!i||t!==dialogue[i-1][0]):ids.map((id,i)=>[i*(p.interval??72),id]));
  check(Array.isArray(turns)&&turns.every(t=>Array.isArray(t)&&ids.includes(t[1])),'Choose a participating speaker for each turn.');
  const shots=turns.map(([f,id])=>[f,cameras[ids.indexOf(id)]]);
  if(p.task==='camera')shots.push(...(scene.stage?.shots||[]).filter(([f])=>!shots.some(([at])=>at===f)));
  stage({shots:shots.sort((a,b)=>a[0]-b[0])});break;
 }
 default:throw Error('Choose a scene construction tool.');
 }
 return ops;
}
module.exports={plan};
