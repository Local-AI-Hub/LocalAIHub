const fs=require('fs-extra'),path=require('path');
const {randomUUID}=require('crypto');
const {frame,check,contacts}=require('../shared/performance.cjs');
const {reduce}=require('./motionReduction');
const {review}=require('./performanceService');
const {portable,media}=require('./studioMedia');
const {computeFileSha256}=require('./downloadIntegrityService');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');

async function diagnose(scene,start,end){
  const operations=[];
  const report={revision:scene.revision,name:scene.name,start,end,fps:scene.fps,camera:require('../shared/stage.cjs').shot(scene,start),cuts:(scene.stage?.shots||[]).filter(([f])=>f>start&&f<=end),
    frames:end-start+1,characters:[],issues:[],errors:0,warnings:0,eligible:0,redundant:0,savedBytes:0};
  function issue(o,at,message,error=false,count=1){
    report[error?'errors':'warnings']+=count;
    const row={objectId:o?.id??null,frame:at,message,error};
    if(error||report.issues.length<100)report.issues.push(row);
  }
  if(!report.camera)issue(null,start,'No active camera for a camera render.');
  for(const o of scene.objects){
    const {before,removed,bytes,patch}=reduce(o,start,end);
    report.eligible+=before;report.redundant+=removed;report.savedBytes+=bytes;
    if(removed)operations.push({op:'edit',id:o.id,patch});
    if(scene.missing.includes(o.id)||(['layer','asset','skeleton'].includes(o.type)&&!o.source)){
      issue(o,start,'Relink missing source or texture.',true);
      continue;
    }
    try{
      if(o.texture)await media(o.texture);
      if(o.source&&(!o.rig||o.clip!==-1)){
        const {model}=await media(o.source);
        if(o.clip>=0&&!model?.animations?.[o.clip])issue(o,start,'The chosen clip is unavailable.',true);
        if(o.type==='skeleton'||o.clip>=0)issue(o,start,'No directed rig in pose mode. Only the portable scene contains this asset.');
      }
      if(!o.rig||o.clip!==-1)continue;
      const row={id:o.id,name:o.name,edits:o.rig.directions?.length||0,contactFrames:0,
        overridden:0,maxMiss:0,maxMissFrame:null,lowestFoot:null,maxFaceStep:0,peakFaceFrame:null};
      let oldFace,firstOverlap,firstBelow;
      const {report:motion}=await review(scene,o,start,end,(f,pose,previous,rig,defaults)=>{
        const active=contacts(rig,f);
        if(active.length)row.contactFrames++;
        let scheduled=0;
        for(const layer of [rig,...(rig.directions||[]).filter(d=>d.enabled)])
          for(const c of layer.contacts||[])if(c.start<=f&&c.until>=f)scheduled++;
        if(scheduled>active.length){row.overridden+=scheduled-active.length;firstOverlap??=f;}
        for(const c of active){
          const tip=pose.transforms[rig.map[c.end]].position;
          const miss=Math.hypot(...tip.map((v,i)=>v-c.target[i]));
          if(miss>row.maxMiss){row.maxMiss=miss;row.maxMissFrame=f;}
        }
        for(const side of ['leftFoot','rightFoot']){
          const z=pose.transforms[rig.map?.[side]]?.position[2];
          if(z==null)continue;
          row.lowestFoot=Math.min(row.lowestFoot??Infinity,z);
          if(z<-.01)firstBelow??=f;
        }
        if(oldFace)for(const name of new Set([...Object.keys(oldFace),...Object.keys(pose.weights)])){
          const delta=Math.abs((oldFace[name]??defaults[name]??0)-(pose.weights[name]??defaults[name]??0));
          if(delta>row.maxFaceStep){row.maxFaceStep=delta;row.peakFaceFrame=f;row.morph=name;}
        }
        oldFace=pose.weights;
      });
      if(firstOverlap!=null)issue(o,firstOverlap,row.overridden+' contact samples overridden by later edits.');
      if(firstBelow!=null)issue(o,firstBelow,'Foot joint below the Z = 0 ground plane.');
      if(row.maxFaceStep>.5)issue(o,row.peakFaceFrame,'Abrupt expression change on '+row.morph+'.');
      for(const w of motion.warnings)issue(o,w.frame,w.warning);
      report.warnings+=motion.warningCount-motion.warnings.length;
      const {warnings,...metrics}=motion;
      report.characters.push({...row,...metrics});
    }catch(e){
      issue(o,start,e.code||e instanceof SyntaxError?'Check model files and textures.':e.message.slice(0,240),true);
    }
  }
  return {operations,report};
}

async function handoff(scene,report,paths,studio){
  const parent=path.join(paths.runtimesRoot,'pipeline-runs','studio-'+randomUUID());
  await safe(paths.runtimesRoot,parent);
  await fs.ensureDir(parent);
  const target=path.join(parent,'outputs');
  try{
    const {folderPath}=await portable(parent,{projectId:scene.id,revision:scene.revision},studio);
    const manifest=path.join(folderPath,'manifest.json');
    check((await fs.stat(manifest)).size<=32000000,'Shorten the project to fit a portable scene.');
    const snapshot=await fs.readJson(manifest);
    // Embedding a binary asset in portable glTF can increase its size.
    for(const file of new Set(snapshot.objects.flatMap(o=>[o.source,o.texture]).filter(Boolean)))
      check((await fs.stat(path.join(folderPath,file))).size<=128*1024*1024,'A bundled asset exceeds the 128 MB Studio import limit. Reduce the source size.');
    const clips=[];
    for(const o of snapshot.objects){
      if(!o.rig||o.clip!==-1)continue;
      const {model}=await media(path.join(folderPath,o.source));
      await require('./characterService').bake(model,{scene:snapshot,o,settings:{
        start:report.start,end:report.end,relativeTime:true}});
      const file='actor-'+(clips.length+1)+'.gltf';
      const full=path.join(folderPath,file);
      await fs.writeJson(full,model);
      await media(full);
      clips.push({objectId:o.id,name:o.name,file,animated:!!model.animations?.length});
    }
    await fs.writeJson(path.join(folderPath,'review.json'),{...report,clips},{spaces:2});
    await fs.writeFile(path.join(folderPath,'README.txt'),[
      'Local AI Hub 3D Studio | '+scene.name,
      'Source revision '+scene.revision+' | Frames '+report.start+' to '+report.end+' inclusive | '+scene.fps+' fps',
      'Open this folder as a portable Studio scene for all frames, placement and editable motion.',
      'Actor glTF files contain the selected local pose range starting at zero seconds.',
      'Scene placement and object tracks stay in the scene. Static poses may have no animation clip.',
      'See review.json for actor filenames, timing and diagnostics. Reference footage and annotations are excluded.',
      'Review found '+report.warnings+' warnings.'
    ].join('\r\n'));
    const sums=[];
    for(const file of (await fs.readdir(folderPath)).sort())
      sums.push(await computeFileSha256(path.join(folderPath,file))+'  '+file);
    await fs.writeFile(path.join(folderPath,'SHA256SUMS.txt'),sums.join('\n')+'\n');
    check((await studio({action:'summary',projectId:scene.id})).revision===scene.revision,'Scene changed during handoff. Run it again.');
    await fs.rename(folderPath,target);
    return {folderPath:target,clips,fileCount:sums.length+1};
  }catch(e){
    await fs.remove(parent).catch(()=>{});
    throw e;
  }
}

async function action(args,paths,studio){
  const {projectId,revision,start,end}=args;
  check(frame(start)&&frame(end)&&start<=end&&end-start<600,'Select 1 to 600 frames for motion review.');
  const scene=await studio({action:'open',projectId});
  check(scene.revision===revision,'Reload the changed scene.');
  const {operations,report}=await diagnose(scene,start,end);
  if(args.action==='diagnose')return {report};
  check(!report.errors,'Resolve the errors in scene review first.');
  if(args.action==='handoff')return {report,...await handoff(scene,report,paths,studio)};
  if(!operations.length)return {report,revision};
  check(operations.length<=100,'Use a smaller range with changes to at most 100 objects.');
  const saved=await studio({action:'update',projectId,revision,operations});
  return {revision:saved.revision,report};
}
module.exports={action};
