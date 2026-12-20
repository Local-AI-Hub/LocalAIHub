// Make numbered reference sheets without copying sound or modifying the input.
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {execFileSync}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs');
const [file,dir,start='0',duration='5',rate='4']=process.argv.slice(2);
if(!file||!dir||![start,duration,rate].every(v=>Number.isFinite(+v))||+start<0||+duration<=0||+duration>120||+rate<1||+rate>30)
  throw Error('Supply video, new directory, start seconds, duration (up to 120 seconds) and samples per second (1 to 30).');
fs.mkdirSync(dir);
execFileSync(ffmpegPath,['-v','error','-nostdin','-n','-ss',String(+start),'-i',path.resolve(file),'-an','-vf',
  'trim=duration='+(+duration)+',setpts=PTS-STARTPTS,fps='+(+rate)+',scale=320:320:force_original_aspect_ratio=decrease,pad=320:320:(ow-iw)/2:(oh-ih)/2,tile=4x3:padding=2',
  '-fps_mode','passthrough','-q:v','2',path.resolve(dir,'sheet-%03d.jpg')],{stdio:'inherit'});
if(!fs.readdirSync(dir).length)throw Error('No frames found. Check the selected interval.');
fs.writeFileSync(path.join(dir,'sampling.json'),JSON.stringify({start:+start,duration:+duration,rate:+rate,perSheet:12},null,2));
