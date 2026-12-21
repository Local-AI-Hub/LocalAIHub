const {check,number}=require('./stage.cjs');
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=10000);
function order(scene){
 const nodes=new Map(scene.objects.map(o=>[o.id,o])),seen=new Set(),path=new Set(),sorted=[];
 let count=0;
 function visit(o){
  check(o,'Remove interactions before deleting their target.');
  if(seen.has(o))return;
  check(!path.has(o),'A parent or attachment would depend on itself.');
  path.add(o);
  if(o.parent)visit(nodes.get(o.parent));
  check(o.links===undefined||Array.isArray(o.links),'Supply an ordered list of interactions.');
  const ends=new Map();
  const ids=new Set();
  for(const link of o.links||[]){
   check(link&&['attach','hinge','reach','sit'].includes(link.kind),'Choose a valid interaction.');
   check(typeof link.id==='string'&&link.id.length>0&&link.id.length<=80&&!ids.has(link.id),'Use distinct interaction IDs.');
   ids.add(link.id);
   check(typeof link.hold==='boolean'&&typeof link.keep==='boolean','Choose whether to keep the grip and final position.');
   const channels=link.kind==='sit'?['leftFoot','rightFoot']:link.kind==='reach'?[link.limb]:['transform'];
   const last=Math.max(...channels.map(k=>ends.get(k)??-1));
   number(link.start,last+1,100000,true);number(link.end,link.start,Math.min(link.start+599,100000),true);
   for(const ch of channels)ends.set(ch,link.end);
   count+=link.end-link.start+1;
   check(count<=4800,'Use up to 4800 total interaction frames.');
   check(vector(link.offset)&&vector(link.rotation),'Use three coordinates for offsets and rotation.');
   if(link.kind==='hinge'){
    check(['x','y','z'].includes(link.axis));number(link.angle,-360,360);
   }else visit(nodes.get(link.target));
   if(['reach','sit'].includes(link.kind)){
    check(o.rig&&o.clip===-1,'Use a character in pose mode.');
    number(link.ease,0,599,true);
    if(link.kind==='sit')check(link.end-link.start<300,'Use at most 300 frames per seated contact.');
    if(link.kind==='reach')check(['leftHand','rightHand','leftFoot','rightFoot'].includes(link.limb));
   }else check(!o.rig,'Choose a prop or group for attachments and hinges.');
  }
  if(o.constraintFrames!=null){
   check(Array.isArray(o.constraintFrames)&&o.constraintFrames.length<=4800);
   for(const [f,p,r] of o.constraintFrames){number(f,0,100000,true);check(vector(p)&&vector(r));}
  }
  path.delete(o);seen.add(o);sorted.push(o);
 }
 for(const o of scene.objects)visit(o);
 return sorted;
}
function at(o,f){
 const frames=o.constraintFrames;
 if(!frames?.length)return;
 let l=0,r=frames.length-1;
 while(l<=r){
  const i=(l+r)>>1;
  if(frames[i][0]<=f)l=i+1;else r=i-1;
 }
 if(r<0)return;
 const [t,position,rotation]=frames[r];
 if(t===f||o.links?.some(x=>x.hold&&x.end===t))return {position,rotation};
}
module.exports={order,at};
