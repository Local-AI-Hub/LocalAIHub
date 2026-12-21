const path=require('path'),fs=require('fs-extra');
const {randomUUID}=require('crypto');
const {check}=require('../shared/performance.cjs');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');

function options(a={}){
  const defaults={height:.5,weight:.5,muscle:.5,gender:.5,proportions:.5,roughness:.65,
    skin:'#bf8666',top:'#227787',bottom:'#263654',boots:'#332820',outfit:'long'};
  const result={};
  for(const [k,v] of Object.entries(defaults)){
    const n=a[k]??v;
    check(typeof v==='number'?Number.isFinite(n)&&n>=0&&n<=1:
      k==='outfit'?['short','long'].includes(n):typeof n==='string'&&/^#[0-9a-f]{6}$/i.test(n),'Check character colors, clothing and sliders.');
    result[k]=n;
  }
  return result;
}
function settings(a){
  const {marks={},yaw='auto',gap=0,cutHeight=.28,confirmRepair=false}=a;
  check(['auto',0,90,180,270].includes(yaw)&&marks&&typeof marks==='object'&&!Array.isArray(marks)&&
    Object.entries(marks).every(([k,v])=>['hip','knee','ankle','leg','shoulder','shoulderX','elbow','wrist','elbowZ','wristZ','armDepth','legDepth'].includes(k)&&Number.isFinite(v)&&Math.abs(v)<=2),'Check the orientation and landmark coordinates.');
  check(Number.isFinite(gap)&&gap>=0&&gap<=.08&&Number.isFinite(cutHeight)&&cutHeight>=.01&&cutHeight<=.65&&
    (!gap||confirmRepair===true),'Confirm the foot repair and check the gap and height.');
  check(['auto','T','A'].includes(a.pose??'auto'),'Choose an automatic, A or T pose.');
  return {...options(a.character),pose:a.pose??'auto',marks,yaw,gap,cutHeight,confirmRepair};
}
async function templates(root,a){
  const dir=path.join(root,'character-templates');
  await safe(root,dir);
  await fs.ensureDir(dir);
  if(a.action==='saveCharacter'){
    check(typeof a.name==='string'&&a.name.trim()&&a.name.length<=80,'Name the character template.');
    const row={id:randomUUID(),name:a.name.trim(),character:options(a.character)};
    await fs.writeJson(path.join(dir,row.id+'.json'),row,{flag:'wx'});
    return row;
  }
  const rows=[];
  for(const file of await fs.readdir(dir)){
    if(!/^[a-f0-9-]{36}\.json$/.test(file))continue;
    const target=path.join(dir,file);
    await safe(dir,target);
    const row=await fs.readJson(target).catch(()=>null);
    if(row&&typeof row.name==='string'&&row.id+'.json'===file)
      rows.push({id:row.id,name:row.name,character:options(row.character)});
  }
  return {templates:rows};
}
async function extension(app,dir,signal){
  if(!app||!process.env.APPDATA)return null;
  // Steam can leave several resource directories beside a single executable.
  const active=await require('./blenderService').check(app,signal);
  const versions=[active.version.match(/^\d+\.\d+/)[0]];
  const base=path.join(process.env.APPDATA,'Blender Foundation','Blender');
  for(const version of versions){
    const source=path.join(base,version,'extensions','blender_org','mpfb');
    const manifest=path.join(source,'blender_manifest.toml');
    if(!await fs.pathExists(manifest))continue;
    await safe(base,manifest);
    const text=await fs.readFile(manifest,'utf8');
    if(!/^id\s*=\s*"mpfb"/m.test(text))continue;
    const info={blender:version,version:text.match(/^version\s*=\s*"([^"]+)"/m)?.[1]||'unknown'};
    if(dir){
      const dest=path.join(dir,'user','extensions','blender_org','mpfb');
      await fs.promises.cp(source,dest,{recursive:true,filter:async f=>{
        signal.throwIfAborted();
        return path.basename(f)!=='__pycache__'&&!(await fs.lstat(f)).isSymbolicLink();
      }});
    }
    return info;
  }
  return null;
}
module.exports={settings,extension,templates};
