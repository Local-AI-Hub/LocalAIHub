const fs=require('fs-extra'),path=require('path'),os=require('os');
const assert=require('node:assert/strict');
const {randomUUID:id}=require('crypto');
const {execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const effects=require('../electron/shared/layerEffects.cjs');
const ff=args=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true});
async function verify(dir){
  const svc=createEditorProjectService(()=>({projectsRoot:dir,tempRoot:dir}));
  const from=path.join(dir,'bin'),to=path.join(dir,'moved');
  await fs.ensureDir(path.join(from,'audio'));
  const file=name=>path.join(from,name);
  for(const [name,color] of [['base','#808080'],['top','#ff0000']])ff(['-f','lavfi','-i','color='+color+':s=64x32,format=rgba','-frames:v','1',file(name+'.png')]);
  for(const hz of [330,660,880])ff(['-f','lavfi','-i','sine=frequency='+hz+':duration=0.5',file('audio/'+hz+'.wav')]);
  let doc=await svc.create({type:'sceneEditor'});
  async function change(action,params={}){
    const args={action,projectId:doc.id,revision:doc.revision,...params};
    validateArguments('hub_editor_update',args);
    doc=await svc.change(args);
  }
  const batch=(...operations)=>change('batch',{operations});
  await change('importMedia',{folderPath:from});
  assert.equal(doc.media.filter(a=>!a.uses.length).length,5);
  const top=doc.media.find(a=>a.filePath===file('top.png')),tone=doc.media.find(a=>a.kind==='audio');
  const [visual,narration]=doc.sequence.tracks;
  const a=id(),b=id(),tail=id(),place={kind:'placeAsset',assetId:top.id,trackId:visual.id,frames:12};
  await batch({...place,newId:a},{...place,newId:b},{kind:'placeAsset',assetId:tone.id,trackId:narration.id,frames:15,frame:0});
  assert.equal(doc.media.find(x=>x.id===top.id).uses.length,2);
  await change('save');
  const before=doc.recipe,rev=doc.revision;
  await assert.rejects(batch({kind:'splitClip',id:a,frame:5,newId:tail},{kind:'moveClip',id:tail,index:99}));
  assert.equal((await svc.open(doc.id)).revision,rev);
  await batch({kind:'splitClip',id:a,frame:5,newId:tail},{kind:'moveClip',id:tail,index:2},{kind:'trimClip',id:b,frames:8});
  assert(doc.affectedIds.includes(tail));
  assert.deepEqual(doc.sequence.tracks[0].clips.map(c=>[c.id,c.frames]),[[a,5],[b,8],[tail,7]]);
  assert.deepEqual(doc.sequence.tracks[1],before.timeline.tracks[1]);
  await change('undo');assert.deepEqual(doc.recipe,before);
  await fs.move(from,to);doc=await svc.open(doc.id);
  assert(doc.missing&&!doc.missingSource);assert.equal(doc.missingDependencies.length,2);
  await assert.rejects(svc.preview({projectId:doc.id}),/Relink missing project media/);
  await assert.rejects(change('relinkFolder',{fromFolder:from,folderPath:dir}));
  await change('relinkFolder',{fromFolder:from,folderPath:to});
  assert(!doc.missing);assert.equal(doc.media.find(x=>x.id===top.id).uses.length,2);
  assert(doc.sequence.tracks[0].clips.every(c=>c.filePath===path.join(to,'top.png')&&c.assetId===top.id));
  await change('relinkAsset',{assetId:top.id,filePath:await copy('top.png','replacement.png')});
  assert(doc.sequence.tracks[0].clips.every(c=>c.filePath.endsWith('replacement.png')));
  await assert.rejects(svc.change({projectId:doc.id,revision:rev,action:'save'}));
  async function copy(src,dst){const target=path.join(dir,dst);await fs.copy(path.join(to,src),target);return target;}
  doc=await svc.create({type:'photoEditor',filePath:path.join(to,'base.png')});
  await change('importMedia',{files:[path.join(to,'top.png')]});
  const layer=id();await batch({kind:'placeAsset',assetId:doc.media.find(a=>a.filePath.endsWith('top.png')).id,newId:layer});
  const mask={shape:'rectangle',points:[[.25,.25],[.75,.75]],feather:0};
  await batch({kind:'patchLayer',id:layer,patch:{effects:{mask,blend:'multiply',levels:{black:0,white:1,gamma:1},curve:[[0,0],[1,.75]]}}});
  const saved=doc.recipe;await change('save');assert.deepEqual((await svc.open(doc.id)).recipe,saved);
  const out=await renderMediaEdit('photoEditor',doc.asset,doc.recipe,dir);
  const rgba=ff(['-i',out.destinationPath,'-f','rawvideo','-pix_fmt','rgba','pipe:1']);
  const pixel=(x,y)=>[...rgba.subarray(4*(y*64+x),4*(y*64+x)+4)];
  assert(pixel(2,2).slice(0,3).every(v=>Math.abs(v-128)<5),JSON.stringify(pixel(2,2)));
  assert(Math.abs(pixel(32,16)[0]-96)<5&&pixel(32,16)[1]<5,JSON.stringify(pixel(32,16)));
  const locked=structuredClone(doc.recipe);locked.strokes[0].locked=true;await change('edit',{recipe:locked});
  await assert.rejects(batch({kind:'patchLayer',id:layer,patch:{opacity:0}}));
  for(const s of [{shape:'ellipse',points:mask.points},{shape:'freehand',points:[[0,0],[1,0],[.5,1]]},{shape:'color',color:'#ff0000',tolerance:0}]){
    const data=new Uint8Array(9*9*4);
    for(let i=0;i<data.length;i+=4){data[i]=255;data[i+3]=255;}
    effects.processBand(data,9,9,0,{mask:effects.selection(s)});
    assert.equal(data[4*(4*9+4)+3],255);
    const original=data.slice();for(let i=3;i<data.length;i+=4)data[i]=255;
    effects.processBand(data,9,9,0,{mask:effects.selection({...s,invert:true})});
    for(let i=3;i<data.length;i+=4)assert.equal(data[i]+original[i],255);
  }
  const data=Buffer.alloc(11*11*4,255);
  effects.processBand(data,11,11,0,{mask:effects.selection({shape:'all',paint:[{mode:'erase',radius:.4,points:[[.5,.5]]}]})});
  assert.equal(data[4*60+3],0);assert.equal(data[3],255);
  const feather=Buffer.alloc(11*11*4,255);
  effects.processBand(feather,11,11,0,{mask:effects.selection({shape:'rectangle',points:[[.5,0],[1,1]],feather:.3})});
  assert.equal(feather[4*60+3],128);
  effects.processBand(data,11,11,0,{levels:{black:0,white:1,gamma:1}});
  const light=Buffer.from([64,128,192,255]);
  effects.processBand(light,1,1,0,{levels:{black:.25,white:.75,gamma:1}});
  assert(light[0]<3&&light[2]===255);
  for(const [mode,expected] of [['normal',128],['multiply',32],['screen',160],['overlay',64],['darken',64],['lighten',128]]){
    const base=Buffer.from([64,64,64,255]);
    effects.composite(base,Buffer.from([128,128,128,255]),mode);
    assert(Math.abs(base[0]-expected)<=1,mode);
  }
  console.log('Passed media import and relink, missing dependencies, atomic ID edits, undo, locks, selection masks, blend and curve pixel export.');
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'editor-pass-'));try{await verify(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e);process.exitCode=1;});

