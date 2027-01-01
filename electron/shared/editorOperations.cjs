const precision=require('./editorPrecision.cjs');
const timeline=require('./editorTimeline.cjs');
function camera(clip,local){
  const p=Math.min(1,Math.max(0,local/Math.max(1,clip.frames-1)));
  return Object.fromEntries(['x','y','zoom'].map(k=>[k,clip.start[k]+(clip.end[k]-clip.start[k])*p]));
}
function splitClip(track,selected,cutFrame,newId){
  const clip=selected.c;
  if(clip.sampleEdit)throw Error('Clear sample edits before splitting this recording.');
  const n=cutFrame-selected.at;if(n<=0||n>=clip.frames)throw Error('Choose a frame inside the clip.');
  const cut={...clip,frames:n},tail={...clip,id:newId,inFrame:clip.inFrame+(clip.freeze?0:Math.round(n*(clip.speed||1))),frames:clip.frames-n};
  if(track.kind==='visual'){cut.end=camera(clip,n-1);tail.start=camera(clip,n);}
  else tail.at=selected.at+n;
  if(clip.cutId)tail.offset=(clip.offset||0)+n;
  if(clip.transition){cut.transition={...clip.transition,frames:Math.min(n,clip.transition.frames)};delete tail.transition;}
  if(clip.fx){
    const fx=require('./videoFx.cjs');
    cut.fx=fx.slice(clip.fx,0,n);tail.fx=fx.slice(clip.fx,n,clip.frames);
    if(clip.fx.ramp)tail.inFrame=clip.inFrame+Math.floor(fx.offset(clip.fx.ramp,n));
  }
  if(clip.grade?.secondary?.keys||clip.grade?.stack){
    const {slice}=require('./regionTrack.cjs');
    cut.grade=slice(clip.grade,0,n);tail.grade=slice(clip.grade,n,clip.frames);
  }
  if(clip.gainKeys?.length){cut.gainKeys=timeline.gainSlice(clip.gainKeys,0,n);tail.gainKeys=timeline.gainSlice(clip.gainKeys,n,clip.frames);}
  if(clip.keys?.length){
    const sample=frame=>({...timeline.motionDefault,...timeline.motionAt(clip,frame),frame});
    cut.keys=clip.keys.filter(k=>k.frame<n-1).concat(sample(n-1));
    tail.keys=[sample(n),...clip.keys.filter(k=>k.frame>n)].map(k=>({...k,frame:k.frame-n}));
  }
  for(const k of ['fadeIn','fadeOut'])if(clip[k]){cut[k]=Math.min(cut.frames,clip[k]);tail[k]=Math.min(tail.frames,clip[k]);}
  return [cut,tail];
}
function rippleDelete(t,track,selected,newId){
  const clip=selected.c;
  const end=selected.at+clip.frames;
  if(track.kind==='picture'){
    for(const {tr} of precision.linked(t,clip.id))if(tr.locked)throw Error('Unlock linked audio before ripple deletion.');
    return t.tracks.map(tr=>({...tr,clips:tr.clips.filter(c=>c!==clip&&c.syncId!==clip.id)
      .map(c=>tr===track&&c.at>=end?{...c,at:c.at-clip.frames}:c)}));
  }
  const tracks=t.tracks.map(tr=>{
    if(tr.kind==='picture')return tr;
    if(tr.locked)return tr;
    if(tr.id===track.id && track.kind==='visual')return {...tr,clips:tr.clips.filter(c=>c.id!==clip.id)};
    if(tr.id!==track.id&&track.kind!=='visual')return tr;
    const clips=tr.clips.flatMap(c=>{
      if(c.id===clip.id||c.cutId===clip.id||c.syncId===clip.id)return [];
      if(c.cutId||c.syncId)return [c];
      const a=c.at,b=a+c.frames;
      if(b<=selected.at)return [c];
      if(a>=end)return [{...c,at:a-clip.frames}];
      const left=Math.max(0,selected.at-a),right=Math.max(0,b-end);
      return [...(left?[{...timeline.resizeClip(c,left)}]:[]),...(right?[{...c,...(c.fx?{fx:require('./videoFx.cjs').slice(c.fx,end-a,c.frames)}:{}),...(c.grade?{grade:require('./regionTrack.cjs').slice(c.grade,end-a,c.frames)}:{}),id:left?newId():c.id,at:selected.at,inFrame:c.inFrame+end-a,frames:right}]:[])];
    });return {...tr,clips};
  });
  return tracks;
}
function snapFrame(t,n,exclude,cursor){
  const fps=t.settings?.fps||30;
  const candidates=[0,...(cursor==null?[]:[cursor]),...(t.captions?.cues||[]).flatMap(c=>[Math.ceil(c.start*fps-1e-8),Math.ceil(c.end*fps-1e-8)]),
    ...t.tracks.flatMap(tr=>timeline.positions(tr,t).filter(({c})=>c.id!==exclude).flatMap(({at,c})=>[at,at+c.frames]))];
  const near=candidates.reduce((a,b)=>Math.abs(b-n)<Math.abs(a-n)?b:a,Infinity);
  return Math.abs(near-n)<=3?near:n;
}
function patchFields(target,patch,allowed){
  if(!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length||Object.keys(patch).some(k=>!allowed.includes(k)))throw Error('Choose supported editable properties.');
  Object.assign(target,patch);
}
function placements(t){
  return new Map(t.tracks.flatMap(tr=>timeline.positions(tr,t).map(({at,c})=>[c.id,{at,trackId:tr.id}])));
}
function apply(recipe,op,newId,assets=[]){
  const affected=new Set();
  const before=recipe.timeline&&placements(recipe.timeline);
  if(!op||typeof op!=='object')throw Error('Supply an edit operation.');
  if(['setMarker','deleteMarker'].includes(op.kind)){
    const t=recipe.timeline;
    if(!t)throw Error('Open a timeline before editing markers.');
    const id=op.id||newId(),markers=t.markers||[],current=markers.find(m=>m.id===id);
    if(op.kind==='deleteMarker'&&!current)throw Error('Choose an existing marker.');
    t.markers=markers.filter(m=>m.id!==id);
    if(op.kind==='setMarker')t.markers.push({id,name:op.name??current?.name,frame:op.frame??current?.frame});
    affected.add(id);
  }else if(op.kind==='shiftTracks'){
    const t=recipe.timeline;
    if(!t||!Array.isArray(op.trackIds)||!op.trackIds.length||!Number.isInteger(op.frame)||op.frame<0||!Number.isInteger(op.delta))throw Error('Select timed tracks and enter a whole frame offset.');
    for(const id of new Set(op.trackIds)){
      const tr=t.tracks.find(v=>v.id===id);
      if(!tr||tr.locked||tr.kind==='visual')throw Error('Choose unlocked timed tracks only.');
      for(const {at,c} of timeline.positions(tr,t)){
        if(at<op.frame)continue;
        if(at+op.delta<0)throw Error('A shifted clip would begin before frame zero.');
        if(c.syncId)c.syncOffset=(c.syncOffset||0)+op.delta;
        else if(c.cutId)c.offset=(c.offset||0)+op.delta;
        c.at=at+op.delta;affected.add(c.id);
      }
      for(const key of tr.angleCuts||[])if(key.frame>=op.frame)key.frame+=op.delta;
      affected.add(id);
    }
  }else if(op.kind==='setSyncOffset'){
    const tr=recipe.timeline?.tracks.find(tr=>tr.clips.some(c=>c.id===op.id)),c=tr?.clips.find(c=>c.id===op.id);
    if(!c?.syncId||tr.locked||!Number.isInteger(op.offset))throw Error('Choose a linked clip on an unlocked track and a whole frame offset.');
    c.syncOffset=op.offset;affected.add(tr.id);affected.add(c.id);
  }else if(precision.operations.includes(op.kind)){
    for(const id of precision.apply(recipe.timeline,op,newId,assets,splitClip))affected.add(id);
  }else if(op.kind==='placeAsset'){
    const asset=assets.find(a=>a.id===op.assetId);
    if(!asset||asset.missing)throw Error('Choose an available asset in the media bin.');
    const id=op.newId||newId();
    affected.add(id);affected.add(asset.id);
    if(recipe.strokes){
      if(asset.kind!=='image')throw Error('Choose an image for this layer.');
      recipe.strokes.push({id,shape:'image',filePath:asset.filePath,color:'#ffffff',width:.01,points:op.points||[[0,0],[1,1]]});
    }else{
      const tr=recipe.timeline?.tracks.find(tr=>tr.id===op.trackId);
      if(!tr||tr.locked||tr.kind==='title'||!Number.isInteger(op.frames)||op.frames<1)throw Error('Choose an unlocked media track and clip length in frames.');
      affected.add(tr.id);
      const clip={id,filePath:asset.filePath,inFrame:op.inFrame??0,frames:op.frames};
      if(tr.kind==='visual')Object.assign(clip,{start:timeline.neutral,end:timeline.neutral});else clip.at=op.frame??0;
      tr.clips.push(clip);recipe.timeline.autoLength=true;
    }
  }else if(op.kind==='patchTrack'){
    const tr=recipe.timeline?.tracks.find(t=>t.id===op.id);
    if(!tr||tr.locked)throw Error('Choose an unlocked track.');
    patchFields(tr,op.patch,['sends','audioMute','bus','sound','volume','mute','solo','duck']);affected.add(tr.id);
  }else if(['patchLayer','moveLayer','duplicateLayer','deleteLayer'].includes(op.kind)){
    const layers=recipe.strokes;
    const i=layers?.findIndex(s=>s.id===op.id),layer=layers?.[i];
    if(!layer||layer.locked)throw Error('Choose an unlocked layer.');
    affected.add(layer.id);
    if(op.kind==='patchLayer')patchFields(layer,op.patch,['color','width','points','opacity','hidden','rotation','scale','groupId','dashed','text','font','fontSize','bold','italic','underline','strikeout','emphasis','runs','openType','paragraphSpacing','outline','shadow','effects','layout','wrapWidth','align','lineSpacing','tracking','path','fill','noStroke','brush','pressures','warp','baseline','kerning','filters','clipped','atop','name','projectId']);
    if(op.kind==='duplicateLayer'){
      const copy={...structuredClone(layer),id:op.newId||newId()};
      layers.splice(i+1,0,copy);affected.add(copy.id);
    }
    if(op.kind==='deleteLayer')layers.splice(i,1);
    if(op.kind==='moveLayer'){
      if(!Number.isInteger(op.index)||op.index<0||op.index>=layers.length)throw Error('Choose a layer index.');
      layers.splice(i,1);layers.splice(op.index,0,layer);
    }
  }else{
    const t=recipe.timeline;
    const track=t?.tracks.find(tr=>tr.clips.some(c=>c.id===op.id));
    if(!track||track.locked)throw Error('Choose a clip on an unlocked track.');
    const selected=timeline.positions(track,t).find(v=>v.c.id===op.id);
    const clip=selected.c;
    affected.add(track.id);affected.add(clip.id);
    const oldFrames=clip.frames,oldIn=clip.inFrame;
    if(op.kind==='patchClip'){
      patchFields(clip,op.patch,['design','channels','sampleEdit','audioStream','timestampConform','sound','speed','freeze','fx','grade','correction','gainKeys','start','end','keys','transition','gain','fadeIn','fadeOut','loop','cutId','offset','text','color','fontSize']);
    }else if(op.kind==='splitClip'){
      const id=op.newId||newId();
      if(!Number.isInteger(op.frame))throw Error('Use a whole sequence frame for the split.');
      const frame=op.snap?snapFrame(t,op.frame,op.id):op.frame;
      if(['visual','picture'].includes(track.kind))precision.splitLinked(t,track,selected,frame,newId,splitClip,id);
      else{
        const parts=splitClip(track,selected,frame,id);
        if(clip.syncId)parts[1].syncOffset+=frame-selected.at;
        track.clips.splice(track.clips.indexOf(clip),1,...parts);
      }
      affected.add(id);
    }else if(op.kind==='moveClip'){
      if(op.trackId&&op.trackId!==track.id){
        const dest=t.tracks.find(tr=>tr.id===op.trackId);
        if(track.kind!=='picture'||dest?.kind!=='picture'||dest.locked)throw Error('Move between unlocked independent picture tracks.');
        track.clips.splice(track.clips.indexOf(clip),1);
        dest.clips.push(clip);affected.add(dest.id);
      }
      if(track.kind==='visual'){
        if(!Number.isInteger(op.index)||op.index<0||op.index>=track.clips.length)throw Error('Choose a visual clip index.');
        track.clips.splice(track.clips.indexOf(clip),1);track.clips.splice(op.index,0,clip);
      }else{
        if(!Number.isInteger(op.frame)||op.frame<0)throw Error('Choose a sequence frame.');
        const target=op.snap?snapFrame(t,op.frame,op.id):op.frame;
        if(clip.syncId)throw Error('Move the visual anchor or unlink this clip first.');
        if(clip.cutId)clip.offset=(clip.offset||0)+target-selected.at;else clip.at=target;
      }
    }else if(op.kind==='setSourceRange'){
      const {inFrame,outFrame}=op;
      if(clip.fx?.ramp)throw Error('Reset the speed curve before setting a source range.');
      if(clip.gap||track.kind==='title'||clip.freeze||![inFrame,outFrame].every(Number.isInteger)||inFrame<0||outFrame<=inFrame)throw Error('Choose a source in-frame and a later exclusive out-frame.');
      const speed=clip.speed||1,frames=Math.round((outFrame-inFrame)/speed);
      if(frames<1||Math.ceil(frames*speed)!==outFrame-inFrame)throw Error('Choose a source range that fits whole timeline frames at this speed.');
      Object.assign(clip,timeline.resizeClip(clip,frames),{inFrame});
    }else if(op.kind==='trimClip'){
      if(op.frames==null&&op.inFrame==null)throw Error('Supply a clip length or source in frame.');
      if(op.frames!=null)Object.assign(clip,timeline.resizeClip(clip,op.frames));
      if(op.inFrame!=null)clip.inFrame=op.inFrame;
    }else if(op.kind==='rippleDelete'){
      const tracks=rippleDelete(t,track,selected,newId);
      for(const tr of tracks){
        const old=t.tracks.find(x=>x.id===tr.id);
        for(const c of [...tr.clips,...old.clips])if(JSON.stringify(tr.clips.find(x=>x.id===c.id))!==JSON.stringify(old.clips.find(x=>x.id===c.id))){affected.add(tr.id);affected.add(c.id);}
      }
      t.tracks=tracks;
    }else throw Error('Choose a supported clip or layer operation.');
    if(track.kind==='picture'&&['trimClip','setSourceRange'].includes(op.kind)){
      for(const {tr,c} of precision.linked(t,clip.id)){
        // Only trims sharing the picture edges should move. Preserve intentional J/L cuts.
        if(c.syncOffset!==0||c.frames!==oldFrames)continue;
        if(tr.locked)throw Error('Unlock the linked track before trimming.');
        const offset=c.inFrame+clip.inFrame-oldIn;
        if(offset<0)throw Error('The trim would start before the linked recording.');
        Object.assign(c,timeline.resizeClip(c,clip.frames),{inFrame:offset});affected.add(c.id);affected.add(tr.id);
      }
      if(op.ripple){
        const delta=clip.frames-oldFrames;
        for(const sibling of track.clips)if(sibling.at>=selected.at+oldFrames)sibling.at+=delta;
      }
    }
  }
  if(before){
    const after=placements(recipe.timeline);
    for(const [id,position] of after)if(!before.has(id)){affected.add(id);affected.add(position.trackId);}
    for(const [id,position] of before)if(after.get(id)?.at!==position.at){affected.add(id);affected.add(position.trackId);}
  }
  return [...affected];
}
module.exports={apply,splitClip,rippleDelete,snapFrame};
