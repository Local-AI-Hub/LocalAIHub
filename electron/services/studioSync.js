const {check,number}=require('../shared/stage.cjs');
const {execFile}=require('child_process');
const fs=require('fs-extra'),path=require('path');
async function sync(row,scene,studio,app,paths,p){
 check(app&&row.status==='completed'&&row.options.mode==='blend'&&path.isAbsolute(row.filePath)&&row.filePath.endsWith('.blend'),'Select a completed Studio Blender export.');
 await require('./pathSafetyService').assertNoReparsePointTraversal(paths.runtimesRoot,row.filePath);
 const frame=number(p.frame??row.options.start,row.options.start,row.options.end,true);
 const tmp=await fs.mkdtemp(path.join(paths.projectsRoot,'.studio-sync-'));
 try{
  const file=path.join(tmp,'poses.json');
  const script=`import bpy,sys,math,json
scene=bpy.context.scene
scene.frame_set(int(sys.argv[-1]))
rows=[]
for o in scene.objects:
 if o.get('studio_id'):
  rows.append([o['studio_id'],list(o.location),[math.degrees(a) for a in o.matrix_basis.to_quaternion().to_euler('ZYX')],list(o.scale)])
with open(sys.argv[-2],'w') as f:json.dump(rows,f)`;
  try{const resources=require('./workerResources');
   await resources.shared.schedule({exclusive:true},()=>require('util').promisify(require('child_process').execFile)(app.exe,resources.args(['-b','--factory-startup','--disable-autoexec','--offline-mode',row.filePath,'--python-exit-code','1','--python-expr',script,'--',file,String(frame)]),{env:resources.env(),windowsHide:true,timeout:120000}));}
  catch{throw Error('Could not read Studio transforms from the Blender export.');}
  const operations=[];
  for(const [id,position,rotation,scale] of await fs.readJson(file)){
   const o=scene.objects.find(x=>x.id===id);
   if(!o||p.ids&&!p.ids.includes(id))continue;
   const tracks={...o.tracks};
   for(const [k,v] of Object.entries({position,rotation,scale}))tracks[k]=(tracks[k]||[]).filter(([t])=>t!==frame).concat([[frame,v]]).sort((a,b)=>a[0]-b[0]);
   operations.push({op:'edit',id,patch:{tracks}});
  }
  check(operations.length&&operations.length<=100&&new Set(operations.map(o=>o.id)).size===operations.length,'Select 1 to 100 unique, matching Studio roots.');
  const next=await studio({action:'update',projectId:scene.id,revision:scene.revision,operations});
  return {revision:next.revision,updated:operations.length};
 }finally{await fs.remove(tmp);}
}
module.exports={sync};
