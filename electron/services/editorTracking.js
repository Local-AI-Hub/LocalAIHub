const path=require('path');
const fs=require('fs-extra');
const clock=require('../shared/editorClock.cjs');
const {position}=require('../shared/regionTrack.cjs');
const {runCommand}=require('./commandService');
const {resolveFfmpegPath}=require('./mediaCompositionService');

// Translation-only template search on a bounded source proxy. Anchor the
// template to the initial frame so an occlusion cannot train it on a new object.
function follow(bytes,w,h,region,start,count){
  const center=position(region,start);
  let x=Math.round(center.x*w),y=Math.round(center.y*h);
  const dx=Math.max(3,Math.min(30,Math.round(region.rx*w*1.25)));
  const dy=Math.max(3,Math.min(24,Math.round(region.ry*h*1.25)));
  const pixels=[];
  for(let j=-dy;j<=dy;j+=2)for(let i=-dx;i<=dx;i+=2){
    if(x+i>=0&&x+i<w&&y+j>=0&&y+j<h)pixels.push([i,j,bytes[(y+j)*w+x+i]]);
  }
  const values=pixels.map(p=>p[2]);
  if(Math.max(...values)-Math.min(...values)<10)throw Error('Choose a region with a visible edge or texture to track.');
  const keys=[{frame:start,...center}];
  let stopped=false;
  for(let frame=1;frame<count;frame++){
    let best=Infinity,bx=x,by=y;
    for(let v=Math.max(0,y-10);v<=Math.min(h-1,y+10);v++)for(let u=Math.max(0,x-14);u<=Math.min(w-1,x+14);u++){
      let error=0;
      for(const [i,j,value] of pixels){
        error+=u+i<0||u+i>=w||v+j<0||v+j>=h?128:Math.abs(value-bytes[(frame*h+v+j)*w+u+i]);
        if(error>best*pixels.length)break;
      }
      const score=error/pixels.length+.03*Math.hypot(u-x,v-y);
      if(score<best){best=score;bx=u;by=v;}
    }
    if(best>32){stopped=true;break;}
    x=bx;y=by;
    keys.push({frame:start+frame,x:x/w,y:y/h});
  }
  if(keys.length<2)throw Error('The tracker lost the region. Reposition the mask and try a shorter section.');
  return {keys,stopped};
}
async function plate(t,source,args,dir){
  const tl=require('../shared/editorTimeline.cjs'),fx=require('../shared/videoFx.cjs');
  const item=t.tracks.filter(tr=>tr.kind==='overlay').flatMap(tr=>tl.positions(tr,t)).find(({c})=>c.id===args.clipId);
  if(!item?.c.fx?.pin||!Number.isInteger(args.frame)||args.frame<0||args.frame>=item.c.frames)throw Error('Choose a pinned overlay and a frame inside it.');
  const hit=tl.atTime(t,item.at+args.frame),c=hit?.clip;
  if(!c||c.gap||c.freeze||c.speed||c.fx?.ramp||c.fx?.stabilize||tl.keysOf(c).some(k=>k.scale!==1)||hit.offset+hit.local!==item.at+args.frame)
    throw Error('Track a normal-speed main shot without zoom or stabilization. Use manual corner keys for other shots.');
  const file=c.filePath||source.filePath,meta=await require('./mediaCompositionService').probeVideoFile(file);
  const fps=t.settings?.fps||30;
  const shape=t.settings||await require('./mediaCompositionService').probeVideoFile(source.filePath);
  const aspect=shape.rotated?shape.height/shape.width:shape.width/shape.height;
  const w=Math.max(2,2*Math.round(Math.min(160,120*aspect))),h=Math.max(2,2*Math.round(Math.min(120,160/aspect)));
  const view=args.action==='source',out=path.join(dir,view?'plate.jpg':'plate.raw');
  const count=view?1:Math.min(c.frames-hit.local,item.c.frames-args.frame,args.count??32);
  if(!view&&(count<2||count>64||!Number.isInteger(count)||!meta.durationSeconds))throw Error('Track at least two video frames within a single shot.');
  const fit=t.settings?.fit==='cover'?'increase,crop='+w+':'+h:'decrease,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2';
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe',
    ...(meta.durationSeconds?['-ss',String((c.inFrame+hit.local)/fps)]:[]),'-i',file,'-an','-vf',
    (meta.durationSeconds?'fps='+clock.text(fps)+',':'')+'scale='+w+':'+h+':force_original_aspect_ratio='+fit+',setsar=1'+(view?'':',format=gray'),
    '-frames:v',String(count),'-threads','1',...(view?[]:['-f','rawvideo']),out],
    {timeoutMs:90000,errorMessage:'Could not read the background shot for corner tracking.'});
  if(view)return {data:await fs.readFile(out,'base64')};
  const bytes=await fs.readFile(out);
  if(bytes.length!==count*w*h)throw Error('Choose a shorter range within the background shot.');
  const points=fx.corners(item.c.fx.pin,args.frame);
  const tracks=points.map(p=>follow(bytes,w,h,{...p,rx:.035,ry:.045},args.frame,count));
  const keys=[];
  for(let i=0;i<Math.min(...tracks.map(tr=>tr.keys.length));i++){
    try{keys.push({frame:args.frame+i,points:fx.quad(tracks.map(tr=>tr.keys[i]))});}catch{break;}
  }
  if(keys.length<2)throw Error('Tracking lost a corner. Adjust its position manually.');
  return {keys,stopped:keys.length<count};
}
async function sourceFrame(t,source,args,dir){
  const clip=t.tracks.flatMap(tr=>['visual','overlay'].includes(tr.kind)?tr.clips:[]).find(c=>c.id===args.clipId);
  if(!clip||clip.gap||!Number.isInteger(args.frame)||args.frame<0||args.frame>=clip.frames)throw Error('Choose a frame within a picture clip.');
  const file=clip.filePath||source.filePath,fps=t.settings?.fps||30,out=path.join(dir,'source.jpg');
  const video=/\.(mov|mp4|webm|mkv|m4v|avi|wmv|mpe?g)$/i.test(file);
  const offset=clip.inFrame+(clip.freeze?0:Math.floor(clip.fx?.ramp?require('../shared/videoFx.cjs').offset(clip.fx.ramp,args.frame):args.frame*(clip.speed||1)));
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe',...(video?['-ss',String(offset/fps)]:[]),
    '-i',file,'-vf',"scale='min(iw,640)':-2",'-frames:v','1','-threads','1',out],
    {timeoutMs:30000,errorMessage:'Could not load this source frame.'});
  if(!await fs.pathExists(out))throw Error('The selected frame is outside the source.');
  return {data:await fs.readFile(out,'base64')};
}
async function track(t,source,args,dir){
  const clip=t.tracks.flatMap(tr=>tr.clips).find(c=>c.id===args.clipId);
  const start=args.frame,region=args.mode?clip?.fx?.[args.mode]:clip?.grade?.secondary;
  if(!region||clip.fx?.ramp||clip.freeze||(clip.speed&&clip.speed!==1)||!Number.isInteger(start)||start<0||start>=clip.frames-1)
    throw Error('Choose a tracking region on a normal-speed clip before its final frame.');
  const file=clip.filePath||source.filePath;
  if(!/\.(mov|mp4|webm|mkv|m4v|avi|wmv|mpe?g)$/i.test(file))throw Error('Choose a video clip to track.');
  const fps=t.settings?.fps||30,count=Math.min(clip.frames-start,args.count??32);
  if(!Number.isInteger(count)||count<2||count>64)throw Error('Track between 2 and 64 frames at a time.');
  const w=240,h=136,out=path.join(dir,'track.raw');
  await runCommand(resolveFfmpegPath(),['-v','error','-nostdin','-protocol_whitelist','file,pipe','-ss',String(clip.inFrame/fps),'-i',file,
    '-vf','fps='+clock.text(fps)+',trim=start_frame='+start+':end_frame='+(start+count)+',scale='+w+':'+h+',format=gray',
    '-frames:v',String(count),'-an','-f','rawvideo',out],{timeoutMs:90000,errorMessage:'Could not read the selected tracking range.'});
  const data=await fs.readFile(out);
  if(data.length!==w*h*count)throw Error('The tracking range goes beyond the available source frames.');
  return follow(data,w,h,region,start,count);
}
module.exports={plate,sourceFrame,track,follow};
