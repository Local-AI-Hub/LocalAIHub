const {duration,positions,audioTrack}=require('../shared/editorTimeline.cjs');

function gainFilters(c,tr,fps){
  const parts=['volume='+((c.gain??1)*(tr.volume??1))];
  if(c.gainKeys?.length){
    const keys=c.gainKeys;
    let expr=String(keys.at(-1).gain);
    for(let i=keys.length-2;i>=0;i--){
      const a=keys[i],b=keys[i+1];
      expr='if(lt(t,'+b.frame/fps+'),'+a.gain+'+('+((b.gain-a.gain)*fps/(b.frame-a.frame))+')*(t-'+a.frame/fps+'),'+expr+')';
    }
    parts.push("volume='if(lt(t,"+keys[0].frame/fps+"),"+keys[0].gain+","+expr+")':eval=frame");
  }
  if(c.fadeIn)parts.push('afade=t=in:d='+c.fadeIn/fps);
  if(c.fadeOut)parts.push('afade=t=out:st='+(c.frames-c.fadeOut)/fps+':d='+c.fadeOut/fps);
  return parts.join(',');
}
function audible(t,tr){
  return !tr.mute&&(!t.tracks.some(x=>x.solo)||tr.solo);
}
function mixTimeline(t,input,filters,fps,meter=false){
  const total=duration(t);
  const buses=[];
  for(const tr of t.tracks.filter(tr=>audioTrack(tr.kind)&&audible(t,tr))){
    const clips=[];
    for(const {c,at} of positions(tr,t)){
      const start=Math.max(0,at),skip=start-at,end=Math.min(total,at+c.frames);
      if(start>=end)continue;
      const i=input(c.filePath,c.inFrame,c.frames,false,c.loop);
      const delay=Math.round(start*48000/fps);
      filters.push('['+i+':a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,'+gainFilters(c,tr,fps)+',atrim=start='+skip/fps+':end='+(end-at)/fps+',asetpts=PTS-STARTPTS,adelay='+delay+'S:all=1[m'+i+']');
      clips.push('[m'+i+']');
    }
    if(clips.length){
      const label='bus'+buses.length;
      filters.push(clips.join('')+'amix=inputs='+clips.length+':normalize=0,apad,atrim=duration='+total/fps+ '['+label+']');
      buses.push({tr,stream:'['+label+']'});
    }
  }
  const speech=buses.filter(b=>b.tr.kind==='narration'),music=buses.filter(b=>b.tr.kind==='music'&&b.tr.duck);
  if(speech.length&&music.length){
    const keys=speech.map((b,i)=>{
      filters.push(b.stream+'asplit[narrMix'+i+'][key'+i+']');
      b.stream='[narrMix'+i+']';return '[key'+i+']';
    });
    filters.push(keys.join('')+'amix=inputs='+keys.length+':normalize=0,asplit='+music.length+music.map((_,i)=>'[duckKey'+i+']').join(''));
    music.forEach((b,i)=>{
      filters.push(b.stream+'[duckKey'+i+']sidechaincompress=threshold=0.02:ratio=8:attack=15:release=250[ducked'+i+']');
      b.stream='[ducked'+i+']';
    });
  }
  const inputs=['[base]',...buses.map(b=>b.stream)];
  filters.push(inputs.join('')+'amix=inputs='+inputs.length+':duration=first:normalize=0'+(meter?',asplit[preMeter][master];[master]':',')+'alimiter=limit=0.98:latency=1[a]');
}
module.exports={mixTimeline,gainFilters,audible};

