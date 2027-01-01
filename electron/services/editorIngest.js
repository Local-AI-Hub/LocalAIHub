const fs=require('fs-extra'),path=require('path'),{randomUUID}=require('crypto');
const {resolveFfmpegPath,resolveFfprobePath,probeVideoFile}=require('./mediaCompositionService');
const {runCommand}=require('./commandService');
const {assertNoReparsePointTraversal:safe}=require('./pathSafetyService');

async function sequence(first,count,rate,root){
  const match=typeof first==='string'&&/^(.*?)(\d{1,9})(\.(?:png|tiff?|jpe?g|exr))$/i.exec(first);
  if(!match||!Number.isInteger(count)||count<1||count>10000||!/^([a-z]:[\\/])[^<>:"|?*%\x00-\x1f]+$/i.test(first))throw Error('Select a numbered local PNG, TIFF, JPEG or EXR and 1 to 10,000 consecutive frames.');
  const [,prefix,digits,ext]=match,start=Number(digits);
  if(/\d$/.test(prefix))throw Error('Use up to nine frame digits.');
  for(let i=0;i<count;i++){
    const f=prefix+String(start+i).padStart(digits.length,'0')+ext;
    await safe(path.parse(f).root,f);
    if(!await fs.stat(f).then(s=>s.isFile(),()=>false))throw Error('Missing image at frame '+(start+i)+'.');
  }
  // The conform contract accepts display-ready EXR samples. Override the
  // decoder's implicit linear declaration without applying a transfer curve.
  const display=ext.toLowerCase()==='.exr';
  const dest=path.join(root,'editor-assets','sequences',randomUUID()+'.mkv');
  await safe(root,dest);await fs.ensureDir(path.dirname(dest));
  const {width,height}=await probeVideoFile(first),disk=await fs.statfs(root);
  if(width*height>33554432||width*height*8*count+268435456>disk.bavail*disk.bsize)throw Error('Reduce the sequence length or dimensions or free disk space.');
  try{
    await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file','-threads','2','-filter_threads','2',
      '-f','image2','-framerate',require('../shared/editorClock.cjs').text(rate),'-start_number',String(start),'-start_number_range','1','-i',prefix+'%0'+digits.length+'d'+ext,
      '-frames:v',String(count),'-fps_mode','passthrough','-c:v','ffv1','-pix_fmt','gbrap16le',
      ...(display?['-color_range','pc','-colorspace','rgb','-color_primaries','bt709','-color_trc','bt709']:[]),
      '-threads','2',dest],
      {timeoutMs:720000,errorMessage:'Could not conform the numbered frames. Check sizes and compression.'});
    const check=await runCommand(resolveFfprobePath(),['-v','error','-count_packets','-show_entries','stream=nb_read_packets,pix_fmt,color_space,color_transfer,color_primaries,color_range','-of','json',dest]);
    const s=JSON.parse(check.stdout).streams[0];
    if(+s.nb_read_packets!==count||s.pix_fmt!=='gbrap16le')throw Error('The sequence failed frame count or precision verification.');
    if(display&&(s.color_space!=='gbr'||s.color_range!=='pc'||s.color_transfer!=='bt709'||s.color_primaries!=='bt709'))
      throw Error('Could not verify the full-range display RGB tags on the conformed sequence.');
    return dest;
  }catch(e){await fs.remove(dest);throw e;}
}
async function index(doc){
  const camera={};
  const videos=(await require('./editorAssets').inspect(doc)).filter(a=>!a.missing&&a.kind==='video');
  if(videos.length>256)throw Error('Index up to 256 camera files per project.');
  for(const a of videos){
    const st=await fs.stat(a.filePath),stamp=[a.filePath,st.size,st.mtimeMs].join('|');
    if(doc.camera?.[a.id]?.stamp===stamp){camera[a.id]=doc.camera[a.id];continue;}
    const data=await runCommand(resolveFfprobePath(),['-v','error','-protocol_whitelist','file,pipe','-show_entries',
      'stream=codec_type,codec_name,width,height,avg_frame_rate,color_space,color_transfer,color_primaries,pix_fmt,channels:stream_tags=timecode:format=duration:format_tags=timecode,make,model,creation_time,reel_name,com.apple.quicktime.make,com.apple.quicktime.model','-of','json',a.filePath],
      {timeoutMs:15000,errorMessage:'Could not read camera metadata. Check media access.'});
    const {streams,format}=JSON.parse(data.stdout),v=streams.find(s=>s.codec_type==='video');
    if(!v)continue;
    const tags=Object.fromEntries(Object.entries(format?.tags||{}).map(([k,x])=>[k,String(x).slice(0,128)]));
    camera[a.id]={stamp,codec:v.codec_name,size:v.width+'x'+v.height,rate:v.avg_frame_rate,space:v.color_space,transfer:v.color_transfer,primaries:v.color_primaries,pixels:v.pix_fmt,
      duration:format?.duration,channels:streams.filter(s=>s.codec_type==='audio').map(s=>s.channels).slice(0,64),...tags,timecode:streams.find(s=>s.tags?.timecode)?.tags.timecode?.slice(0,32)||tags.timecode};
  }
  doc.camera=camera;
}
module.exports={sequence,index};
