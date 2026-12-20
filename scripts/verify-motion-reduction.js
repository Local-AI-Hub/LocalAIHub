const assert=require('node:assert/strict');
const {sample,compile}=require('../electron/shared/performance.cjs');
const {reduce}=require('../electron/services/motionReduction');
const {evaluate}=require('../electron/shared/studio.cjs');

const keys=Array.from({length:600},(_,frame)=>({
  frame,rotations:Object.fromEntries(Array.from({length:12},(_,k)=>[k,[frame*.1,k,0]])),
  ...(frame%3===0?{offset:[frame,0,0]}:{}),
  ...(frame%4===0?{weights:{smile:Math.min(frame/100,1)}}:{})
}));
const d={id:'test',start:0,end:599,enabled:true,curve:'linear',keys,contacts:[]};
const o={curve:'linear',tracks:{position:[[0,[0,0,0]],[2,[2,2,2]],[4,[4,4,4]]]},rig:{directions:[d]}};
const reduced=reduce(o,0,599);
assert(reduced.removed>7000);
const compact={...o,...reduced.patch};
assert.equal(reduce(compact,0,599).removed,0);
const run=r=>{
  const start=performance.now();
  const poses=keys.map(({frame})=>sample(r,frame,{rotations:{}}));
  return {poses,ms:performance.now()-start};
};
const original=run(o.rig),indexed=run(compile(o.rig)),optimized=run(compile(compact.rig));
assert.deepEqual(indexed.poses,original.poses);
for(let i=0;i<600;i++){
  const a=original.poses[i],b=optimized.poses[i];
  assert.deepEqual(evaluate(o,i).position,evaluate(compact,i).position);
  assert(Math.abs(a.weights.smile-b.weights.smile)<1e-9);
  assert(Math.abs(a.offset[0]-b.offset[0])<1e-9);
  for(const k in a.rotations)assert(a.rotations[k].every((v,j)=>Math.abs(v-b.rotations[k][j])<1e-9));
}
for(const extra of [{curve:'hold'},{curve:'smooth'},{enabled:false},{sharedWith:'other'},{cues:[{}]}]){
  const r={directions:[{...d,...extra}]};
  assert.equal(reduce({...o,curve:'smooth',rig:r},0,599).removed,0);
  assert.deepEqual(run(compile(r)).poses,run(r).poses);
}
const partial=reduce(o,100,500);
assert.equal(partial.patch.rig.directions[0].keys[99].frame,99);
assert.equal(partial.patch.rig.directions[0].keys.at(-100).frame,500);
console.log('600 frames, 12 rotation tracks, sparse face and offset. Sampling only (ms)',{
  plain:original.ms,indexed:indexed.ms,reduced:optimized.ms,removed:reduced.removed,bytes:reduced.bytes});
