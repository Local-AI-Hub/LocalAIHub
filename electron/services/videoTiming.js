const {runCommand}=require('./commandService');

function rate(text){
  const [n,d]=String(text).split('/').map(Number);
  return d?n/d:0;
}

// Some VFR MP4s describe decode duration rather than the last presentation
// time. Read a bounded packet tail only for suspect streams. Ordinary CFR
// files incur no extra process startup. No media is decoded or modified.
async function presentationDuration(file,video,containerDuration,ffprobe){
  const duration=Number(video?.duration)||Number(containerDuration)||0;
  const native=rate(video?.avg_frame_rate),nominal=rate(video?.r_frame_rate);
  if(!video||!duration||!nominal||!native)return duration;
  const count=Number(video.nb_frames);
  if(Math.abs(native-nominal)<1e-5&&(!count||Math.round(duration*native)===count))return duration;
  const start=Number(video.start_time)||0;
  try{
    const from=Math.max(0,start+duration-3);
    const {stdout}=await runCommand(ffprobe,['-v','error','-protocol_whitelist','file,pipe',
      '-read_intervals',from+'%+#4096','-select_streams','v:0','-show_entries','packet=pts_time,duration_time',
      '-of','json',file],{timeoutMs:15000,errorMessage:'Could not verify the final video timestamp.'});
    const rows=JSON.parse(stdout).packets;
    if(!rows?.length||rows.length>=4096)return duration;
    let last=-Infinity,length=0;
    for(const packet of rows){
      const pts=Number(packet.pts_time);
      if(pts>last){last=pts;length=Number(packet.duration_time);}
    }
    const end=last-start+length;
    if(length>0&&Number.isFinite(end)&&end>0)return end;
  }catch{/* Non-seekable sources still have their declared timing. */}
  return duration;
}
function variableRate(v){
  const a=rate(v.avg_frame_rate),r=rate(v.r_frame_rate);
  return !!(r&&(!a||Math.abs(a-r)>1e-5||v.nb_frames&&Number(v.duration)>0&&Math.round(a*Number(v.duration))!==Number(v.nb_frames)));
}
// Hold the previous presentation through a long gap, including a trim inside that gap.
function conform(rate,offset){
  return 'setpts=PTS-STARTPTS,fps=fps='+rate+':round=up:start_time=0,trim=start_frame='+offset+',setpts=PTS-STARTPTS';
}
// Matroska often reports identical nominal and average rates even across
// large gaps. Check a bounded packet prefix in presentation order.
async function detect(file,v,ffprobe,signal){
  if(variableRate(v))return true;
  const fps=rate(v.r_frame_rate);
  if(!fps||v.nb_frames||!/\.(mkv|webm)$/i.test(file))return false;
  try{
    const {stdout}=await runCommand(ffprobe,['-v','error','-protocol_whitelist','file,pipe','-read_intervals','%+#256','-select_streams','v:0','-show_entries','packet=pts_time','-of','json',file],{signal,timeoutMs:10000});
    const pts=JSON.parse(stdout).packets.map(p=>Number(p.pts_time)).filter(Number.isFinite).sort((a,b)=>a-b);
    if(pts.length===256)pts.splice(-16);
    return pts.some((v,i)=>i>0&&Math.abs(v-pts[i-1]-1/fps)>Math.max(.002,0.1/fps));
  }catch{signal?.throwIfAborted();return false;}
}
module.exports={detect,presentationDuration,variableRate,conform};
