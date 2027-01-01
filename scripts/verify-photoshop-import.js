const fs=require('fs-extra'),os=require('os'),path=require('path'),assert=require('assert/strict');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {readPlane}=require('../electron/services/photoMatte');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const number=(n,size=4)=>{const b=Buffer.alloc(size);size===8?b.writeBigInt64BE(BigInt(n)):b.writeIntBE(n,0,size);return b;};
const word=n=>number(n,2),join=(...args)=>Buffer.concat(args.map(a=>typeof a==='string'?Buffer.from(a):a));
function fixture(big,mode='norm'){
 const len=n=>number(n,big?8:4);
 const rect=join(number(0),number(0),number(8),number(12));
 const mask=join(rect,Buffer.alloc(4));
 const extra=join(number(20),mask,number(0),Buffer.from([3]),'Ink');
 const plane=v=>join(word(1),...Array(8).fill(number(2,big?4:2)),...Array(8).fill(Buffer.from([245,v])));
 const channels=[plane(240),plane(12),plane(0),join(word(0),Buffer.alloc(48,255),Buffer.alloc(48))];
 const record=join(rect,word(4),...[0,1,2,-2].map((c,i)=>join(word(c),len(channels[i].length))),'8BIM',mode,Buffer.from([128,0,0,0]),number(extra.length),extra);
 const info=join(word(1),record,...channels);
 const section=join(len(info.length),info,number(0));
 return join('8BPS',word(big?2:1),Buffer.alloc(6),word(3),number(8),number(12),word(8),word(3),number(0),number(0),len(section.length),section,word(0),Buffer.alloc(288,55));
}
async function test(root){
 const api=createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
 const open=filePath=>api.create({type:'photoEditor',filePath});
 for(const big of [false,true]){
   const file=path.join(root,big?'source.psb':'source.psd');
   const original=fixture(big);
   await fs.writeFile(file,original);
   let p=await open(file);
   const layer=p.recipe.strokes[0];
   assert.equal(layer.name,'Ink');assert.equal(layer.opacity,128/255);assert(layer.effects.mask);
   const render=async p=>(await readPlane((await renderMediaEdit('photoEditor',p.asset,p.recipe,root)).destinationPath,root)).pixels;
   const pixels=await render(p);assert.equal(pixels[3],128);assert.equal(pixels.at(-1),0);assert(Math.abs(pixels[0]-240)<3);
   const change=(action,fields)=>api.change({action,projectId:p.id,revision:p.revision,...fields});
   const groupId=require('crypto').randomUUID();
   const grouped=await api.create({type:'photoEditor',filePath:p.asset.filePath,recipe:{...p.recipe,strokes:[{...layer,groupId}],groupEffects:{[groupId]:{name:'Test',opacity:1,mask:layer.effects.mask}}}});
   const groupedCopy=await api.change({projectId:grouped.id,revision:grouped.revision,action:big?'exportPsb':'exportPsd'});
   const round=await open(groupedCopy.filePath);
   assert(round.recipe.strokes.at(-1).effects.mask);
   assert(Object.values(round.recipe.groupEffects)[0].mask);
   assert.deepEqual(await render(round),pixels);
   p=await change('batch',{operations:[{kind:'patchLayer',id:layer.id,patch:{opacity:1,effects:{blend:'multiply'}}}]});
   const out=await change(big?'exportPsb':'exportPsd');
   const restored=await open(out.filePath);assert.equal(restored.recipe.strokes.at(-1).effects.blend,'multiply');
   assert.deepEqual(await render(restored),await render(p));
   p=await change('undo');assert.deepEqual(await render(await api.open(p.id)),pixels);
   assert.deepEqual(original,await fs.readFile(file));
   await fs.writeFile(file,fixture(big,'zzzz'));
   const flat=await open(file);assert(flat.importWarnings[0].includes('merged'));assert.equal((await render(flat))[0],55);
   await fs.writeFile(file,original.subarray(0,70));await assert.rejects(open(file));
   original.writeUInt32BE(999999,14);await fs.writeFile(file,original);await assert.rejects(open(file));
 }
 console.log('PSD and PSB RLE, masks, opacity, layer edits, saves, merged fallback and rejection passed');
}
fs.mkdtemp(path.join(os.tmpdir(),'psd-')).then(dir=>test(dir).finally(()=>fs.remove(dir))).catch(e=>{console.error(e.stack?.slice(-800));process.exitCode=1;});
