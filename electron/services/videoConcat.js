const { runCommand } = require('./commandService');
const { resolveFfprobePath } = require('./mediaCompositionService');

// Compare decoder configuration too. Identical codec names alone don't imply
// that one MP4 sample description can decode every clip in a concat.
async function inspect(file, signal, muxed=false) {
  const { stdout } = await runCommand(resolveFfprobePath(), [
    '-v','error','-protocol_whitelist','file,pipe','-show_data_hash','sha256',
    '-show_entries','stream=index,codec_type,codec_name,codec_tag_string,profile,level,extradata_hash,width,height,pix_fmt,sample_aspect_ratio,color_space,color_transfer,color_primaries,color_range,field_order,r_frame_rate,avg_frame_rate,time_base,sample_rate,sample_fmt,channels,channel_layout,start_time,duration,nb_frames:stream_side_data=rotation',
    '-of','json',file
  ], { signal, timeoutMs:30000, errorMessage:'Could not read the clip tracks.' });
  const streams = JSON.parse(stdout).streams;
  const [video,audio] = streams || [];
  const duration = Number(video?.duration);
  const incompatible = reason => { throw new Error('Video Stitch needs matching MP4 clips (' + reason + '). Normalize the video collection first.'); };
  if (video?.codec_type !== 'video' || streams.length > 2 || (audio && audio.codec_type !== 'audio')) incompatible('track order or count');
  if (!(duration > 0) || !(Math.abs(Number(video.start_time)) <= (muxed ? .03 : .001))) incompatible('video timing');
  if (audio && (!(Math.abs(Number(audio.duration) - duration) <= .05) ||
    !(Math.abs(Number(audio.start_time)) <= .03))) incompatible('audio timing');
  const signature = JSON.stringify(streams.map(({duration,start_time,nb_frames,...format}) => format));
  return { video, audio, duration, signature };
}

async function validate(file, inputs, signal) {
  const output = await inspect(file,signal,true);
  const duration = inputs.reduce((sum,x) => sum+x.duration,0);
  const frames = inputs.reduce((sum,x) => sum+Number(x.video.nb_frames),0);
  const first = inputs[0];
  if (Math.abs(output.duration-duration) > .05 || (frames && Number(output.video.nb_frames)!==frames) ||
      output.video.codec_name!==first.video.codec_name || output.video.width!==first.video.width || output.video.height!==first.video.height ||
      !!output.audio !== !!first.audio || output.audio?.sample_rate !== first.audio?.sample_rate ||
      output.audio?.channels !== first.audio?.channels) {
    throw new Error('Video Stitch could not verify the output timing, frame count or audio tracks. Normalize the clips and try again.');
  }
  return output;
}
module.exports = { inspect, validate };
