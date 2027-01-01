const clock=require('../shared/editorClock.cjs');
const {keysOf,layerTrack}=require('../shared/editorTimeline.cjs');
const fs=require('fs-extra');
const path=require('path');

function expression(clip,field,frame){
  const keys=keysOf(clip);
  let value=String(keys.at(-1)[field]);
  for(let i=keys.length-2;i>=0;i--){
    const a=keys[i],b=keys[i+1],diff=b[field]-a[field];
    const p='clip(('+frame+'-'+a.frame+')/'+(b.frame-a.frame)+',0,1)';
    const weight={linear:p,hold:'0',smooth:p+'*'+p+'*(3-2*'+p+')',easeIn:p+'*'+p,easeOut:p+'*(2-'+p+')'}[a.ease];
    const segment=diff&&a.ease!=='hold'?a[field]+'+('+diff+')*'+weight:String(a[field]);
    value=value===segment?value:'if(lt('+frame+','+b.frame+'),'+segment+','+value+')';
  }
  return value;
}
function joinVisuals(clips,filters,fps){
  let stream='v0',offset=clips[0].frames;
  for(let i=1;i<clips.length;i++){
    const transition=clips[i].transition,next='join'+i;
    if(transition){
      const d=transition.frames/fps;
      filters.push('['+stream+']settb='+clock.base(fps)+'[tail'+i+']',
        '[v'+i+']settb='+clock.base(fps)+'[in'+i+']',
        '[tail'+i+'][in'+i+']xfade=transition='+transition.type+':duration='+d+':offset='+offset/fps+'['+next+']');
    }else filters.push('['+stream+'][v'+i+']concat=n=2:v=1:a=0['+next+']');
    stream=next;offset+=clips[i].frames;
  }
  return stream;
}
async function addLayers(t,stream,ctx){
  const {filters,input,generated,w,h,fps,dir,image,high,working,managed}=ctx;
  let count=0;
  for(const track of t.tracks.filter(tr=>layerTrack(tr.kind)))for(const c of track.clips){
    const tag='layer'+count++,local='(round(t*'+fps+')-'+c.at+')';
    let i,chain,sampling,meta;
    if(track.kind==='title'){
      const filename=tag+'.txt';
      await fs.writeFile(path.join(dir,filename),c.text);
      i=generated('color=c=black@0:s='+w+'x'+h+':r='+clock.text(fps)+',format=rgba',c.frames);
      chain="drawtext=textfile="+filename+":expansion=none:font=Arial:fontsize="+Math.round(h*c.fontSize)+":fontcolor="+c.color.replace('#','0x')+":x=(w-tw)/2:y=(h-th)/2";
      if(c.design)chain=chain.replace('font=Arial','font='+c.design.font)+':box=1:boxcolor=0x'+c.design.box.slice(1)+'@'+c.design.opacity+':boxborderw='+Math.round(c.design.padding*h/100);
    }else{
      const still=image.test(c.filePath);
      if(!still)meta=await ctx.probeClip(c.filePath);
      const conform=!still&&(c.timestampConform||meta.variableRate);
      const ramp=c.fx?.ramp;
      const needed=require('../shared/sourceFrames.cjs').consumed(c)+(ramp?3:c.freeze?2:0);
      i=input(c.filePath,conform?0:c.inFrame,needed+(conform?c.inFrame:0),still);
      sampling=conform?require('./videoTiming').conform(clock.text(fps),c.inFrame):'fps='+clock.text(fps);
      if(ramp)sampling=(conform?sampling+',':'')+require('./editorFx').retime(ramp,fps,c.frames);
      else if(c.freeze)sampling+=',trim=end_frame=1,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop='+c.frames;
      else if(c.speed)sampling+=',fps=fps='+clock.text(fps)+'/'+c.speed+':round=up,settb='+clock.base(fps)+',setpts=N,tpad=stop_mode=clone:stop=2';
      chain=sampling+(c.correction?',eq=brightness='+c.correction.brightness+':contrast='+c.correction.contrast+':saturation='+c.correction.saturation:'')+',format=rgba,scale='+w+':'+h+':force_original_aspect_ratio=decrease';
    }
    const size=expression(c,'scale','n');
    if(high){
      const title=track.kind==='title';
      chain=title?chain:sampling;
      if(managed||meta?.displayPlate)chain+=','+await require('./gradeTransform').gradeChain(title?{input:'srgb'}:c.grade,working,dir,c.fx,ctx.monitor);
      if(c.fx?.stabilize||c.fx?.lens)chain+=require('./editorFx').warp(c.fx);
      if(!title)chain+=',scale='+w+':'+h+(c.fx?.pin?require('./editorFx').warp(c.fx):':force_original_aspect_ratio=decrease');
      if(ctx.display&&!managed&&!meta?.displayPlate)chain+=',scale=out_color_matrix=bt709:out_range=limited';
      chain+=',format='+high.format+high.transform(c,false);
    }
    if(!high&&keysOf(c).some(k=>k.opacity!==1)){
      chain+=",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*("+expression(c,'opacity','N')+")':interpolation=nearest";
    }
    if(c.transition){
      const {type,frames}=c.transition;
      if(type==='fade')chain+=',fade=t=in:s=0:n='+frames+':alpha=1';
      else{
        const distance={wipeleft:'(W-X-.5)/W',wiperight:'(X+.5)/W',wipeup:'(H-Y-.5)/H',wipedown:'(Y+.5)/H'}[type];
        const planes=high?['lum','cb','cr']:['r','g','b'];
        chain+=',geq='+planes.map(p=>p+"='"+p+"(X,Y)'").join(':')+":a='alpha(X,Y)*lt("+distance+",N/"+frames+")':interpolation=nearest";
      }
    }
    // Convert before the animated scale. A downstream format conversion can
    // resize every frame back to the dimensions negotiated on the first frame.
    chain+=",format="+(high?high.format:'yuva420p')+",scale=w='max(2,2*round(iw*("+size+")/2))':h=-2:eval=frame";
    filters.push('['+i+':v]'+chain+',setsar=1,settb='+clock.base(fps)+',setpts=PTS-STARTPTS+'+c.at+'['+tag+']');
    const out=tag+'out';
    const gates=(track.angleCuts||[]).filter(k=>k.frame<c.at+c.frames);
    const visible=gates.map((k,j)=>k.visible?'':"*(1-between(round(t*"+fps+"),"+k.frame+','+((gates[j+1]?.frame??c.at+c.frames)-1)+"))").join('');
    const overlay="overlay="+(high?'format=yuv444p10:':'')+"x='W*("+expression(c,'x',local)+")-w/2':y='H*("+expression(c,'y',local)+")-h/2':eof_action=pass:repeatlast=0:enable='between(round(t*"+fps+"),"+c.at+','+(c.at+c.frames-1)+")"+visible+"'";
    if(c.fx?.blend){
      // Overlay onto the mode's identity color to retain animated placement,
      // alpha, track gates and transition coverage before RGB blending.
      const neutral=c.fx.blend==='multiply'?940:64;
      const toRgb='scale=in_range=limited:out_range=full:in_color_matrix='+require('./gradeTransform').matrix(working)+',format=gbrap16le';
      filters.push('['+stream+']split['+tag+'bg]['+tag+'base]',
        '['+tag+'base]geq=lum='+neutral+':cb=512:cr=512:a=1023['+tag+'neutral]',
        '['+tag+'neutral]['+tag+']'+overlay+','+toRgb+'['+tag+'paint]',
        '['+tag+'bg]'+toRgb+'['+tag+'rgb]',
        '['+tag+'rgb]['+tag+'paint]blend=all_mode='+c.fx.blend+':c3_opacity=1:c3_mode=normal,scale=in_range=full:out_range=limited:out_color_matrix='+require('./gradeTransform').matrix(working)+',format='+high.format+'['+out+']');
    }else if(high){
      // FFmpeg's 10-bit overlay computes coverage correctly but darkens
      // straight RGB over transparency. Blend premultiplied color separately.
      const matte=factor=>'geq='+['lum','cb','cr'].map((plane,i)=>{
        const base=i?512:64;
        return plane+"='clip("+base+'+('+plane+'(X,Y)-'+base+')*'+factor+",0,1023)'";
      }).join(':')+":a='alpha(X,Y)':interpolation=nearest";
      filters.push(
        '['+stream+']split['+tag+'bg]['+tag+'base]',
        '['+tag+']split['+tag+'fg]['+tag+'paint]',
        '['+tag+'bg]['+tag+'fg]'+overlay+',format=yuva444p10le['+tag+'coverage]',
        '['+tag+'base]'+matte('alpha(X,Y)/1023')+',format=yuv444p10le['+tag+'opaque]',
        '['+tag+'opaque]['+tag+'paint]'+overlay+',format=yuv444p10le,format=yuva444p10le['+tag+'color]',
        '['+tag+'color]['+tag+'coverage]mergeplanes=0x00010213:yuva444p10le,'+matte('1023/max(1,alpha(X,Y))')+'['+out+']');
    }else filters.push('['+stream+']['+tag+']'+overlay+'['+out+']');
    stream=out;
  }
  return stream;
}
module.exports={expression,joinVisuals,addLayers};

