// The interval is [inFrame, inFrame + consumed). A CFR stream count
// is authoritative on its native clock. Different clocks and VFR use time.
function sourceFrames(meta,fps){
 const native=Number(meta.fps),nominal=Number(meta.nominalFps)||native;
 if(Number.isSafeInteger(meta.frameCount)&&meta.frameCount>0&&
    Math.abs(native-fps)<1e-5&&Math.abs(nominal-native)<1e-5)return meta.frameCount;
 const frames=Number(meta.durationSeconds)*fps;
 if(!(frames>0&&Number.isFinite(frames)))throw Error('Could not determine the available source duration.');
 // Match FFmpeg's fps filter (round=near) and the sequence clock.
 // Container durations can be quantized to milliseconds, especially MKV.
 return Math.max(1,Math.round(frames));
}
function consumed(c){
 const amount=c.freeze?1:c.fx?.ramp?require('./videoFx.cjs').offset(c.fx.ramp,c.frames):c.frames*(c.speed||1);
 return Math.ceil(amount-1e-7);
}
function streamFrames(stream,duration,fps){
 const rate=value=>{
  const [n,d]=String(value).split('/').map(Number);
  return d?n/d:0;
 };
 return sourceFrames({durationSeconds:Number(stream?.duration)||duration,frameCount:Number(stream?.nb_frames),
   fps:rate(stream?.avg_frame_rate),nominalFps:rate(stream?.r_frame_rate)},fps);
}
module.exports={sourceFrames,streamFrames,consumed};
