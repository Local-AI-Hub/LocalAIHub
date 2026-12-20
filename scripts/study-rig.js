// Run against the anonymous fixtures created by the offline pass 19 study.
const path=require('path'),fs=require('fs-extra'),assert=require('node:assert/strict');
const {execFileSync}=require('child_process');
async function study(dir){
  const root=await fs.mkdtemp(path.join(dir,'studio-'));
  console.log(root);
  const paths={projectsRoot:root,tempRoot:root,runtimesRoot:root,configRoot:root};
  require('../electron/services/configService').getAppPaths=()=>paths;
  const {studio}=require('../electron/services/studioService');
  const {inspect,bake}=require('../electron/services/characterService');
  const {media}=require('../electron/services/studioMedia');
  const {suggest}=require('../electron/services/handAnimation');
  const app=await require('../electron/services/blenderService').discover(paths);
  assert(app);
  for(const name of ['toy-bound','inferred-bound','dense-bound','separated-bound','template']){
    const source=path.join(dir,name+'.glb');
    if(!await fs.pathExists(source)){console.log('Skipped',name);continue;}
    let scene=await studio({action:'create',name});
    async function update(operation){
      scene=await studio({action:'update',projectId:scene.id,revision:scene.revision,operations:[operation]});
    }
    await update({op:'add',id:'test',type:'skeleton',patch:{source,clip:-1}});
    const info=await inspect(scene,'test'),map=info.suggested;
    const fingers=['left','right'].map(side=>Object.values(suggest(info.bones,side,map[side+'Hand'])).filter(row=>row.every(Number.isInteger)).length);
    const rotations=f=>({[map.leftForearm]:[f===6?60:0,0,0],[map.leftShin]:[f===12?60:0,0,0]});
    const rig={skin:0,map,keys:[0,6,12].map(frame=>({frame,offset:[0,0,0],rotations:rotations(frame)}))};
    await update({op:'edit',id:'test',patch:{rig}});
    const results={leftHand:await inspect(scene,'test',6),leftFoot:await inspect(scene,'test',12)};
    const delta=role=>Math.hypot(...results[role].transforms[map[role]].position.map((x,i)=>x-info.transforms[map[role]].position[i]));
    assert(delta('leftHand')>.05&&delta('leftFoot')>.05);
    const {model}=await media(source);
    await bake(model,{scene,o:scene.objects[0],settings:{start:0,end:12}});
    const file=path.join(root,name+'.gltf');
    await fs.writeJson(file,model);
    const log=execFileSync(app.exe,['-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','--python-expr',`
import bpy,sys
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
s=bpy.context.scene
s.render.fps=${scene.fps}
obj=next(o for o in s.objects if o.type=='MESH' and o.find_armature())
def sample(f):
    s.frame_set(f)
    mesh=obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    return [mesh.matrix_world@v.co for v in mesh.data.vertices]
before=sample(0)
h=max(v.z for v in before)
w=max(v.x for v in before)
def displacement(f,sign):
    delta=[(v,(v-b).length) for v,b in zip(before,sample(f))]
    return round(max(d for v,d in delta if (sign*v.x>.85*w if f==6 else sign*v.x>0 and v.z<h*.2)),5)
values=[displacement(f,s) for f in (6,12) for s in (1,-1)]
print("DEFORM",*values,flush=True)
if not any(k in sys.argv[-1] for k in ('inferred-bound','dense-bound')):
    assert min(values[::2])>.05 and max(values[1::2])<.005
`,'--',file],{windowsHide:true,encoding:'utf8'});
    console.log(name,info.bones.length,'joints',Object.keys(map).length,'roles',fingers,'finger chains',info.expressions.length,'morphs',log.match(/DEFORM [\d. ]+/)[0]);
  }
}
study(path.resolve(process.argv[2])).catch(e=>{console.error(e);process.exitCode=1;});
