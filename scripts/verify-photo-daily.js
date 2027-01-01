const assert=require('node:assert/strict'),fs=require('fs-extra'),os=require('os'),path=require('path');
const {randomUUID:id}=require('crypto');
const {validateArguments}=require('../electron/agent/contracts.cjs');
const {validateRecipe}=require('../electron/shared/mediaEdits.cjs');
const {createEditorProjectService}=require('../electron/services/editorProjectService');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {png,filterStack,withProjects}=require('../electron/services/photoCompositeService');
const {readPlane}=require('../electron/services/photoMatte');
const fx=require('../electron/shared/layerEffects.cjs');
async function test(root){
  const w=320,h=180,config=()=>({tempRoot:root,projectsRoot:root});
  let api=createEditorProjectService(config);
  const image=path.join(root,'original.png'),buf=Buffer.alloc(w*h*4);
  for(let i=0;i<buf.length;i+=4)buf.set([60,80,100,255],i);
  await png(image,buf,w,h);
  const original=await fs.readFile(image);
  const groupId=id(),rect=(a,b)=>({shape:'rectangle',points:[[a,0],[b,1]]});
  const mask={...rect(.1,.5),expand:2,combine:[{op:'add',selection:rect(.4,.9)},{op:'subtract',selection:rect(.3,.4)},{op:'intersect',selection:rect(0,.8)}]};
  const shape=(kind,attrs)=>({id:id(),shape:kind,color:'#ffffff',width:.01,points:[[0,0],[1,1]],...attrs});
  const fg=shape('rectangle',{groupId,fill:'#ff0000',noStroke:true,effects:{mask:rect(0,.75)}});
  const ink=shape('adjustment',{groupId,effects:{mask:rect(.5,1)},filters:[{type:'invert'}]});
  const group={mask,opacity:.5,outline:{radius:3,color:'#ffff00'}};
  const recipe={strokes:[fg,ink],groupEffects:{[groupId]:group},selection:mask};
  let p=await api.create({type:'photoEditor',filePath:image,recipe});
  async function change(action,fields={}){
    const args={projectId:p.id,revision:p.revision,action,...fields};
    validateArguments('hub_editor_update',args);
    const out=await api.change(args);if(out.recipe)p=out;return out;
  }
  async function render(recipe=p.recipe){
    const result=await withProjects(i=>api.open(i),()=>renderMediaEdit('photoEditor',p.asset,recipe,root));
    return (await readPlane(result.destinationPath,root)).pixels;
  }
  const pixel=(b,x,y=90)=>Array.from(b.subarray((y*w+x)*4,(y*w+x)*4+4));
  const a=await render();
  for(const [x,value] of [[20,[60,80,100]],[31,[158,40,50]],[60,[158,40,50]],[110,[60,80,100]],[186,[30,168,178]],[265,[60,80,100]],[28,[158,168,50]]]){
    const sample=pixel(a,x);assert(value.every((v,i)=>Math.abs(v-sample[i])<=1),x+' '+sample);
  }
  const view=await api.compositeView({projectId:p.id,revision:p.revision}),preview=path.join(root,'view.png');
  await fs.writeFile(preview,Buffer.from(view.url.split(',')[1],'base64'));
  const decoded=await readPlane(preview,root);
  assert.deepEqual(decoded.pixels,a);
  await change('save');api=createEditorProjectService(config);p=await api.open(p.id);
  assert.deepEqual(await render(),a);
  await change('edit',{recipe:{...p.recipe,groupEffects:undefined}});
  assert.notDeepEqual(await render(),a);
  await change('undo');assert.deepEqual(await render(),a);await change('redo');await change('undo');
  const linked=await change('makeLinked',{layerIds:[fg.id,ink.id]});
  assert.equal(linked.recipe.strokes.length,1);
  assert.deepEqual(await render(),a);
  const pkg=await change('packageProject',{folderPath:root});
  const collected=await api.create({type:'photoEditor',packageFolder:pkg.folderPath});
  assert.deepEqual(await render(collected.recipe),a);
  const child=p.recipe.strokes[0];
  assert.deepEqual(pixel(await render({strokes:[{...child,effects:{mask:rect(.5,1)}}]}),60),[60,80,100,255]);
  const title=shape('text',{points:[[.1,.08]],font:'Arial',fontSize:.12,text:'Title\nTest',bold:true,italic:true,underline:true,paragraphSpacing:14,
    effects:{mask:rect(0,.7),glow:{radius:4,color:'#00ff00'},shadow:{radius:4,x:15,y:7,color:'#0000ff'}}});
  const text=await render({sourceOpacity:0,strokes:[title]});
  const accent=await render({sourceOpacity:0,strokes:[{...title,bold:false,emphasis:{word:'Title',color:'#ff0000',bold:true}}]});
  assert(accent.some((v,i)=>i%4===0&&v>220&&accent[i+1]<20&&accent[i+3]>200));
  assert(text.some((v,i)=>i%4===3&&v>220));
  assert(text.some((v,i)=>i%4===1&&v>200&&text[i-1]<50));
  assert(text.some((v,i)=>i%4===2&&v>200&&text[i-1]<50));
  const brush=shape('brush',{points:[[.1,.5],[.9,.5]],width:.04,effects:{mask:rect(0,.5),fillOpacity:.4}});
  const paint=await render({sourceOpacity:0,strokes:[brush]});
  assert(Math.abs(pixel(paint,65)[3]-102)<=1&&pixel(paint,235)[3]===0);
  const noise=Buffer.from(buf);
  for(let i=0;i<noise.length;i+=4)noise[i]=noise[i+1]=noise[i+2]=i%8?108:92;
  const detail=async type=>{
    const b=Buffer.from(noise);
    await filterStack(b,require('../electron/shared/photoComposite.cjs').stack([{type,amount:1,radius:1}]),w,h,root);
    return pixel(b,31)[0]-pixel(b,32)[0];
  };
  assert(await detail('denoise')<16);assert(await detail('sharpen')>16);assert(await detail('localContrast')>16);
  const base=Buffer.from([80,60,120,255]),front=Buffer.from([190,210,20,255]);
  for(const mode of fx.modes){
    const b=Buffer.from(base);fx.composite(b,front,mode);assert.equal(b[3],255);
    if(mode==='difference')assert.deepEqual([...b],[110,150,100,255]);
    if(mode==='color')assert(Math.abs(.3*b[0]+.59*b[1]+.11*b[2]-72.6)<1);
  }
  for(const bad of [{strokes:[fg,shape('line'),ink],groupEffects:recipe.groupEffects},{sourceEffects:{outline:{radius:500}}},{selection:{shape:'all',combine:[{op:'invalid'}]}},{sourceFilters:[{type:'sharpen',radius:0}]}])
    assert.throws(()=>validateRecipe('photoEditor',bad));
  assert.deepEqual(await fs.readFile(image),original);
  const wide=2048,tall=1152,large=Buffer.alloc(wide*tall*4,128);
  const start=Date.now();
  await filterStack(large,require('../electron/shared/photoComposite.cjs').stack([{type:'denoise'},{type:'localContrast'},{type:'sharpen'}]),wide,tall,root);
  assert.equal(large[0],128);
  console.log('2.36 MP three detail filters (ms)',Date.now()-start,'Node peak MiB',process.resourceUsage().maxRSS/1024);
  console.log('Daily photo pixels, preview, group isolation, history, links, typography, detail filters and invalid settings passed.');
}
fs.mkdtemp(path.join(os.tmpdir(),'daily-')).then(root=>test(root).finally(()=>fs.remove(root))).catch(e=>{console.error(e.message.slice(0,500),e.stderr,e.stack?.slice(-500));process.exitCode=1;});
