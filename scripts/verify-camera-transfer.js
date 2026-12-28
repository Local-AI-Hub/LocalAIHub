const fs=require('fs-extra'),path=require('path'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'camera-'));
const paths={configRoot:root,projectsRoot:root,toolsRoot:root,runtimesRoot:root,tempRoot:root};
require('../electron/services/configService').getAppPaths=()=>paths;
const {studio}=require('../electron/services/studioService');
const actions=require('../electron/services/studioActions');
const jobs=require('../electron/services/blenderRender').create({paths:()=>paths,worker:path.resolve('electron/helpers/blender_scene.py')});
actions.setJobs(jobs);
async function test(){
 const app=await require('../electron/services/blenderService').discover(paths);
 const s=await studio({action:'create',name:'Cameras'});
 const scene=await studio({action:'update',projectId:s.id,revision:1,operations:[
  {op:'add',id:'box',type:'box'},
  ...['front','side','duplicate'].map((id,i)=>({op:'add',id,type:'camera',patch:{name:i?'Side':'Front',position:i?[4,0,0]:[0,-4,0],rotation:i?[90,90,0]:[90,0,0]}})),
  {op:'scene',patch:{camera:'front',stage:{shots:[[0,'front'],[2,'front']]}}},
  {op:'scene',patch:{camera:'side'}}]});
 assert.deepEqual(scene.stage.shots,[[0,'side'],[2,'front']]);
 for(const [start,camera] of scene.stage.shots)assert.equal((await actions.action({action:'diagnose',projectId:s.id,revision:2,start,end:3})).report.camera,camera);
 async function render(mode,engine){
   const t=Date.now();
   await actions.action({action:'render',projectId:s.id,revision:2,start:0,end:mode==='blend'?3:12,size:720,samples:16,mode,quality:{engine}});
   while(jobs.busy())await new Promise(r=>setTimeout(r,100));
   const j=jobs.status();assert.equal(j.status,'completed',j.message);
   console.log(mode,engine,j.device,Date.now()-t);return j.filePath;
 }
 const blend=await render('blend','cycles');
 const py=path.join(root,'check.py');
 await fs.writeFile(py,`import bpy
from mathutils import Vector
s=bpy.context.scene
cams={o['studio_camera_id']:o for o in s.objects if o.type=='CAMERA'}
assert len(cams)==3 and cams['front'].name=='Front' and cams['side'].name=='Side'
assert cams['duplicate']['studio_name']=='Side'
for f,k in [(0,'side'),(2,'front')]:
    s.frame_set(f)
    assert s.camera==cams[k]
    m=s.camera.matrix_world
    assert (m.to_quaternion() @ Vector((0,0,-1))).dot(-m.translation.normalized())>.9999
`);
 require('child_process').execFileSync(app.exe,['-b','--factory-startup','--offline-mode','--disable-autoexec',blend,'--python-exit-code','1','-P',py],{windowsHide:true});
 for(const engine of ['cycles','eevee'])await render('sequence',engine);
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.remove(root));
