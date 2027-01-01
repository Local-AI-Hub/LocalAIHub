const assert=require('node:assert/strict');
const fs=require('fs-extra');
const path=require('path');
const os=require('os');
const http=require('http');
const {execFileSync}=require('child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {readPlane}=require('../electron/services/photoMatte');

async function verify(dir){
  process.env.APPDATA=dir;process.env.LOCALAPPDATA=dir;
  const {renderBrushRepair}=require('../electron/services/photoRepairPixels');
  const texture=Buffer.alloc(81*81*4,255);
  for(let y=0;y<81;y++)for(let x=0;x<81;x++){
    const damaged=Math.abs(40-x)<=1&&Math.abs(40-y)<=1;
    texture.fill(damaged?0:(x+y)%2?160:80,4*(81*y+x),4*(81*y+x)+3);
  }
  const repaired=await renderBrushRepair({width:81,height:81,pixels:texture},null,
    {mode:'spot',radius:.06,hardness:1,strokes:[[[.5,.5]]]});
  const center=(40-repaired.rect.top)*repaired.rect.width+40-repaired.rect.left;
  assert.equal(repaired.data[center*4],80);assert.equal(repaired.data[(center+1)*4],160);
  const w=128,h=96,raw=Buffer.alloc(w*h*4);
  const x=84,y=48,donor=24;
  const at=(x,y)=>[x/(w-1),y/(h-1)];
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const texture=i<48?((i+j)%2?20:0):0;
    const red=i<48?50+texture:150;
    const blemish=Math.abs(x-i)<=2&&Math.abs(y-j)<=2;
    raw.set(blemish?[5,5,5,255]:[red,red+5,red+10,255],4*(j*w+i));
  }
  const src=path.join(dir,'original.png');
  function png(pixels,width,height,file){
    execFileSync(ffmpegPath,['-v','error','-y','-f','rawvideo','-pixel_format','rgba','-video_size',width+'x'+height,
      '-i','pipe:0','-frames:v','1',file],{input:pixels,windowsHide:true});
  }
  png(raw,w,h,src);
  let tool,received,invalid=false,onRequest;
  const server=http.createServer(async(request,response)=>{
    try{
      assert.equal(request.url,'/sdapi/v1/img2img');
      const chunks=[];for await(const chunk of request)chunks.push(chunk);
      received=JSON.parse(Buffer.concat(chunks));
      const {width,height,mask,init_images}=received;
      assert(width%8===0&&height%8===0&&width<=512&&height<=512);
      assert.equal(init_images.length,1);
      const file=path.join(dir,'sent-mask.png');
      await fs.writeFile(file,Buffer.from(mask,'base64'));
      const plane=await readPlane(file,dir,true);
      assert(plane.pixels.includes(0)&&plane.pixels.includes(255));
      assert.equal(plane.width,width);assert.equal(plane.height,height);
      if(onRequest)await onRequest();
      const pixels=Buffer.alloc(width*height*4);
      for(let i=0;i<width*height;i++)pixels.set([20,160,240,255],4*i);
      const out=path.join(dir,'gen.png');png(pixels,width,height,out);
      response.end(JSON.stringify({images:[(await fs.readFile(invalid?src:out)).toString('base64')]}));
    }catch(e){response.statusCode=400;response.end(JSON.stringify({detail:e.message}));}
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  const fake={id:'forge',name:'Forge',status:'running',launchUrl:'http://127.0.0.1:'+server.address().port};
  tool=fake;
  try{
    const service=createEditorProjectService(()=>({projectsRoot:dir,tempRoot:dir}),async id=>{assert.equal(id,tool.id);return tool;});
    let doc=await service.create({type:'photoEditor',filePath:src});
    const args=(action,body={})=>({projectId:doc.id,revision:doc.revision,action,...body});
    async function change(action,body){
      const request=args(action,body);validateArguments('hub_editor_update',request);
      doc=await service.change(request);
    }
    const repair=(mode,body)=>change('repair',{repair:{mode,...body}});
    const paint={radius:.065,hardness:1,strokes:[[at(x,y)],[at(x+9,y+12)]]};
    const sample={...paint,sample:at(donor,y),origin:at(x,y)};
    async function render(){
      const output=await renderMediaEdit('photoEditor',doc.asset,doc.recipe,dir);
      return readPlane(output.destinationPath,dir);
    }
    const pixel=(img,i,j)=>Array.from(img.pixels.subarray(4*(j*img.width+i),4*(j*img.width+i)+4));
    await repair('clone',sample);
    let img=await render();
    assert.deepEqual(pixel(img,x,y),[50,55,60,255]);
    assert.deepEqual(pixel(img,x+9,y+12),[70,75,80,255]);
    assert.deepEqual(pixel(img,72,16),[150,155,160,255]);
    await change('undo');assert.deepEqual((await render()).pixels,raw);
    await change('redo');assert.deepEqual((await render()).pixels,img.pixels);
    await change('undo');await repair('heal',sample);
    img=await render();
    assert(pixel(img,x,y)[0]>=125&&pixel(img,x,y)[0]<=160);
    assert(pixel(img,x+1,y)[0]-pixel(img,x,y)[0]>12);
    await change('undo');await repair('spot',paint);img=await render();
    assert.deepEqual(pixel(img,x,y),[150,155,160,255]);
    await change('undo');
    const selection={shape:'ellipse',points:[[.58,.36],[.74,.64]]};
    await change('edit',{recipe:{...doc.recipe,selection}});
    await repair('patch',{sample:at(donor,y)});img=await render();
    assert(pixel(img,x,y)[0]>120);assert.deepEqual(pixel(img,74,35),[150,155,160,255]);
    await change('undo');
    const untouched=doc.recipe;
    await change('edit',{recipe:{...untouched,depth16:{working:'srgb',output:'srgb'}}});
    await assert.rejects(repair('inpaint',{}),/8-bit AI repair/);
    await change('edit',{recipe:{...doc.recipe,depth16:{...doc.recipe.depth16,aiPlate:true}}});
    await repair('inpaint',{prompt:'isolated plate'});
    assert.match(doc.recipe.strokes.at(-1).name,/8-bit sRGB/);
    const deepCopy=await render();
    assert.deepEqual(pixel(deepCopy,x,y),[20,160,240,255]);
    await change('edit',{recipe:untouched});
    await repair('inpaint',{prompt:'repair the paper',strength:.7});
    assert.equal(received.prompt,'repair the paper');assert.equal(received.denoising_strength,.7);
    img=await render();assert.deepEqual(pixel(img,x,y),[20,160,240,255]);
    assert.deepEqual(pixel(img,74,35),[150,155,160,255]);
    const layer=doc.recipe.strokes.at(-1);
    await change('save');assert.deepEqual((await service.open(doc.id)).recipe.strokes.at(-1),layer);
    assert(doc.media.some(m=>m.filePath===layer.filePath&&!m.missing));
    await change('edit',{recipe:{...doc.recipe,crop:{x:.5,y:.25,width:.5,height:.5},delivery:{format:'png',width:128,height:96}}});
    img=await render();assert.deepEqual(pixel(img,40,48),[20,160,240,255]);
    await change('edit',{recipe:{...doc.recipe,strokes:[{...layer,hidden:true}]}});
    assert(pixel(await render(),40,48)[0]<20);
    const placed={...layer,filePath:src,hidden:false,points:[[.1,.1],[.6,.6]]};
    await change('edit',{recipe:{strokes:[placed],selection:{shape:'rectangle',points:[[.35,.35],[.65,.65]]},selectionLayerId:placed.id}});
    const preview=await service.repairSelection({projectId:doc.id,revision:doc.revision});
    const previewFile=path.join(dir,'selection-preview.png');
    await fs.writeFile(previewFile,Buffer.from(preview.split(',')[1],'base64'));
    const previewMask=await readPlane(previewFile,dir,true);
    assert.equal(previewMask.pixels[34*w+45],255);assert.equal(previewMask.pixels[50*w+70],0);
    await repair('inpaint',{});img=await render();
    assert.deepEqual(pixel(img,45,34),[20,160,240,255]);assert.notDeepEqual(pixel(img,70,50),[20,160,240,255]);
    await change('undo');const before=doc.revision;
    invalid=true;await assert.rejects(repair('inpaint',{}),/different image size/);invalid=false;
    const missing=createEditorProjectService(()=>({projectsRoot:dir,tempRoot:dir}),async()=>null);
    for(const backend of ['forge','automatic1111']){
      const status=await missing.inpaintStatus({backend});
      assert.match(status.message,/not installed.*Store.*Library/);
      await assert.rejects(missing.change(args('repair',{repair:{mode:'inpaint',backend}})),e=>e.message===status.message);
    }
    tool={...fake,status:'stopped'};
    assert.match((await service.inpaintStatus({backend:'forge'})).message,/not ready.*Library/);
    await assert.rejects(repair('inpaint',{}),/not ready/);tool=fake;
    assert.match((await service.inpaintStatus({backend:'forge'})).message,/Forge is running/);
    assert.equal((await service.open(doc.id)).revision,before);
    onRequest=async()=>{await change('save');onRequest=null;};
    await assert.rejects(repair('inpaint',{}),/changed during the repair/);
    assert.equal((await service.open(doc.id)).recipe.strokes.length,1);
    if(process.env.HUB_REPAIR_WEBUI_URL){
      const backend=process.env.HUB_REPAIR_WEBUI_ID||'forge';
      tool={...fake,id:backend,name:backend,launchUrl:process.env.HUB_REPAIR_WEBUI_URL};
      const baseline=await render();
      await repair('inpaint',{backend,prompt:'clean paper texture',strength:.7});
      const result=await render();
      assert(result.pixels.some((n,i)=>i%4!==3&&n!==baseline.pixels[i]));
      assert.deepEqual(pixel(result,70,50),pixel(baseline,70,50));
      console.log('Real '+backend+' inference returned an aligned repair layer.');
    }
    assert.deepEqual((await readPlane(src,dir)).pixels,raw);
    console.log('Passed aligned clone, donor texture healing, spot, patch, masked inpaint, placement, crop/export, persistence, undo/redo, invalid backend output and concurrent edits.');
  }finally{await new Promise(ok=>server.close(ok));}
}
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-editor-repair-'));
  try{await verify(dir);}finally{await fs.remove(dir);}
})().catch(e=>{console.error(e);process.exitCode=1;});
