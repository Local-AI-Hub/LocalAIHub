const fs=require('fs-extra');
const path=require('path');
const {duration}=require('../shared/editorTimeline.cjs');
const {renderSequence}=require('./editorSequenceRender');
const {probeVideoFile}=require('./mediaCompositionService');

// Scope bins hold sample counts, not display brightness. Consumers can use
// log density without losing single-pixel excursions or the underlying data.
function measure(bytes,{width,height,pq}){
  if(bytes.length!==width*height*6)throw Error('Could not measure the requested picture frame.');
  const size=96,grid=()=>Array(size*size).fill(0);
  const waveform=grid(),parade=[grid(),grid(),grid()],vectorscope=grid();
  const kr=pq?.2627:.2126,kb=pq?.0593:.0722;
  const bin=x=>Math.max(0,Math.min(size-1,Math.round(x*(size-1))));
  const min=[1,1,1],max=[0,0,0],mean=[0,0,0];
  for(let i=0;i<width*height;i++){
    const x=bin((i%width)/Math.max(1,width-1));
    const rgb=[0,1,2].map(c=>bytes.readUInt16LE(6*i+2*c)/65535);
    const [r,g,b]=rgb,y=r*kr+g*(1-kr-kb)+b*kb;
    waveform[bin(1-y)*size+x]++;
    vectorscope[bin(.5-(r-y)/(2*(1-kr)))*size+bin(.5+(b-y)/(2*(1-kb)))]++;
    rgb.forEach((v,c)=>{
      parade[c][bin(1-v)*size+x]++;
      min[c]=Math.min(min[c],v);max[c]=Math.max(max[c],v);mean[c]+=v/(width*height);
    });
  }
  return {width,height,size,space:pq?'Rec.2020 PQ':'Rec.709',waveform,parade,vectorscope,min,max,mean};
}
async function inspect(doc,args,root){
  const t=doc.sequence;
  if(args.action==='match'){
    const clean={...doc,sequence:{...t,captions:undefined,subtitleTracks:undefined}};
    const measureAt=frame=>inspect(clean,{action:'scopes',frame},root);
    const source=await measureAt(args.frame),reference=await measureAt(args.referenceFrame);
    if(source.mean.some(v=>v<.01)||reference.mean.some(v=>v<.01))throw Error('Choose shots with measurable signal in all channels.');
    const gain=source.mean.map((v,i)=>Math.max(-1,Math.min(1,Math.log2(reference.mean[i]/v))));
    return {source:source.mean,reference:reference.mean,gain,space:source.space};
  }
  await fs.ensureDir(root);
  const dir=await fs.mkdtemp(path.join(root,'grade-'));
  try{
    if(args.mode==='pin'&&['track','source'].includes(args.action))return await require('./editorTracking').plate(t,doc.asset,args,dir);
    if(args.action==='source')return await require('./editorTracking').sourceFrame(t,doc.asset,args,dir);
    if(args.action==='track')return await require('./editorTracking').track(t,doc.asset,args,dir);
    if(args.action!=='scopes'||!Number.isInteger(args.frame)||args.frame<0||args.frame>=duration(t))
      throw Error('Select a frame inside the sequence for picture scopes.');
    const scope={},file=path.join(dir,'frame.raw');
    await renderSequence(t,doc.asset,await probeVideoFile(doc.asset.filePath),file,{scope,time:args.frame/(t.settings?.fps||30)});
    return measure(await fs.readFile(file),scope);
  }finally{await fs.remove(dir);}
}
module.exports={measure,inspect};
