// Deterministic isolation forest trained independently within each shot.
// Adjacent camera cuts should never look like exposure anomalies.
function detect(rows,cuts=[]){
 const groups=new Map();
 let index=0;
 for(const r of rows){
  while(index<cuts.length&&r.frame>=cuts[index][0])index++;
  if(!groups.has(index))groups.set(index,[]);
  groups.get(index).push(r);
 }
 let seed=37;
 const rnd=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
 const cost=n=>n<=1?0:n===2?1:2*(Math.log(n-1)+.5772156649)-2*(n-1)/n;
 function build(data,depth){
  if(data.length<2||depth===0)return cost(data.length);
  const dims=[0,1,2].map(i=>{
   const xs=data.map(d=>d[i]);return [i,Math.min(...xs),Math.max(...xs)];
  }).filter(([,lo,hi])=>hi-lo>.005);
  if(!dims.length)return cost(data.length);
  const [axis,min,max]=dims[Math.floor(rnd()*dims.length)],pivot=min+(max-min)*rnd();
  return {axis,pivot,left:build(data.filter(x=>x[axis]<=pivot),depth-1),right:build(data.filter(x=>x[axis]>pivot),depth-1)};
 }
 function distance(node,x){
  if(typeof node==='number')return node;
  return 1+distance(x[node.axis]<=node.pivot?node.left:node.right,x);
 }
 for(const group of groups.values()){
  // Compare each interior frame with both neighbours. A persistent transition
  // or fast pan is less suspicious than a one-frame flash or detail loss.
  for(const [i,r] of group.entries()){
   const a=r.after,b=group[i-1]?.after,c=group[i+1]?.after;
   const flags=r.flags=[...(r.camera?.flags||[])];
   delete r.anomaly;
   if(a.spread<.005)flags.push('flat');
   if(a.mean<.055)flags.push('dark');
   if(a.clipped>.2)flags.push('clipped');
   if(a.coverage===0)flags.push('empty');
   if(!b||!c||group[i-1].frame+1!==r.frame||group[i+1].frame-1!==r.frame)continue;
   if(Math.abs(b.mean-c.mean)<.055&&Math.abs(a.mean-(b.mean+c.mean)/2)>.14)flags.push('flash');
   if(a.detail<.4*Math.min(b.detail,c.detail)&&Math.min(b.detail,c.detail)>.012)flags.push('detail loss');
   if(a.tiles?.length&&a.tiles.length===b.tiles?.length&&a.tiles.length===c.tiles?.length){
    const diff=(x,y)=>x.tiles.reduce((s,v,j)=>s+Math.abs(v-y.tiles[j]),0)/x.tiles.length;
    if(diff(b,c)<.045&&Math.min(diff(a,b),diff(a,c))>.105)flags.push('visual jump');
   }
  }
  if(group.length<12)continue;
  const points=group.map(({after:a})=>[a.mean,a.spread,a.clipped]);
  const size=Math.min(128,points.length);
  const scores=points.map(()=>0);
  for(let t=0;t<48;t++){
   const sample=points.slice();
   for(let j=0;j<size;j++){
    const k=j+Math.floor(rnd()*(sample.length-j));[sample[k],sample[j]]=[sample[j],sample[k]];
   }
   const tree=build(sample.slice(0,size),Math.ceil(Math.log2(size)));
   points.forEach((x,i)=>scores[i]+=distance(tree,x));
  }
  group.forEach((r,i)=>r.anomaly=+(2**(-scores[i]/48/cost(size))).toFixed(4));
 }
 for(const row of rows)if(row.anomaly>.68)row.flags.push('shot outlier');
 return rows.filter(x=>x.flags.length);
}
module.exports={detect};
