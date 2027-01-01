const fs=require('fs-extra'),os=require('os'),path=require('path'),assert=require('assert/strict');
const {renderMediaEdit}=require('../electron/services/mediaEditorService');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {execFileSync}=require('child_process');
const {createHash}=require('crypto');
async function test(dir){
 for(const [w,h,n] of [[3840,2160,100],[6000,4000,30]]){
   const filePath=path.join(dir,w+'.png');
   execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','testsrc2=s='+w+'x'+h,'-frames:v','1','-threads','2',filePath],{windowsHide:true});
   const recipe={strokes:Array.from({length:n},(_,i)=>({shape:'adjustment',points:[[0,0]],width:.01,color:'#ffffff',filters:[{type:i%2?'contrast':'exposure',amount:i%2?-.01:.01}]}))};
   async function run(label,enabled){
     const preview={dependencies:[filePath]};
     const start=Date.now();
     const out=await renderMediaEdit('photoEditor',{kind:'image',filePath},recipe,dir,null,undefined,enabled?{preview,cache:new Map(),parents:[],dir,storage:{bytes:0}}:undefined);
     console.log(w,n,label,Date.now()-start,'ms',preview.reused||0,'reused',process.resourceUsage().maxRSS/1024,'MiB');
     return createHash('sha256').update(await fs.readFile(out.destinationPath)).digest('hex');
   }
   const original=await run('cold',true);
   recipe.strokes[n-1].filters[0].amount=.7;
   const edit=await run('edit',true);
   assert.notEqual(original,edit);assert.equal(edit,await run('uncached',false));
 }
}
fs.mkdtemp(path.join(os.tmpdir(),'tiles-')).then(dir=>test(dir).finally(()=>fs.remove(dir))).catch(e=>{console.error(e);process.exitCode=1;});
