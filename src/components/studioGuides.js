import * as T from 'three';
import model from '../../electron/shared/studio.cjs';
import character from '../../electron/shared/character.cjs';

export function createGuides(scene,manip,view,events){
  const handle=new T.Object3D(),guides=new T.Group();
  scene.add(handle,guides);
  let options={},control,points=[],project,frame,enabled;
  function matrix(o,f){
    const m=new T.Matrix4();
    while(o){
      const v=model.evaluate(o,f);
      const q=new T.Quaternion().setFromEuler(new T.Euler(...v.rotation.map(T.MathUtils.degToRad)));
      m.premultiply(new T.Matrix4().compose(new T.Vector3(...v.position),q,new T.Vector3(...v.scale)));
      o=project.objects.find(x=>x.id===o.parent);
    }
    return m;
  }
  function line(vertices,color,segments=false){
    if(!vertices.length)return;
    const Type=segments?T.LineSegments:T.Line;
    const item=new Type(new T.BufferGeometry().setFromPoints(vertices),new T.LineBasicMaterial({color,transparent:true,opacity:.7,depthTest:false,depthWrite:false}));
    item.renderOrder=98;guides.add(item);
  }
  function reset(p,id,f,settings,end,active){
    project=p;frame=f;enabled=active;options=settings;
    control=null;points=[];manip.setSpace('world');
    for(const item of guides.children){item.geometry.dispose();item.material.dispose();}
    guides.clear();
    const o=p.objects.find(v=>v.id===id);
    if(o&&active&&settings.path){
      const count=Math.max(1,Math.min(180,end));
      line(Array.from({length:count+1},(_,i)=>new T.Vector3().setFromMatrixPosition(matrix(o,i*end/count))),0xffcd60);
    }
  }
  function attach(o,solver,result){
    if(!enabled||o.clip!==-1||manip.dragging)return;
    const tool=options.id===o.id?options.tool:'object';
    const {bones}=solver;
    if(options.onion)for(const sign of [-1,1]){
      const f=frame+sign*options.onion;
      if(f<0||f>99999)continue;
      const ghost=solver.solve(o.rig||{},f,o.curve,matrix(o,f));
      line(bones.filter(b=>b.parent!=null).flatMap(b=>[b.parent,b.id].map(i=>new T.Vector3(...ghost.transforms[i].position))),sign<0?0x58afff:0xff927c,true);
    }
    if(tool==='object')return;
    manip.detach();
    if(tool==='pick'){
      points=bones.map(b=>({id:b.id,p:new T.Vector3(...result.transforms[b.id].position)}));return;
    }
    const [kind,item]=tool.split(':'),r=o.rig||{skin:0,map:solver.suggested};
    const joint=kind==='joint'?+item:r.map?.[item],t=result.transforms[joint];
    if(!t||kind==='ik'&&!character.limbs[item].every(role=>r.map?.[role]!=null))return;
    const contact=r.contacts?.find(c=>c.end===item&&c.start<=frame&&c.until>=frame);
    handle.position.fromArray(contact?.target||t.position);
    handle.quaternion.fromArray(t.orientation);
    control={kind,item,joint,r,o,contact,initial:handle.quaternion.clone()};
    manip.setMode(kind==='joint'?'rotate':'translate');
    manip.setSpace(kind==='joint'?'local':'world');manip.attach(handle);
  }
  function patch(){
    const {kind,item,joint,r,o,contact,initial}=control;
    if(kind==='ik'){
      const target=handle.position.toArray();
      const contacts=contact?r.contacts.map(c=>c===contact?{...c,target}:c):[...(r.contacts||[]),{
        end:item,start:frame,until:frame,target,pole:item.endsWith('Foot')?[0,-1,0]:[0,1,-.4]}];
      return {...r,contacts};
    }
    const p=character.basePose(r,frame,o.curve);
    const angles=p.rotations[joint]||[0,0,0];
    const q=new T.Quaternion().setFromEuler(new T.Euler(...angles.map(T.MathUtils.degToRad)));
    q.multiply(initial.clone().invert().multiply(handle.quaternion));
    const v=new T.Euler().setFromQuaternion(q).toArray().slice(0,3).map(T.MathUtils.radToDeg);
    return character.keyed(r,{...p,rotations:{...p.rotations,[joint]:v}});
  }
  return {reset,attach,occupied:()=>!!control||!!points.length,
    preview(){return control&&manip.object===handle?{...control.o,rig:patch(),clip:-1}:null;},
    commit(){
      if(!control||manip.object!==handle)return false;
      events.current.edit(control.o.id,{rig:patch(),clip:-1});return true;
    },
    pick(e,r){
      if(!points.length)return false;
      let best=16,hit;
      for(const {id,p} of points){
        const v=p.clone().project(view),d=Math.hypot((v.x+1)*r.width/2-e.clientX+r.left,(1-v.y)*r.height/2-e.clientY+r.top);
        if(v.z>=-1&&v.z<=1&&d<best){best=d;hit=id;}
      }
      if(hit!=null)events.current.setView({...options,tool:'joint:'+hit});
      return true;
    }};
}
