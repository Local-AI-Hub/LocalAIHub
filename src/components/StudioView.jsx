import React,{useEffect,useRef,useState} from 'react';
import * as T from 'three';
import {RectAreaLightUniformsLib} from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';

import {createGuides} from './studioGuides';
import character from '../../electron/shared/character.cjs';
import animation from '../../electron/shared/animation.cjs';
import model from '../../electron/shared/studio.cjs';

function release(root){
  root.traverse(o=>{
    o.geometry?.dispose();
    for(const m of [o.material].flat()){
      if(!m)continue;
      for(const t of Object.values(m))if(t?.isTexture){t.dispose();t.image?.close?.();}
      m.dispose();
    }
    o.skeleton?.dispose();
  });
}
async function read(file){
  const r=await window.localAIHub.editorProjects.studioMedia(file);
  if(!r?.ok)throw Error(r?.message||'Check the linked media.');
  return r.data;
}
async function loadObject(o,node,notify){
  const manager=new T.LoadingManager();
  manager.setURLModifier(url=>{
    if(!/^(data:|blob:)/.test(url))throw Error('External resources are disabled.');
    return url;
  });
  if(['asset','skeleton'].includes(o.type)){
    const {GLTFLoader}=await import('three/examples/jsm/loaders/GLTFLoader.js');
    const {model}=await read(o.source);
    const gltf=await new GLTFLoader(manager).parseAsync(model,'');
    gltf.scene.rotation.x=Math.PI/2;
    const lights=[];
    gltf.scene.traverse(child=>{
      if(child.isLight)lights.push(child);
      if(child.isMesh)child.userData.studioSlots=[child.material].flat().map(m=>gltf.parser.associations.get(m)?.materials);
      delete child.userData.objectId;
    });
    lights.forEach(l=>l.removeFromParent());
    node.add(gltf.scene);
    if(model.skins?.length){
      const joints=new Map(),faces=[];
      gltf.scene.traverse(n=>{
        const index=gltf.parser.associations.get(n)?.nodes;
        if(index!=null)joints.set(index,n);
        if(n.morphTargetInfluences&&n.morphTargetDictionary)faces.push({n,base:n.morphTargetInfluences.slice()});
      });
      const solver=character.create(T,model,o.rig?.skin??0);
      const {bones,suggested}=solver;
      const skins=model.skins.map((s,i)=>s.name||'Skin '+(i+1));
      node.character={solver,expressions:solver.expressions,bones,suggested,skins,solve(obj,frame){
        node.updateWorldMatrix(true,false);
        const result=solver.solve(obj.rig||{},frame,obj.curve,node.matrixWorld);
        if(obj.rig&&obj.clip===-1){
          for(const {n,base} of faces){
            for(const [name,i] of Object.entries(n.morphTargetDictionary))
              n.morphTargetInfluences[i]=Object.hasOwn(result.weights,name)?result.weights[name]:base[i];
          }
          for(const {id} of bones){
            const n=joints.get(id);
            if(!n)continue;
            n.quaternion.fromArray(result.transforms[id].rotation);
            n.position.fromArray(result.transforms[id].translation);
            n.updateMatrix();
          }
        }
        return result;
      }};
    }
    notify(gltf.animations.map((clip,i)=>clip.name||'Clip '+(i+1)));
    if(gltf.animations[o.clip]){
      node.mixer=new T.AnimationMixer(gltf.scene);
      const action=node.mixer.clipAction(gltf.animations[o.clip]);
      if(model.extras?.studioCloth){
        action.setLoop(T.LoopOnce,1);action.clampWhenFinished=true;
        node.clothAction=action;
      }
      action.play();
    }
  }
  const layer=o.type==='layer',file=layer?o.source:o.texture;
  let map;
  if(file){
    const {url}=await read(file);
    map=await new T.TextureLoader(manager).loadAsync(url);
    map.colorSpace=T.SRGBColorSpace;
    if(['asset','skeleton'].includes(o.type))map.flipY=false;
  }
  if(layer){
    const geometry=new T.PlaneGeometry(2*map.image.width/map.image.height,2).rotateX(Math.PI/2);
    node.add(new T.Mesh(geometry,new T.MeshBasicMaterial({map,transparent:true,opacity:o.opacity,depthWrite:false,side:T.DoubleSide})));
  }else if(o.material||map||o.opacity!==1){
    const finishes=new Map([[o.surface?.slot,{...o,map}]]);
    for(const v of o.finishes||[]){
      let image=null;
      if(v.texture){
        image=await new T.TextureLoader(manager).loadAsync((await read(v.texture)).url);
        image.colorSpace=T.SRGBColorSpace;image.flipY=false;
      }
      finishes.set(v.surface.slot,{...v,map:image});
    }
    node.traverse(child=>{
      if(!child.isMesh)return;
      if(o.surface?.slot>=0&&['asset','skeleton'].includes(o.type)){
        const materials=[child.material].flat();
        for(const [i,slot] of (child.userData.studioSlots||[]).entries()){
          const v=finishes.get(slot);
          if(!v)continue;
          materials[i]=new T.MeshPhysicalMaterial({...v.material,color:v.color,clearcoat:v.surface.coat,map:v.map||null,emissive:v.color,emissiveIntensity:v.surface.emission,transmission:v.surface.glass});
        }
        child.material=Array.isArray(child.material)?materials:materials[0];
        return;
      }
      for(const m of [child.material].flat())m?.dispose();
      child.material=new T.MeshPhysicalMaterial({...o.material,emissive:o.color,emissiveIntensity:o.surface?.emission??0,clearcoat:o.surface?.coat??0,transmission:o.surface?.glass??0,map:map||null,color:map?'white':o.color,opacity:o.opacity,transparent:o.opacity<1||!!map,side:T.DoubleSide});
    });
  }
}
function transform(obj,o){
  obj.visible=o.visible;
  obj.position.fromArray(o.position);
  obj.scale.fromArray(o.scale);
  obj.rotation.set(...o.rotation.map(T.MathUtils.degToRad));
}
function objectFor(o){
  let obj;
  if(o.lamp){
    obj=new T.Group();
    const {kind,size}=o.lamp;
    if(kind==='AREA')RectAreaLightUniformsLib.init();
    const light=kind==='SUN'?new T.DirectionalLight(o.color):
      kind==='SPOT'?new T.SpotLight(o.color,1,0,Math.PI/8,.15):
      kind==='AREA'?new T.RectAreaLight(o.color,1,size,size):new T.PointLight(o.color);
    obj.add(light);obj.lamp=light;
    if(light.target){light.target.position.z=-1;obj.add(light.target);}
  }else if(['group','asset','skeleton','layer'].includes(o.type))obj=new T.Group();
  else if(o.type==='camera'){
    obj=new T.PerspectiveCamera(o.fov,1,.01,2000);
    const badge=new T.Mesh(new T.BoxGeometry(.35,.24,.22),new T.MeshBasicMaterial({color:o.color,wireframe:true}));
    obj.add(badge);
    const lines=[];
    for(const x of [-.24,.24])for(const y of [-.16,.16])lines.push(new T.Vector3(),new T.Vector3(x,y,-.45));
    obj.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(lines),new T.LineBasicMaterial({color:o.color})));
  }else{
    const g=o.type==='sphere'?new T.SphereGeometry(.5,32,20):
      o.type==='plane'?new T.PlaneGeometry(4,4,o.landscape?.n??1,o.landscape?.n??1):
      o.type==='cylinder'?new T.CylinderGeometry(.5,.5,1,32).rotateX(Math.PI/2):new T.BoxGeometry();
    if(o.landscape){
      const {n,heights}=o.landscape;
      for(let i=0;i<=n;i++)for(let j=0;j<=n;j++)g.attributes.position.setZ((n-i)*(n+1)+j,heights[i*(n+1)+j]);
      g.computeVertexNormals();
    }
    obj=new T.Mesh(g,new T.MeshStandardMaterial({color:o.color,side:T.DoubleSide,wireframe:['asset','skeleton'].includes(o.type)}));
  }
  obj.userData.objectId=o.id;
  obj.visible=o.visible;
  obj.position.fromArray(o.position);
  obj.scale.fromArray(o.scale);
  obj.rotation.set(...o.rotation.map(T.MathUtils.degToRad));
  return obj;
}

function setup(host,events){
  const renderer=new T.WebGLRenderer({antialias:true});
  const canvas=renderer.domElement;
  host.appendChild(canvas);
  renderer.setPixelRatio(Math.min(1.5,devicePixelRatio));
  const scene=new T.Scene(),world=new T.Group();
  scene.background=new T.Color('#18222d');
  const grid=new T.GridHelper(40,40,0x57828e,0x30404d);
  grid.rotation.x=Math.PI/2;
  const light=new T.DirectionalLight(0xfff3dc,2.4);
  light.position.set(4,-3,8);
  scene.add(world,grid,light,new T.HemisphereLight(0xe7f4ff,0x60667a,1.8));
  const view=new T.PerspectiveCamera(45,1,.01,2000);
  view.up.set(0,0,1);
  view.position.set(5,-7,5);
  const manip=new TransformControls(view,canvas);
  scene.add(manip.getHelper());
  const orbit=new OrbitControls(view,canvas);
  orbit.target.set(0,0,.6);
  orbit.update();
  let loaded,frameNow=0,nodes=new Map(),selection='',showBones=false;
  const lines=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:0x62ffee,depthTest:false,depthWrite:false}));
  lines.renderOrder=100;lines.frustumCulled=false;lines.visible=false;scene.add(lines);
  const guides=createGuides(scene,manip,view,events);
  function pose(o){
    const node=nodes.get(o.id);
    if(!node?.character)return;
    const {bones,suggested,skins,solve}=node.character;
    try{
      const values=solve(o,frameNow);
      if(o.id!==selection)return;
      events.current.onRig({id:o.id,bones,suggested,skins,expressions:node.character.expressions,...values});
      let visible=o.visible;
      for(let p=node.parent;p;p=p.parent)visible=visible&&p.visible;
      if(visible)guides.attach(o,node.character.solver,values);
      if(showBones&&visible&&o.clip===-1){
        const points=[];
        for(const b of bones)if(b.parent!=null)points.push(...values.transforms[b.parent].position,...values.transforms[b.id].position);
        const attr=lines.geometry.getAttribute('position');
        if(attr?.array.length===points.length){attr.array.set(points);attr.needsUpdate=true;}
        else{lines.geometry.dispose();lines.geometry=new T.BufferGeometry();lines.geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));}
        lines.visible=true;
      }
    }catch(e){if(o.id===selection)events.current.onRig({id:o.id,bones,suggested,skins,error:e.message});}
  }
  const appearance=o=>JSON.stringify([o.id,o.lamp,o.landscape,o.finishes,o.surface,o.parent,o.type,o.source,o.texture,o.material,o.clip,o.color,o.opacity,o.fov,o.rig?.skin,!!o.rig]);
  let active=view,down,drag=false,raf,closed=false;
  function draw(){
    if(closed||raf)return;
    raf=requestAnimationFrame(()=>{
      raf=null;
      active.aspect=canvas.width/canvas.height;
      active.updateProjectionMatrix();
      renderer.render(scene,active);
    });
  }
  function resize(){
    renderer.setSize(Math.max(host.clientWidth,1),Math.max(host.clientHeight,1));
    draw();
  }
  const observer=new ResizeObserver(resize);
  observer.observe(host);resize();
  orbit.addEventListener('change',draw);
  manip.addEventListener('change',draw);
  manip.addEventListener('dragging-changed',e=>{
    orbit.enabled=!e.value&&active===view;
    if(e.value)drag=true;
  });
  manip.addEventListener('objectChange',()=>{
    const o=guides.preview();if(o){pose(o);draw();}
  });
  manip.addEventListener('mouseUp',()=>{
    if(guides.commit())return;
    const o=manip.object;
    const round=v=>+v.toFixed(5);
    const item=loaded.objects.find(v=>v.id===o.userData.objectId);
    const k={translate:'position',rotate:'rotation',scale:'scale'}[manip.mode];
    const value=k==='rotation'?o.rotation.toArray().slice(0,3).map(T.MathUtils.radToDeg):o[k].toArray();
    try{
      const v=animation.unblend(item,frameNow,k,value).map(round);
      events.current.edit(item.id,{[k]:k==='scale'?v.map(x=>Math.max(.001,x)):v});
    }catch(e){
      transform(o,model.evaluate(item,frameNow));events.current.failure(e.message);draw();
    }
  });
  canvas.addEventListener('pointerdown',e=>{down=[e.clientX,e.clientY];drag=false;},true);
  canvas.addEventListener('pointerup',e=>{
    if(!down||drag||e.button!==0||active!==view||Math.hypot(e.clientX-down[0],e.clientY-down[1])>4)return;
    const r=canvas.getBoundingClientRect(),ray=new T.Raycaster();
    ray.setFromCamera(new T.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height),view);
    if(guides.pick(e,r))return;
    const visible=[];
    world.traverseVisible(o=>{if(o.isMesh)visible.push(o);});
    let obj=ray.intersectObjects(visible,false)[0]?.object;
    while(obj&&!obj.userData.objectId)obj=obj.parent;
    events.current.pick(obj?.userData.objectId||'');
  });
  return {
    frame(id){
      const obj=nodes.get(id);
      if(!obj)return;
      const box=new T.Box3().setFromObject(obj);
      if(box.isEmpty())return;
      box.getCenter(orbit.target);
      const d=Math.max(.25,box.getSize(new T.Vector3()).length*1.4);
      view.position.copy(orbit.target).addScaledVector(new T.Vector3(.65,-1,.55).normalize(),d);
      orbit.update();draw();
    },
    reset(){orbit.target.set(0,0,.6);view.position.set(5,-7,5);orbit.update();draw();},
    snapshot(){return {position:view.position.toArray(),rotation:view.rotation.toArray().slice(0,3).map(T.MathUtils.radToDeg),fov:view.fov};},
    update(project,id,mode,preview,frame,busy,bones,settings,end){
      guides.reset(project,id,frame,settings,end,!preview&&!busy);
      selection=id;showBones=(bones||settings.tool==='pick')&&!preview;lines.visible=false;
      manip.detach();
      frameNow=frame;
      if(loaded!==project){
        const rebuild=!loaded||loaded.stage?.proxies!==project.stage?.proxies||loaded.id!==project.id||loaded.revision===project.revision||
          loaded.objects.length!==project.objects.length||project.objects.some((o,i)=>appearance(o)!==appearance(loaded.objects[i]));
        loaded=project;
        scene.background.set(project.background);
        const [x,y,z,intensity,tint]={studio:[4,-3,8,2.4,0xfff3dc],soft:[-2,-4,5,1.5,0xecf6ff],sunset:[7,1,3,3,0xffae75],night:[-4,2,4,1.2,0x7eaeff]}[project.light];
        light.position.set(x,y,z);light.color.setHex(tint);light.intensity=intensity;
        if(rebuild){
        release(world);world.clear();
        nodes=new Map(project.objects.map(o=>[o.id,objectFor(o)]));
        events.current.onClips({});events.current.onRig(null);
        for(const o of project.objects){
          const obj=nodes.get(o.id);
          (nodes.get(o.parent)||world).add(obj);
          if(project.stage?.proxies&&o.type==='asset'&&!o.rig&&o.clip===-1){
            obj.add(new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial({wireframe:true,color:o.color})));
          }else if(o.source||o.texture||o.material||o.opacity!==1){
            loadObject(o,obj,clips=>{
              if(!closed&&nodes.get(o.id)===obj)events.current.onClips(prev=>({...prev,[o.id]:clips}));
            }).then(()=>{
              if(closed||nodes.get(o.id)!==obj){release(obj);return;}
              obj.mixer?.setTime(frameNow/loaded.fps);pose(loaded.objects.find(v=>v.id===o.id));draw();
            }).catch(e=>{
              if(!closed&&nodes.get(o.id)===obj)events.current.failure(o.name+' could not load. Check the media and relink if needed.');
            });
          }
        }
        }
      }
      for(const o of project.objects){
        const node=nodes.get(o.id);
        transform(node,model.evaluate(o,frame));
        if(node.lamp){
          let energy=o.lamp.energy,prev;
          for(const pair of o.lamp.keys){
            if(pair[0]>frame){energy=prev?prev[1]+(pair[1]-prev[1])*(frame-prev[0])/(pair[0]-prev[0]):pair[1];break;}
            prev=pair;energy=pair[1];
          }
          node.lamp.intensity=energy/(node.lamp.isDirectionalLight?1:node.lamp.isRectAreaLight?Math.max(.1,Math.PI*o.lamp.size**2):60);
        }
        if(node.clothAction)node.clothAction.paused=false;
        node.mixer?.setTime(frame/project.fps);
      }
      for(const o of project.objects)if(o.rig||o.id===id)pose(o);
      world.updateMatrixWorld(true);
      for(const o of project.objects)if(o.aim){
        const point=nodes.get(o.aim.target).getWorldPosition(new T.Vector3());
        point.z+=o.aim.height;
        const cam=nodes.get(o.id);cam.up.set(0,0,1);cam.lookAt(point);
      }
      active=(preview&&nodes.get(model.shot(project,frame)))||view;
      orbit.enabled=active===view;
      grid.visible=orbit.enabled;
      for(const obj of nodes.values())if(obj.isCamera)for(const child of obj.children)child.visible=orbit.enabled;
      const obj=nodes.get(id);
      if(obj&&orbit.enabled&&!busy&&!guides.occupied()){
        let visible=true;
        for(let p=obj;p;p=p.parent)visible=visible&&p.visible;
        if(visible){manip.setMode(mode);manip.attach(obj);}
      }
      draw();
    },
    dispose(){
      closed=true;cancelAnimationFrame(raf);observer.disconnect();
      orbit.dispose();manip.detach();scene.remove(manip.getHelper());manip.dispose();
      release(scene);renderer.dispose();renderer.forceContextLoss();canvas.remove();
    }
  };
}
export default function StudioView({project,id,mode,preview,frame,edit,pick,api,busy,onClips,failure,onRig,bones,view,setView,end}){
  const host=useRef(),events=useRef();
  events.current={edit,pick,onClips,failure,onRig,setView};
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    try{api.current=setup(host.current,events);}
    catch{setFailed(true);}
    return ()=>{api.current?.dispose();api.current=null;};
  },[api]);
  useEffect(()=>{api.current?.update(project,id,mode,preview,frame,busy,bones,view,end);},[project,id,mode,preview,frame,busy,bones,api,view,end]);
  return <div className="studio-canvas" ref={host}>{failed&&<p role="alert">The viewport needs WebGL 2. Check hardware acceleration and restart the Hub. Scene properties are still available.</p>}</div>;
}
