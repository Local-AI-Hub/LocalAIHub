const assert=require('assert/strict');
const fs=require('fs-extra'),os=require('os'),path=require('path');
const {execFileSync}=require('child_process');
const {resolveFfmpegPath,probeVideoFile}=require('../electron/services/mediaCompositionService');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const ff=(...a)=>execFileSync(resolveFfmpegPath(),['-v','error',...a],{maxBuffer:4194304});
async function verify(dir){
  const api=createEditorProjectService(()=>({projectsRoot:dir,tempRoot:dir}));
  const create=filePath=>api.create({type:'photoEditor',filePath});
  function update(doc,action,extra={}){
    const args={projectId:doc.id,revision:doc.revision,action,...extra};
    validateArguments('hub_editor_update',args);
    return api.change(args);
  }
  const edit=(doc,values)=>update(doc,'edit',{recipe:{...doc.recipe,...values}});
  const ramp=path.join(dir,'ramp.tiff'),raw=path.join(dir,'samples');
  const samples=Buffer.alloc(1024*8*8);
  for(let i=0;i<8192;i++)for(let c=0;c<4;c++)samples.writeUInt16LE(c===3?65535:i%1024*64,i*8+c*2);
  await fs.writeFile(raw,samples);
  ff('-f','rawvideo','-pixel_format','rgba64le','-video_size','1024x8','-i',raw,ramp);
  let doc=await create(ramp);
  doc=await edit(doc,{adjustments:{brightness:.01},sourceFilters:[{type:'exposure',amount:-.25}]});
  for(const action of ['exportTiff','exportExr']){
    const out=await update(doc,action);
    const b=ff('-i',out.filePath,'-pix_fmt','rgba64le','-f','rawvideo','-');
    const levels=new Set(Array.from({length:1024},(_,i)=>b.readUInt16LE(i*8)));
    console.log(action,out.note,levels.size);
    assert(levels.size>950);
  }
  const left={shape:'rectangle',points:[[0,0],[.5,1]]};
  doc=await edit(doc,{sourceEffects:{levels:{gamma:1.1}},strokes:[
    {shape:'image',filePath:ramp,points:[[0,0],[1,1]],width:.01,color:'#ffffff',
      effects:{mask:left,blend:'screen'},filters:[{type:'invert',amount:.25,mask:left}]}],
    imageSize:{width:1000,height:10},canvasSize:{width:1004,height:12}});
  const masked=await update(doc,'exportTiff');
  const decoded=ff('-i',masked.filePath,'-pix_fmt','rgba64le','-f','rawvideo','-');
  assert.equal(decoded.length,1004*12*8);
  assert.equal(decoded.readUInt16LE(6),0);
  assert(new Set(Array.from({length:990},(_,i)=>decoded.readUInt16LE((1004*5+5+i)*8))).size>700);
  const file=path.join(dir,'base.png'),ink=path.join(dir,'ink.png');
  for(const [f,col] of [[file,'0x112233'],[ink,'0x884422']])ff('-f','lavfi','-i','color='+col+':s=32x24,format=rgba','-frames:v','1',f);
  const layer={shape:'image',name:'Ink',color:'#123456',width:.01,filePath:ink,points:[[0,0],[1,1]],opacity:.5};
  doc=await edit(await create(file),{strokes:[layer,{...layer,hidden:true,name:'Spare'}]});
  for(const action of ['exportPsd','exportPsb']){
    const out=await update(doc,action);
    const b=await fs.readFile(out.filePath);
    const big=action==='exportPsb',n=big?8:4;
    assert.equal(b.readUInt16BE(4),big?2:1);
    const section=34+b.readUInt32BE(30);
    assert.equal(b.readUInt16BE(38),1039);
    assert.equal(b.readInt16BE(section+2*n),-3);
    let p=section+2+2*n;
    for(let i=0;i<3;i++){
      assert.equal(b.readUInt16BE(p+16),4);
      assert.deepEqual([0,1,2,3].map(j=>b.readInt16BE(p+18+j*(2+n))),[0,1,2,-1]);
      p+=18+4*(2+n);
      assert.equal(b[p+8],i?128:255);
      assert.equal(b[p+10],i===2?2:0);
      p+=12;
      const size=b.readUInt32BE(p);
      assert.equal(b.toString('ascii',p+13,p+13+b[p+12]),['Source','Ink','Spare'][i]);
      p+=size+4;
    }
    for(const c of [17,34,51,255,136,68,34,255,136,68,34,255]){
      assert(b.subarray(p+2,p+770).equals(Buffer.alloc(768,c)));p+=770;
    }
    const offset=section+n+(big?Number(b.readBigUInt64BE(section)):b.readUInt32BE(section));
    assert.equal(offset,p+4);
    assert.equal(b.readUInt16BE(offset),0);
    assert.equal(b.length,offset+2+4*768);
    for(const [i,c] of [77,51,42,255].entries())assert(b.subarray(offset+2+i*768,offset+2+(i+1)*768).equals(Buffer.alloc(768,c)));
    if(big){console.log('PSB layers and merged planes passed');continue;}
    const merged=ff('-i',out.filePath,'-pix_fmt','rgba','-f','rawvideo','-');
    assert.deepEqual([...merged.subarray(0,4)],[77,51,42,255]);
    console.log(action,'channels, metadata and independent composite decode passed');
  }
  await assert.rejects(update({...doc,revision:1},'exportPsb'),/revision/);
  const raster=await edit(doc,{strokes:[{color:'#ff0000',width:.02,points:[[0,0],[1,1]]}]});
  const fallback=await update(raster,'exportTiff',{allow8Bit:true});
  assert.match(fallback.note,/8-bit render/);
  assert.equal((await probeVideoFile(fallback.filePath)).width,32);
  await fs.remove(ink);
  const missing=await update(raster,'undo');
  await assert.rejects(update(missing,'exportPsd'),/missing|relink/i);
  const strokes=Array.from({length:105},(_,i)=>({color:'#ff0000',width:.002,points:Array.from({length:82},(_,j)=>[(j+1)/100,(i+1)/110])}));
  const size={width:8256,height:5504};
  const large=path.join(dir,'large.png');
  ff('-f','lavfi','-i','color=black:s=8256x5504','-frames:v','1','-threads','1',large);
  doc=await edit(await create(large),{strokes,imageSize:size,canvasSize:size,delivery:{...size,format:'png',quality:100}});
  doc=await update(doc,'undo');doc=await update(doc,'redo');doc=await update(doc,'save');
  doc=await api.open(doc.id);assert.equal(doc.recipe.strokes.length,105);
  await assert.rejects(update(doc,'exportTiff'),/8-bit/);
  const run=update(doc,'exportPsb');
  const timer=setInterval(async()=>{
    const {message}=await api.handoffStatus({projectId:doc.id});
    if(message.startsWith('Wrote layer '))await api.handoffStatus({projectId:doc.id,cancel:true});
  },40);
  try{await assert.rejects(run,/canceled/);}finally{clearInterval(timer);}
  assert(!(await fs.readdir(dir)).some(n=>n.startsWith('photo-handoff-')));
  const out=await renderMediaEdit('photoEditor',doc.asset,doc.recipe,dir);
  const m=await probeVideoFile(out.destinationPath);
  assert.equal(m.width,8256);assert.equal(m.height,5504);
  const linked=await edit(await create(large),{strokes:[{shape:'linked',projectId:doc.id,width:.01,color:'#ffffff',
    points:[[0,0],[1,1]],filters:[{type:'invert',amount:1,mask:left}]}]});
  const psb=await update(linked,'exportPsb');
  assert((await fs.stat(psb.filePath)).size>500000000);
  console.log('Large render, history and cancellation passed. Node peak MiB',process.resourceUsage().maxRSS/1024);
}
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-photo-test-'));
  try{await verify(dir);}finally{if(process.env.KEEP_HANDOFF)console.log(dir);else await fs.remove(dir);}
})().catch(e=>{console.error(e);process.exitCode=1;});
