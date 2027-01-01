const tl=require('./editorTimeline.cjs');
const kinds=['picture','overlay','title','music','narration','effects'];
const operations=['syncCameras','switchCamera','addTrack','removeTrack','renameTrack','reorderTrack','insertGap','insertClip','overwriteClip','linkClip','unlinkClip','rollEdit','slipClip'];
function ensure(condition,message){if(!condition)throw Error(message);}
function linked(t,id){return t.tracks.flatMap(tr=>tr.clips.filter(c=>c.syncId===id).map(c=>({tr,c})));}
function editable(tr){ensure(tr&&!tr.locked,'Choose an unlocked track.');}
function offsetSource(c,delta){if(!c.gap){ensure(c.inFrame+delta>=0,'The edit would start before the source.');c.inFrame+=delta;}}
function roll(left,right,d){
  ensure(!left.fx?.ramp&&!right.fx?.ramp,'Reset the speed curve before rolling this boundary.');
  ensure(left.frames+d>0&&right.frames-d>0,'Keep at least one frame on both sides of the cut.');
  offsetSource(right,right.freeze?0:Math.round(d*(right.speed||1)));
  Object.assign(left,tl.resizeClip(left,left.frames+d));Object.assign(right,tl.resizeClip(right,right.frames-d));
}
function splitLinked(t,tr,selected,frame,newId,splitClip,tailId=newId()){
  const c=selected.c,delta=frame-selected.at;
  const [head,tail]=splitClip(tr,selected,frame,tailId);
  for(const {tr:other,c:part} of linked(t,c.id)){
    editable(other);
    const at=selected.at+part.syncOffset;
    if(at>=frame){part.syncId=tailId;part.syncOffset-=delta;}
    else if(at+part.frames>frame){
      const halves=splitClip(other,{at,c:part},frame,newId());
      halves[1].syncId=tailId;halves[1].syncOffset=0;
      other.clips.splice(other.clips.indexOf(part),1,...halves);
    }
  }
  tr.clips.splice(tr.clips.indexOf(c),1,head,tail);
  return tailId;
}
function apply(t,op,newId,assets,splitClip){
  ensure(t,'Open a video timeline for this operation.');
  const main=t.tracks[0],track=t.tracks.find(tr=>tr.id===op.trackId||tr.clips.some(c=>c.id===op.id));
  const clip=track?.clips.find(c=>c.id===op.id),ids=new Set(),delta=op.deltaFrames;
  if(op.kind==='syncCameras'){
    ensure(Array.isArray(op.marks)&&op.marks.length>=2&&op.marks.length<=61&&Number.isInteger(op.frame),'Choose two or more camera sync marks and a common frame.');
    for(const mark of op.marks){
      const lane=t.tracks.find(x=>x.kind==='picture'&&x.clips.some(c=>c.id===mark?.id));
      editable(lane);
      const angle=lane.clips.find(c=>c.id===mark.id),local=mark.sourceFrame-angle.inFrame;
      ensure(!ids.has(lane.id)&&Number.isInteger(mark.sourceFrame)&&local>=0&&local<angle.frames&&op.frame>=local,'Choose one in-range source mark per camera and leave room before the sync frame.');
      angle.at=op.frame-local;ids.add(lane.id);ids.add(angle.id);
    }
    return [...ids];
  }
  if(op.kind==='switchCamera'){
    ensure(op.trackIds==null||Array.isArray(op.trackIds),'Choose camera track IDs.');
    const angles=t.tracks.filter(x=>x.kind==='picture'&&(!op.trackIds||op.trackIds.includes(x.id)));
    ensure(angles.length>=2&&(!op.trackIds||angles.length===op.trackIds.length)&&angles.includes(track)&&Number.isInteger(op.frame)&&op.frame>=0,'Choose two or more picture tracks and a cut frame.');
    ensure(op.clear||track.clips.some(c=>c.at<=op.frame&&c.at+c.frames>op.frame),'Choose an angle covering the cut.');
    for(const tr of angles){
      editable(tr);
      const cuts=(tr.angleCuts||[]).filter(k=>k.frame!==op.frame);
      if(!op.clear)cuts.push({frame:op.frame,visible:tr===track});
      tr.angleCuts=cuts.sort((a,b)=>a.frame-b.frame);
    }
    return angles.map(x=>x.id);
  }
  if(op.kind==='addTrack'){
    ensure(kinds.includes(op.trackKind),'Choose picture, overlay, title, music, narration or effects.');
    const id=op.newId||newId();t.tracks.push({id,kind:op.trackKind,name:op.name||op.trackKind+' '+(1+t.tracks.filter(x=>x.kind===op.trackKind).length),clips:[]});return [id];
  }
  if(['removeTrack','renameTrack','reorderTrack'].includes(op.kind)){
    editable(track);const i=t.tracks.indexOf(track);
    if(op.kind==='renameTrack')track.name=op.name;
    else{
      ensure(i>=3,'Keep the three base tracks.');
      if(op.kind==='removeTrack'){ensure(!track.clips.length,'Empty the track before removing it.');t.tracks.splice(i,1);}
      else{ensure(Number.isInteger(op.index)&&op.index>=3&&op.index<t.tracks.length,'Choose an additional track position.');t.tracks.splice(i,1);t.tracks.splice(op.index,0,track);}
    }
    return [track.id];
  }
  if(op.kind==='linkClip'||op.kind==='unlinkClip'){
    editable(track);ensure(clip&&track!==main&&!clip.cutId,'Choose a timed clip without a cut attachment.');
    const at=tl.positions(track,t).find(v=>v.c.id===clip.id).at;
    clip.at=at;delete clip.syncId;delete clip.syncOffset;
    if(op.kind==='linkClip'){
      const anchor=t.tracks.filter(tr=>tr===main||tr.kind==="picture").flatMap(tr=>tl.positions(tr)).find(v=>v.c.id===op.anchorId&&!v.c.gap);
      ensure(anchor,'Choose a visual clip to keep in sync.');clip.syncId=anchor.c.id;clip.syncOffset=at-anchor.at;
    }
    return [clip.id,track.id];
  }
  if(['insertGap','insertClip','overwriteClip'].includes(op.kind)){
    if(op.trackId&&track!==main){
      editable(track);
      ensure(track.kind==='picture','Select a picture track.');
      ensure(Number.isInteger(op.frame)&&op.frame>=0&&Number.isInteger(op.frames)&&op.frames>0,'Choose a frame and a positive duration.');
      const asset=assets.find(a=>a.id===op.assetId),gap=op.kind==='insertGap',overwrite=op.kind==='overwriteClip',end=op.frame+op.frames;
      ensure(gap||asset&&!asset.missing&&['image','video'].includes(asset.kind),'Choose a visual asset.');
      for(const frame of overwrite?[op.frame,end]:[op.frame]){
        for(const c of [...track.clips])if(c.at<frame&&c.at+c.frames>frame)
          ids.add(splitLinked(t,track,{c,at:c.at},frame,newId,splitClip));
      }
      track.clips=track.clips.filter(c=>{
        if(c.at<op.frame)return true;
        if(!overwrite){c.at+=op.frames;ids.add(c.id);return true;}
        if(c.at>=end)return true;
        for(const {tr,c:part} of linked(t,c.id)){editable(tr);tr.clips.splice(tr.clips.indexOf(part),1);ids.add(part.id);}
        ids.add(c.id);return false;
      });
      if(!gap){
        const id=op.newId||newId();ids.add(id);
        track.clips.push({id,at:op.frame,frames:op.frames,inFrame:op.inFrame??0,filePath:asset.filePath});
      }
      return [...ids,track.id];
    }
    editable(main);
    let length=main.clips.reduce((n,c)=>n+c.frames,0);
    ensure(Number.isInteger(op.frame)&&op.frame>=0&&op.frame<=Math.max(length,tl.duration(t)),'Choose an insertion frame inside or at the end of the picture track.');
    ensure(Number.isInteger(op.frames)&&op.frames>0,'Choose a positive clip length in frames.');
    const gap=op.kind==='insertGap',asset=assets.find(a=>a.id===op.assetId);
    ensure(gap||asset&&!asset.missing&&['image','video'].includes(asset.kind),'Choose an available visual asset.');
    if(op.frame>length){
      const id=newId();main.clips.push({id,gap:true,frames:op.frame-length,inFrame:0,filePath:null,start:tl.neutral,end:tl.neutral});ids.add(id);length=op.frame;
    }
    function boundary(frame){
      const hit=tl.positions(main).find(v=>v.at<frame&&v.at+v.c.frames>frame);
      if(hit)splitLinked(t,main,hit,frame,newId,splitClip);
      const index=tl.positions(main).findIndex(v=>v.at===frame);
      return index<0?main.clips.length:index;
    }
    const first=boundary(op.frame),last=op.kind==='overwriteClip'?boundary(Math.min(length,op.frame+op.frames)):first;
    const removed=main.clips.slice(first,last);
    for(const c of removed){
      for(const {tr,c:part} of linked(t,c.id)){editable(tr);tr.clips.splice(tr.clips.indexOf(part),1);ids.add(part.id);}
      for(const tr of t.tracks)for(const {c:fx,at} of tl.positions(tr,t))if(fx.cutId===c.id){editable(tr);delete fx.cutId;delete fx.offset;fx.at=Math.max(0,at);}
      ids.add(c.id);
    }
    const id=op.newId||newId();
    main.clips.splice(first,last-first,{id,frames:op.frames,inFrame:op.inFrame??0,filePath:gap?null:asset.filePath,...(gap?{gap:true}:{}),start:tl.neutral,end:tl.neutral});
    t.autoLength=true;return [...ids,id,main.id];
  }
  editable(track);ensure(clip&&Number.isInteger(delta)&&delta!==0,'Choose a clip and a nonzero frame offset.');
  if(op.kind==='slipClip'){
    ensure(!clip.gap&&track.kind!=='title'&&!clip.syncId,'Slip the visual anchor or unlink this clip first.');
    offsetSource(clip,delta);
    for(const {tr,c} of linked(t,clip.id)){editable(tr);offsetSource(c,delta);ids.add(c.id);}
  }else{
    ensure(track===main||track.kind==='picture','Choose the incoming visual clip at the cut.');
    const left=track===main?main.clips[main.clips.indexOf(clip)-1]:track.clips.find(x=>x.at+x.frames===clip.at);ensure(left,'Choose a cut with a preceding clip.');
    const beforeLeft=left.frames,at=tl.positions(track).find(v=>v.c.id===clip.id).at;
    roll(left,clip,delta);if(track!==main)clip.at+=delta;ids.add(left.id);
    for(const {tr,c} of linked(t,left.id))if(c.syncOffset+c.frames===beforeLeft){
      editable(tr);ensure(c.frames+delta>0,'The roll would remove a linked clip.');Object.assign(c,tl.resizeClip(c,c.frames+delta));ids.add(c.id);
    }
    for(const {tr,c} of linked(t,clip.id)){
      editable(tr);
      if(c.syncOffset===0){ensure(c.frames-delta>0,'The roll would remove a linked clip.');offsetSource(c,delta);Object.assign(c,tl.resizeClip(c,c.frames-delta));}
      else c.syncOffset-=delta;
      c.at=at+delta+c.syncOffset;ids.add(c.id);
    }
  }
  return [...ids,clip.id,track.id];
}
module.exports={operations,apply,splitLinked,linked};

