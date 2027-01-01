const fs=require('fs-extra'),path=require('path'),assert=require('assert/strict');
const archive=path.resolve(process.argv[2]),photo=path.join(archive,'photo');
async function test(root){
 if(!process.argv.includes('--video-only')){
 const api=require('../electron/services/editorProjectService').createEditorProjectService(()=>({projectsRoot:root,tempRoot:root}));
 const folder=(await fs.readdir(photo)).find(n=>n.startsWith('Hub-project-'));
 let p=await api.create({type:'photoEditor',packageFolder:path.join(photo,folder)});
 const saved=await fs.readJson(path.join(photo,'results.json'));
 for(const [i,fill] of ['#FB923C','#2563EB'].entries()){
   const recipe=structuredClone(p.recipe);recipe.strokes.at(-1).fill=fill;
   p=await api.change({projectId:p.id,revision:p.revision,action:'edit',recipe});
   const start=Date.now(),out=await api.preview({projectId:p.id,revision:p.revision});
   console.log('photo',Date.now()-start,out.reusedPlates);
   const hash=require('crypto').createHash('sha256').update(Buffer.from(out.preview.data,'base64')).digest('hex');
   assert.equal(hash,saved.tests[i].data.preview.hash);
 }
 }
 const {audition}=require('../electron/services/editorRange');
 const doc=await fs.readJson(path.join(archive,'project.json')),edited=await fs.readJson(path.join(archive,'reopened.json'));
 for(const d of [doc,edited]){
   const start=Date.now(),out=await audition(d,'baseline',root,{startFrame:13824,endFrame:14256,size:640});
   console.log('isolated 18s',Date.now()-start,out.segments);
   assert.equal(out.segments.hits,d===doc?0:2);
 }
 for(const startFrame of [0,7200,13824]){
   for(const [d,n] of [[doc,144],[doc,432],[edited,432]]){
     const start=Date.now(),r=await audition(d,doc.id,root,{startFrame,endFrame:startFrame+n,size:640,progressive:n===144});
     console.log(startFrame,n,Date.now()-start,r.segments,r.cached);
     const meta=await require('../electron/services/mediaCompositionService').probeVideoFile(r.filePath);
     assert.equal(meta.frameCount,n);
     if(n===144)assert.equal(r.sampleEnd-r.sampleStart,288000);
   }
 }
}
fs.mkdtemp(path.join(require('os').tmpdir(),'hub-scale-')).then(root=>test(root).finally(()=>fs.remove(root))).catch(e=>{console.error(e);process.exitCode=1});
