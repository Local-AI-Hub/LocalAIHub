const {sample}=require('../shared/editorClock.cjs');
const {duration,positions,audioTrack}=require('../shared/editorTimeline.cjs');

const sound=require('../shared/editorSound.cjs');
function inserts(settings){
  if(!settings||settings.bypass)return [];
  const s=sound.sound(settings),chain=[];
  if(s.gate)chain.push('agate=threshold='+10**(s.gate/20)+':ratio=4:attack=3:release=120');
  if(s.lowpass)chain.push('lowpass=f='+s.lowpass);
  if(s.width!=null)chain.push('extrastereo=m='+s.width+':c=0');
  if(s.pan)chain.push('pan=stereo|c0='+Math.min(1,1-s.pan)+'*c0|c1='+Math.min(1,1+s.pan)+'*c1');
  if(s.highpass)chain.push('highpass=f='+s.highpass);
  if(s.hum)for(const n of [1,2,3])chain.push('bandreject=f='+s.hum*n+':t=q:w=20');
  // At 48 kHz afftdn queues two 600-sample hops. Flush the tail before removing latency.
  if(s.noise)chain.push('apad=pad_len=1200','afftdn=nr='+s.noise+':nf='+(s.floor??-50),'atrim=start_sample=1200','asetpts=N/SR/TB');
  if(s.bass)chain.push('bass=f=120:g='+s.bass);
  if(s.mid)chain.push('equalizer=f='+(s.frequency??1500)+':t=q:w=1:g='+s.mid);
  if(s.treble)chain.push('treble=f=6000:g='+s.treble);
  if(s.deess)chain.push('deesser=i='+s.deess/100+':m=0.9');
  if(s.threshold!=null)chain.push('acompressor=threshold='+10**(s.threshold/20)+':ratio='+(s.ratio??4)+':attack='+(s.attack??10)+':release='+(s.release??150));
  return chain.length?['aformat=sample_fmts=fltp',...chain]:chain;
}
function channelMap(c){
  return c.channels?'pan=stereo|c0=c'+c.channels[0]+'|c1=c'+c.channels[1]+',':'';
}
function automate(keys,origin=0){
  if(!keys?.length)return '';
  let expr=String(keys.at(-1).gain);
  for(let j=keys.length-2;j>=0;j--){
    const a=keys[j],b=keys[j+1];
    expr='if(lt(n+'+origin+','+b.sample+'),'+a.gain+'+max(0,n+'+origin+'-'+a.sample+')*('+(b.gain-a.gain)+')/'+(b.sample-a.sample)+','+expr+')';
  }
  return "aeval=exprs='val(ch)*("+expr+")':c=same";
}
function gainFilters(c,tr,fps){
  const parts=[...inserts(c.sound),'volume='+((c.gain??1)*(tr.volume??1))];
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
function mixTimeline(t,input,filters,fps,meter=false,stems=false){
  const total=duration(t);
  const buses=[];
  const samples=sample(total,fps);
  const trackChain=tr=>[...inserts(tr.sound),'apad','atrim=end_sample='+samples,'asetpts=N/SR/TB'].join(',');
  filters.push('[base]'+trackChain(t.tracks[0])+'[pictureSound]');
  buses.push({tr:t.tracks[0],stream:'[pictureSound]'});
  for(const tr of t.tracks.filter(tr=>audioTrack(tr.kind)&&audible(t,tr))){
    const clips=[];
    for(const {c,at} of positions(tr,t)){
      const start=Math.max(0,at),skip=start-at,end=Math.min(total,at+c.frames);
      if(start>=end)continue;
      const edit=c.sampleEdit;
      const i=input(c.filePath,c.inFrame,Math.ceil(c.frames*(c.speed||1))+(edit?fps:0),false,c.loop);
      const extra=[];
      if(c.speed)extra.push('atempo='+Math.sqrt(c.speed),'atempo='+Math.sqrt(c.speed),'apad');
      if(edit){
        const {keys,skip:head,delay:pad,length}=edit;
        extra.push('atrim=start_sample='+head+(length?':end_sample='+(head+length):''),'asetpts=N/SR/TB');
        if(keys.length)extra.push(automate(keys));
        if(pad)extra.push('adelay='+pad+'S:all=1');
      }
      const delay=sample(start,fps);
      filters.push('['+i+':a:'+(c.audioStream??0)+']'+channelMap(c)+'aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,'+(extra.length?extra.join(',')+',':'')+gainFilters(c,tr,fps)+',atrim=start_sample='+sample(skip,fps)+':end_sample='+(sample(skip,fps)+sample(end,fps)-delay)+',asetpts=PTS-STARTPTS,adelay='+delay+'S:all=1[m'+i+']');
      clips.push('[m'+i+']');
    }
    if(clips.length){
      const label='bus'+buses.length;
      filters.push(clips.join('')+'amix=inputs='+clips.length+':normalize=0,'+trackChain(tr)+ '['+label+']');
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
  // Duck keys are upstream of the bus faders. Soloing music retains the dialogue envelope.
  // Post-insert sends fan out once. No bus can feed back into itself.
  for(const [i,b] of [...buses].entries()){
    const sends=Object.entries(b.tr.sends||{}).filter(([name,gain])=>gain&&name!==sound.route(b.tr));
    if(!sends.length)continue;
    const direct='[dry'+i+']';
    filters.push(b.stream+'asplit='+(1+sends.length)+direct+sends.map(([name])=>'[tap'+i+name+']').join(''));
    b.stream=direct;
    for(const [name,gain] of sends){
      const stream='[send'+i+name+']';
      filters.push('[tap'+i+name+']volume='+gain+stream);
      buses.push({tr:{bus:name},stream});
    }
  }
  const mix=t.buses||{},solo=Object.values(mix).some(b=>b.solo);
  const inputs=sound.names(mix).map(name=>{
    const b=mix[name]||{},gain=b.mute||(solo&&!b.solo)?0:b.volume??1;
    const tracks=buses.filter(x=>sound.route(x.tr)===name).map(x=>x.stream);
    const src=tracks.length?tracks.join('')+'amix=inputs='+tracks.length+':normalize=0':
      'anullsrc=r=48000:cl=stereo,atrim=end_sample='+samples;
    filters.push(src+','+[...inserts(b.sound),'aformat=sample_fmts=fltp'].join(',')+',volume='+gain+(b.automation?.length?','+automate(b.automation,t.sampleOrigin):'')+(stems?',asplit[stem'+name+']':'')+'[sum'+name+']');
    return '[sum'+name+']';
  });
  filters.push(inputs.join('')+'amix=inputs='+inputs.length+':duration=first:normalize=0'+
    (stems?'[reference]':(meter?',asplit[preMeter][master];[master]':',')+'alimiter=limit=0.98:latency=1[a]'));
}
module.exports={channelMap,mixTimeline,gainFilters,audible,inserts};
