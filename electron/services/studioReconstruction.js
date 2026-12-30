const path=require('path'),fs=require('fs-extra'),os=require('os');
const {check}=require('../shared/performance.cjs');
const {media}=require('./studioMedia');
const {promisify}=require('util');
const exec=promisify(require('child_process').execFile);
const segment=path.join(os.homedir(),'.u2net','u2net.onnx');
const engines=['triposr','rounded','relief','hull'];
async function run(ctx){
  const {args,dir,config,source,signal,job,worker,helper,python}=ctx;
  const {engine='triposr',isolation='auto',depth=.4,threshold=isolation==='subject'?.5:.18,single=false}=args.reconstruction||{};
  check(engines.includes(engine)&&['auto','subject','border','alpha'].includes(isolation)&&[threshold,depth].every(n=>Number.isFinite(n)&&n>0&&n<=1),'Check reconstruction method, thickness and threshold.');
  check(isolation!=='subject'||await fs.pathExists(segment),'Local U²-Net weights are missing. Select automatic or alpha isolation.');
  const files=[],opts=args.reconstruction||{};
  if(args.action==='turntable'){
    const {count=8,start=0,duration}=opts;
    check(engine==='hull'&&Number.isInteger(count)&&count>=3&&count<=16&&Number.isFinite(start)&&start>=0&&Number.isFinite(duration)&&duration>0&&duration<=600,'Choose 3 to 16 views across a single revolution lasting up to 600 seconds.');
    const ref=await require('./performanceService').link(args.filePath);
    check(start+duration<=ref.duration+.001,'Choose a revolution inside the source clip.');
    for(let i=0;i<count;i++){
      job.message='Reading turntable frame '+(i+1)+' of '+count;
      const file=path.join(dir,'view'+i+'.png');
      await exec(require('./mediaCompositionService').resolveFfmpegPath(),['-v','error','-nostdin','-filter_threads','1','-threads','1','-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,avi','-ss',String(start+duration*i/count),'-i',args.filePath,'-frames:v','1','-threads','1','-vf','scale=1024:1024:force_original_aspect_ratio=decrease',file],{signal,windowsHide:true,timeout:45000});
      check(await fs.pathExists(file),'Could not decode a turntable frame.');
      files.push(file);
    }
  }else{
    const list=engine==='hull'?opts.images:[args.filePath];
    check(Array.isArray(list)&&list.length>=(engine==='hull'?2:1)&&list.length<=16,'Choose two to sixteen ordered images for a visual hull.');
    for(const src of list){
      signal.throwIfAborted();
      const {url}=await media(src);
      check(url,'Choose a PNG, JPEG or WebP image.');
      const file=path.join(dir,'view'+files.length+path.extname(src));
      await fs.writeFile(file,Buffer.from(url.split(',')[1],'base64'));
      files.push(file);
    }
  }
  const angles=opts.angles??files.map((_,i)=>(opts.reverse?-1:1)*i*(files.length===2?90:360/files.length));
  check(Array.isArray(angles)&&angles.length===files.length&&angles.every(a=>Number.isFinite(a)&&Math.abs(a)<=3600),'Supply one angle in degrees per view.');
  if(engine==='hull')check(angles.some(a=>Math.abs(Math.sin((a-angles[0])*Math.PI/180))>.15),'Include a side view at a different angle.');
  const cutout=path.join(dir,'cutout.png');
  await fs.writeJson(config,{files,angles,engine,threshold,single:single===true,depth,isolation,segment,cutout,output:source,resolution:args.resolution??96});
  job.preparation=await worker(python,['-I',helper('studio_views.py'),config],signal);
  if(engine!=='triposr')job.benchmark=job.preparation;
  return cutout;
}
module.exports={engines,segment,run};
