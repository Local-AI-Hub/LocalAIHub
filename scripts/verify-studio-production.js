const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('assert/strict');
const {execFileSync}=require('child_process');
const {ffmpegPath,ffprobePath}=require('ffmpeg-ffprobe-static');
const {createStudio}=require('../electron/services/studioService');
const {media,library}=require('../electron/services/studioMedia');
const {settings}=require('../electron/services/studioActions');
const {evaluate}=require('../electron/shared/studio.cjs');
async function test(root){
 const paths={projectsRoot:root,librariesRoot:root,runtimesRoot:root,tempRoot:root,configRoot:root};
 const studio=createStudio(root);
 const image=path.join(root,'image.png'),source=path.join(root,'shape.gltf');
 execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','color=red:s=48x32','-frames:v','1',image]);
 const data=Buffer.from(new Float32Array([-1,0,0,1,0,0,0,1,0,0,1,0,0,0,1,0,0]).buffer);
 await fs.writeFile(path.join(root,'shape.bin'),data);
 const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,0,0],max:[1,1,0]}],bufferViews:[{buffer:0,byteLength:data.length}],buffers:[{byteLength:data.length,uri:'../shape.bin'}]};
 await fs.writeJson(source,doc);
 await assert.rejects(media(source),/beside/);
 doc.bufferViews[0].byteLength=36;
 doc.bufferViews.push({buffer:0,byteOffset:36,byteLength:8},{buffer:0,byteOffset:44,byteLength:24});
 doc.accessors.push({bufferView:1,componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]},{bufferView:2,componentType:5126,count:2,type:'VEC3'});
 doc.animations=[{name:'Slide',samplers:[{input:1,output:2,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:0,path:'translation'}}]}];
 doc.buffers[0].uri='shape.bin';await fs.writeJson(source,doc);
 const packed=await media(source);
 assert(packed.model.buffers[0].uri.startsWith('data:'));
 const {GLTFLoader}=await import('three/examples/jsm/loaders/GLTFLoader.js');
 global.ProgressEvent??=class{};
 const loaded=await new GLTFLoader().parseAsync(packed.model,'');
 assert(loaded.scene.children[0].isMesh);
 const {AnimationMixer}=await import('three');
 const mixer=new AnimationMixer(loaded.scene);
 mixer.clipAction(loaded.animations[0]).play();
 mixer.setTime(.5);
 assert.equal(loaded.scene.children[0].position.x,.5);
 delete doc.buffers[0].uri;
 const json=Buffer.from(JSON.stringify(doc).padEnd(Math.ceil(JSON.stringify(doc).length/4)*4,' '));
 const header=Buffer.alloc(20),chunk=Buffer.alloc(8);
 header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+data.length,8);header.writeUInt32LE(json.length,12);header.write('JSON',16);
 chunk.writeUInt32LE(data.length);chunk.write('BIN',4);
 const glb=path.join(root,'mesh.glb');
 await fs.writeFile(glb,Buffer.concat([header,json,chunk,data]));
 assert.deepEqual((await media(glb)).model.buffers,packed.model.buffers);
 let scene=await studio({action:'create',name:'Practice'});
 scene=await studio({action:'update',projectId:scene.id,revision:1,operations:[
 {op:'add',type:'camera',id:'cam',patch:{position:[0,-6,1],rotation:[90,0,0],focus:6,aperture:4,curve:'smooth',layers:[{id:'shake',name:'Camera drift',mode:'add',enabled:true,weight:.5,start:0,end:4,fadeIn:1,fadeOut:1,tracks:{rotation:[[0,[0,0,0],[.1,.7]],[4,[0,0,1]]]}}],tracks:{position:[[0,[0,-6,1]],[4,[1,-6,1]]]}}},
 {op:'scene',patch:{camera:'cam',light:'soft'}},
 {op:'add',type:'layer',id:'card',patch:{source:image,position:[0,1,1]}},
 {op:'add',type:'asset',id:'mesh',patch:{source:glb,clip:0,texture:image,material:{metalness:.2,roughness:.7}}}
 ]});
 assert.equal(evaluate(scene.objects[0],1).position[0],.15625);
 const lib=(action,args={})=>library({action,projectId:scene.id,revision:scene.revision,objectId:'mesh',...args},paths,studio,{list:async()=>[]});
 for(const kind of ['object','material','lighting'])await lib('savePreset',{kind,name:kind});
 await lib('publish');
 const {presets,entries}=await lib('library');
 assert.equal(presets.length,3);assert.equal(entries.length,1);
 for(const p of presets)scene=await lib('usePreset',{entryId:p.id});
 scene=await lib('attach',{entryId:entries[0].id});
 assert.equal(scene.objects.length,5);
 const {portable}=require('../electron/services/studioMedia');
 const {folderPath}=await portable(root,{projectId:scene.id,revision:scene.revision},studio);
 const manifest=await fs.readJson(path.join(folderPath,'manifest.json'));
 assert(!JSON.stringify(manifest).includes(JSON.stringify(root).slice(1,-1)));
 const restored=await portable(folderPath,{mode:'open'},studio);
 assert.notEqual(restored.id,scene.id);
 assert.equal(restored.objects.length,scene.objects.length);
 assert.deepEqual(restored.missing,[]);
 manifest.objects[1].source='../image.png';
 await fs.writeJson(path.join(folderPath,'manifest.json'),manifest);
 await assert.rejects(portable(folderPath,{mode:'open'},studio),/Invalid portable/);
 const jobs=require('../electron/services/blenderRender').create({paths:()=>paths,worker:path.resolve(process.env.HUB_STUDIO_WORKER||'electron/helpers/blender_scene.py'),ffmpeg:()=>ffmpegPath});
 const app=process.env.BLENDER_EXE?{exe:process.env.BLENDER_EXE}:await require('../electron/services/blenderService').discover(paths);
 assert(app);
 const canceled=jobs.start(app,{studio:structuredClone(scene),settings:settings(scene,{mode:'mp4',end:500})});
 assert(jobs.cancel(canceled.id));
 await jobs.shutdown();
 assert.equal(jobs.status().status,'canceled');
 for(const mode of ['thumbnail','turntable','mp4','still','sequence']){
   const job=jobs.start(app,{studio:structuredClone(scene),settings:settings(scene,{mode,size:160,start:0,end:2,samples:1})});
   while(jobs.busy())await new Promise(r=>setTimeout(r,100));
   const result=jobs.status();
   assert.equal(result.status,'completed',JSON.stringify(result));
   if(result.filePath){
     const stream=JSON.parse(execFileSync(ffprobePath,['-v','error','-show_streams','-of','json',result.filePath])).streams[0];
     assert.equal(stream.width,mode==='thumbnail'?384:160);
     if(result.filePath.endsWith('mp4'))assert.equal(+stream.nb_frames,3);
     if(mode==='still'){
       const pixels=execFileSync(ffmpegPath,['-v','error','-i',result.filePath,'-pix_fmt','rgb24','-f','rawvideo','-']);
       assert(pixels.some((v,i)=>i%3===0&&v>150&&pixels[i+1]<60));
     }
   }else assert.equal((await fs.readdir(result.folder)).filter(f=>f.endsWith('.png')).length,3);
   console.log(mode,'verified');
 }
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-qa-'));try{await test(root);}finally{await fs.remove(root);}})().catch(e=>{console.error(e);process.exitCode=1;});
