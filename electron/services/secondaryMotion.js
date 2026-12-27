const T=require('three');
const {check,frame,contacts}=require('../shared/performance.cjs');
const {create,limbs}=require('../shared/character.cjs');
const {world}=require('./characterService');
const {media}=require('./studioMedia');

const presets={
  hair:{frequency:3,damping:.48,gravity:5,swing:45},
  tail:{frequency:2,damping:.6,gravity:1,swing:55},
  strap:{frequency:4,damping:.4,gravity:9.81,swing:35},
  soft:{frequency:5,damping:.72,gravity:0,swing:15},
};
const vector=v=>new T.Vector3(...v);
const valid=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
function chainBetween(bones,root,tip){
  const parents=new Map(bones.map(b=>[b.id,b.parent]));
  const chain=[];
  for(let id=tip;parents.has(id);id=parents.get(id)){
    chain.unshift(id);
    if(id===root)break;
  }
  check(chain.length>=2&&chain.length<=25&&chain[0]===root,'Select a root and a descendant tip spanning 1 to 24 segments.');
  return chain;
}

// Project each spring endpoint onto the bone-length sphere and swing cone.
function project(point,base,axis,length,angle){
  const dir=point.sub(base);
  if(dir.lengthSq()<1e-16)dir.copy(axis);
  dir.normalize();
  const theta=axis.angleTo(dir);
  if(theta>angle){
    const q=new T.Quaternion().setFromUnitVectors(axis,dir);
    dir.copy(axis).applyQuaternion(new T.Quaternion().slerp(q,angle/theta));
  }
  return point.multiplyScalar(length).add(base);
}
async function action(args){
  const {studio}=require('./studioService');
  const scene=await studio({action:'open',projectId:args.projectId});
  check(scene.revision===args.revision,'Reload the changed scene before simulating.');
  const o=scene.objects.find(n=>n.id===args.objectId);
  check(o?.rig&&o.clip===-1,'Set up a character in pose mode first.');
  const solver=create(T,(await media(o.source)).model,o.rig.skin);
  const rig=o.rig;
  solver.checkRig(rig);
  if(args.action==='inspect')return {bones:solver.bones,presets};
  const {start,end,root,tip,preset='hair',strength=1,floor,colliderId,radius=.2,wind=[0,0,0]}=args;
  check(args.action==='draft'&&Object.hasOwn(presets,preset),'Choose a secondary motion preset.');
  check(frame(start)&&frame(end)&&end>start&&end-start<600,'Choose 2 to 600 frames.');
  const {frequency,damping,gravity,swing}={...presets[preset],...args};
  check(valid(frequency,.25,10)&&valid(damping,.05,1.5)&&valid(gravity,0,30)&&valid(swing,0,120)&&valid(strength,0,1),
    'Check spring frequency, damping, gravity, swing and strength.');
  check(Array.isArray(wind)&&wind.length===3&&wind.every(v=>valid(v,-30,30))&&
    (floor==null||valid(floor,-10000,10000))&&valid(radius,.001,100),'Check wind, floor height and collider radius.');
  const collider=scene.objects.find(n=>n.id===colliderId);
  check(colliderId==null||collider,'Choose an existing sphere center.');
  const {gust=0,gustHz=1,bodyRadius=0,thickness=0}=args;
  check(valid(gust,0,30)&&valid(gustHz,.05,10)&&valid(bodyRadius,0,1)&&valid(thickness,0,.25),'Check gust, body and strand settings.');
  const chain=chainBetween(solver.bones,root,tip);
  const affected=new Set(chain.slice(0,-1));
  const parents=new Map(solver.bones.map(b=>[b.id,b.parent]));
  const states=[],keys=[],acceleration=vector(wind);
  acceleration.z-=gravity;
  const omega=2*Math.PI*frequency,steps=Math.ceil(180/scene.fps),dt=1/(steps*scene.fps);
  let hits=0,unresolved=0,maxSwing=0,previousCenter,previousBody;
  for(let f=start;f<=end;f++){
    if((f-start)%12===0)await new Promise(resolve=>setImmediate(resolve));
    for(const c of contacts(rig,f)){
      for(let id=rig.map[limbs[c.end][2]];id!=null;id=parents.get(id))
        check(!affected.has(id),'Choose a chain that does not drive an active hand or foot contact.');
    }
    const center=collider&&new T.Vector3().setFromMatrixPosition(world(scene,collider,f));
    const body=[];
    const solved=solver.solve(rig,f,o.curve,world(scene,o,f),[],(position,aim)=>{
      if(bodyRadius)for(const role of ['hips','spine','chest','neck','head','leftArm','rightArm']){
        const id=rig.map?.[role];
        if(id!=null&&!chain.includes(id))body.push(position(id).clone());
      }
      for(let i=0;i<chain.length-1;i++){
        const id=chain[i],child=chain[i+1],base=position(id),goal=position(child);
        const length=base.distanceTo(goal);
        check(length>1e-6,'Choose a chain without zero-length segments.');
        const axis=goal.clone().sub(base).normalize();
        if(!states[i])states[i]={base,goal,point:goal.clone(),velocity:new T.Vector3()};
        const s=states[i];
        let touched=false;
        for(let k=1;f>start&&k<=steps;k++){
          const u=k/steps,b=s.base.clone().lerp(base,u),g=s.goal.clone().lerp(goal,u);
          const a=g.sub(b);
          if(a.lengthSq()<1e-12)a.copy(axis);
          a.normalize();
          const before=s.point.clone();
          // Semi-implicit damped spring in world space. Carry endpoint velocity
          // across frames so a moving base produces inertial lag.
          s.velocity.addScaledVector(a.clone().multiplyScalar(length).add(b).sub(s.point),omega*omega*dt)
            .addScaledVector(acceleration,dt).multiplyScalar(Math.exp(-2*damping*omega*dt));
          if(gust){
            const phase=(f-start-1+u)/scene.fps*2*Math.PI*gustHz;
            s.velocity.x+=dt*gust*Math.sin(phase);
            s.velocity.y+=dt*gust*.5*Math.sin(phase*1.63);
          }
          s.point.addScaledVector(s.velocity,dt);
          const sphere=center&&previousCenter.clone().lerp(center,u);
          for(let pass=0;pass<3;pass++){
            if(floor!=null&&s.point.z<floor){s.point.z=floor;touched=true;}
            if(sphere&&sphere.distanceTo(s.point)<radius){
              const normal=s.point.clone().sub(sphere);
              if(normal.lengthSq()<1e-14)normal.copy(a);
              s.point.copy(sphere).addScaledVector(normal.normalize(),radius);
              touched=true;
            }
            function pushOutside(point,r){
              const diff=s.point.clone().sub(point);
              if(diff.lengthSq()>=r*r)return;
              touched=true;
              if(diff.lengthSq()<1e-12)diff.copy(a);
              s.point.copy(point).addScaledVector(diff.normalize(),r);
            }
            body.forEach((joint,j)=>pushOutside(previousBody[j].clone().lerp(joint,u),bodyRadius+thickness));
            if(thickness)for(let j=0;j<i-1;j++)pushOutside(states[j].point,2*thickness);
            project(s.point,b,a,length,T.MathUtils.degToRad(swing));
          }
          s.velocity.copy(s.point).sub(before).divideScalar(dt);
        }
        if(touched)hits++;
        const turn=new T.Quaternion().setFromUnitVectors(axis,s.point.clone().sub(base).normalize());
        const target=axis.clone().applyQuaternion(new T.Quaternion().slerp(turn,strength)).multiplyScalar(length).add(base);
        if(strength&&f>start)aim(id,child,target);
        const actual=position(child);
        if(body.some(p=>p.distanceTo(actual)<bodyRadius+thickness-.001)||states.slice(0,Math.max(0,i-1)).some(s=>s.point.distanceTo(actual)<2*thickness-.001)||(floor!=null&&actual.z<floor-.001)||(center&&actual.distanceTo(center)<radius-.001))unresolved++;
        maxSwing=Math.max(maxSwing,T.MathUtils.radToDeg(axis.angleTo(actual.clone().sub(base))));
        s.base=base;s.goal=goal;
      }
    });
    previousCenter=center;previousBody=body;
    const rotations={};
    for(const id of affected)rotations[id]=(solved.solvedPose.rotations[id]||[0,0,0]).map(v=>+v.toFixed(5));
    keys.push({frame:f,rotations});
  }
  const plan={name:'Secondary '+preset+' · '+solver.bones.find(b=>b.id===root).name.slice(0,70),start,end,curve:'linear',contacts:[],keys};
  return {revision:scene.revision,chain,hits,unresolved,maxSwing,plan};
}
module.exports={action};

require('./storageOperations').protect(module.exports, ['action']);
