const path=require('path'),fs=require('fs-extra');
const {check}=require('../shared/performance.cjs');
const {media}=require('./studioMedia');
const face=require('../shared/faceControls.cjs');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');
const color=c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c);
const label=s=>typeof s==='string'&&s.trim()&&s.length<=80;
const record=o=>o&&typeof o==='object'&&!Array.isArray(o);
const key='localAIHubCharacter';
async function catalog(root){
  const base=path.join(root,'pipeline-runs');
  await safe(root,base);
  const rows=[];
  if(await fs.pathExists(base))for(const entry of await fs.readdir(base)){
    if(!/^studio-[a-f0-9-]{36}$/.test(entry))continue;
    const file=path.join(base,entry,'outputs','character.json');
    try{
      await safe(root,file);
      if((await fs.stat(file)).size>2048)continue;
      const {name,created}=await fs.readJson(file);
      const filePath=path.join(path.dirname(file),'Character.gltf');
      if(label(name)&&Number.isFinite(created)&&await fs.pathExists(filePath))rows.push({name,created,filePath});
    }catch{ /* Ordinary generation jobs do not have a package index. */ }
  }
  return {packages:rows.sort((a,b)=>b.created-a.created).slice(0,500)};
}
function style(model,solver,v){
  check(record(v)&&label(v.name)&&record(v.colors??{})&&record(v.appearance??{}),'Name each look and supply color and morph dictionaries.');
  for(const [id,c] of Object.entries(v.colors||{})){
    check(/^(0|[1-9]\d*)$/.test(id)&&model.materials?.[id]&&color(c),'Select a material index and a six-digit hex color.');
  }
  solver.checkRig({appearance:v.appearance});
  return {name:v.name.trim(),colors:v.colors||{},appearance:v.appearance||{}};
}
async function prepare(args,ctx){
  const {dir,output,run,job}=ctx;
  const o=args.avatar??{};
  check(record(o),'Provide character settings.');
  const generate=args.action==='avatar';
  let model,rig={},name,previous;
  if(!generate){
    let source=args.filePath;
    if(args.objectId){
      const scene=await require('./studioService').studio({action:'open',projectId:args.projectId});
      check(scene.revision===args.revision,'Refresh the project before saving this character.');
      const obj=scene.objects.find(x=>x.id===args.objectId);
      check(obj?.type==='skeleton','Select a character in this project.');
      source=obj.source;rig=obj.rig||{};name=obj.name;
    }
    model=(await media(source)).model;
    check(model?.skins?.length,'Fit a skeleton first or choose a rigged GLB or glTF.');
    previous=model.extras?.[key];
    if(args.action==='openPackage')check(previous?.version===1,'Choose a Studio character package. Use Package chosen model for ordinary rigs.');
    check(!previous||previous.version===1,'Unsupported character package version.');
  }
  let stats={};
  if(generate||o.garment){
    const config={output:path.join(dir,'avatar.glb')};
    if(generate){
      const {hair='crop',hairColor='#452a22'}=o;
      check(!o.garment&&['none','crop','long','buns'].includes(hair)&&color(hairColor),'Choose a hairstyle and color. Fit external clothing after generation.');
      Object.assign(config,{hair,hairColor,settings:require('./characterCreator').settings(args)});
    }else{
      check(!model.animations?.length,'Use a rest-pose copy without embedded animation for garment fitting.');
      const g=(await media(o.garment)).model;
      check(g?.meshes?.length&&!g.skins?.length&&!g.animations?.length&&!g.meshes.some(m=>m.primitives.some(p=>p.targets?.length)),'Use an aligned static garment without animation or morphs.');
      config.source=path.join(dir,'body.gltf');
      config.garment=path.join(dir,'garment.gltf');
      // Fit the base geometry. Blender bakes the selected look into mesh defaults otherwise.
      for(const [i,mesh] of model.meshes.entries()){
        const weights=previous?.defaults?.[i];
        if(weights!=null){
          check(Array.isArray(weights)&&weights.length===mesh.extras?.targetNames?.length&&weights.every(Number.isFinite),'Check the base morph weights.');
          mesh.weights=weights;
        }
      }
      await fs.writeJson(config.source,model);
      await fs.writeJson(config.garment,g);
    }
    stats=await run(config);
    const next=(await media(config.output)).model;
    if(model){

      const old=model.skins[rig.skin??previous?.rig?.skin??0];
      const remap=id=>{
        const n=model.nodes[id]?.name;
        const matches=next.skins[0].joints.filter(i=>n&&next.nodes[i].name===n);
        check(old.joints.includes(id)&&matches.length===1,'Garment fitting requires unique, stable bone names.');
        return matches[0];
      };
      const saved=rig.map?rig:previous?.rig||{};
      rig={skin:0,faceCalibration:saved.faceCalibration,appearance:saved.appearance,map:saved.map&&Object.fromEntries(Object.entries(saved.map).map(([k,i])=>[k,remap(i)])),
        lengths:Object.fromEntries(Object.entries(saved.lengths||{}).map(([i,v])=>[remap(+i),v])),faceControls:structuredClone(saved.faceControls||{})};
      for(const target of Object.values(rig.faceControls))for(const d of [target].flat())if(d?.bone!=null)d.bone=remap(d.bone);
      const variants=previous?.variants||[];
      for(const v of variants)v.colors=Object.fromEntries(Object.entries(v.colors||{}).map(([i,c])=>{
        const label=model.materials?.[i]?.name;
        const idx=next.materials?.findIndex(m=>label&&m.name===label);
        check(idx>=0,'A garment changed the material list. Save new looks on a plain rig.');
        return [idx,c];
      }));
    }
    model=next;
  }
  const saved=previous?.rig||{};
  if(previous?.look&&rig.appearance){
    const active=previous.variants?.find(v=>v.name===previous.look);
    if(active){
      rig.appearance={...rig.appearance};
      for(const [k,v] of Object.entries(active.appearance||{})){
        if(rig.appearance[k]===v)delete rig.appearance[k];
      }
      rig.appearance={...saved.appearance,...rig.appearance};
    }
  }
  if(previous?.fit){
    const {garments,maxDistance}=previous.fit;
    check(Number.isInteger(garments)&&garments>0&&Number.isFinite(maxDistance)&&maxDistance>=0,'Check the garment fit record.');
    stats={garments:garments+(stats.garments||0),maxDistance:Math.max(maxDistance,stats.maxDistance||0)};
  }
  const skin=o.skin??rig.skin??saved.skin??0;
  check(Number.isInteger(skin)&&model.skins[skin],'Choose an available skin index.');
  let solver=require('../shared/character.cjs').create(require('three'),model,skin);
  const map=o.map??rig.map??saved.map??solver.suggested;
  const controls=o.faceControls??rig.faceControls??saved.faceControls??{};
  check(o.prepareFace===undefined||typeof o.prepareFace==='boolean','Choose whether to prepare facial expressions.');
  const prepared=args.action==='packageCharacter'&&o.prepareFace?
    require('./prepareFace').prepare(model,skin,map.head,face.controls(solver,controls,map)):previous?.prepared;
  if(prepared?.added?.length&&o.prepareFace)solver=require('../shared/character.cjs').create(require('three'),model,skin);
  const suggestions=face.controls(solver,controls,map).suggestions;
  let available=160-Object.keys(controls).length;
  for(const n of Object.keys(suggestions)){
    if(!Object.hasOwn(controls,n)&&available--<=0)delete suggestions[n];
  }
  const base={skin,map,faceControls:{...suggestions,...controls},appearance:rig.appearance??saved.appearance??{},lengths:rig.lengths??saved.lengths??{}};
  if(rig.faceCalibration??saved.faceCalibration)base.faceCalibration=rig.faceCalibration??saved.faceCalibration;
  solver.checkRig(base);
  face.validate(base.faceControls,solver);
  name=args.name??name??previous?.name??'Studio character';
  check(label(name),'Name the character using up to 80 characters.');
  const list=o.variants??previous?.variants??[];
  check(Array.isArray(list)&&list.length<=24,'Use up to 24 looks.');
  const variants=list.map(v=>style(model,solver,v));
  check(new Set(variants.map(v=>v.name)).size===variants.length,'Give each look a unique name.');
  const selected=o.look??(o.variants?null:previous?.look);
  const look=selected?variants.find(v=>v.name===selected):null;
  check(selected==null||selected===''||look,'Select a saved look.');
  const original=previous?.baseColors??{};
  let originals=original;
  if(o.garment&&previous){
    originals={};
    for(const [i,name] of (previous.materialNames||[]).entries()){
      const target=model.materials?.findIndex(m=>name&&m.name===name);
      if(target>=0&&original[i])originals[target]=original[i];
    }
  }
  const baseColors={};
  for(const [i,m] of (model.materials||[]).entries()){
    const p=m.pbrMetallicRoughness??={};
    const value=originals[i]??p.baseColorFactor??[1,1,1,1];
    check(Array.isArray(value)&&value.length===4&&value.every(n=>Number.isFinite(n)&&n>=0&&n<=1),'Invalid base material color.');
    baseColors[i]=value;
    const c=look?.colors[i];
    p.baseColorFactor=c?[1,3,5].map(j=>(parseInt(c.slice(j,j+2),16)/255)**2.2).concat(value[3]):value;
  }
  const appearance={...base.appearance,...look?.appearance};
  const defaults=(!o.garment&&previous?.defaults)||{};
  const originalWeights={};
  for(const [i,m] of model.meshes.entries()){
    const names=m.extras?.targetNames;
    if(!names?.length)continue;
    let values=defaults[i]??m.weights??names.map(()=>0);
    if(o.prepareFace&&prepared?.mesh===i&&values.length+prepared.added.length===names.length)values=values.concat(prepared.added.map(()=>0));
    check(Array.isArray(values)&&values.length===names.length&&values.every(Number.isFinite),'Check the base morph weights.');
    originalWeights[i]=values;
    m.weights=names.map((n,j)=>Object.hasOwn(appearance,n)?appearance[n]:values[j]);
  }
  const materialNames=(model.materials||[]).map(m=>m.name||'');
  const info={prepared,materialNames,fit:stats.garments?stats:undefined,defaults:originalWeights,look:look?.name,version:1,name:name.trim(),rig:base,variants,baseColors};
  if(previous?.human?.warnings){
    const messages=previous.human.warnings;
    check(Array.isArray(messages)&&messages.length<=40&&messages.every(m=>typeof m==='string'&&m.length<=300),'Check the capture warnings.');
    info.human=previous.human;
  }
  model.extras={...model.extras,[key]:info};
  if(args.action!=='openPackage'&&!ctx.inspectOnly){
    await fs.writeJson(output,model);
    check((await fs.stat(output)).size<=128*1024*1024,'Reduce textures to keep the embedded package under 128 MB.');
  }
  job.avatar={...info,look:look?.name,materials:(model.materials||[]).map((m,i)=>m.name||'Material '+i),morphs:solver.expressions,skins:model.skins.length,clips:model.animations?.length||0,...stats};
  job.profile={...base,appearance};
  const warnings=[...(info.human?.warnings||[])];
  if(prepared?.added?.length)warnings.push('Estimated facial shapes assume a Y-up head facing positive Z. Check blinks and lip motion before use.');
  if(stats.maxDistance>.15)warnings.push('Clothing extends well beyond the body. Check alignment and bends.');
  if(!Object.keys(base.faceControls).some(k=>base.faceControls[k]&&/jaw|mouth|eye/i.test(k)))warnings.push('No mouth or eye bindings detected. Add facial controls before dialogue.');
  job.rig={joints:solver.bones.length,bones:solver.bones,warnings,passed:!warnings.length};
  job.map=map;
}
module.exports={prepare,catalog};
