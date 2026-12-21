// Remove an interior sample only if the original channel can be reconstructed
// from the retained endpoints. Never simplify a smooth or stepped segment.
function redundant(samples,start,end){
  const stack=[];
  const matches=(a,b,c)=>b.v.every((n,i)=>
    Math.abs(n-(a.v[i]+(c.v[i]-a.v[i])*((b.f-a.f)/(c.f-a.f))))<=1e-9);
  for(const sample of samples){
    stack.push(sample);
    while(stack.length>=3){
      const [a,b,c]=stack.slice(-3);
      if(a.f<start||c.f>end||!matches(a,b,c))break;
      stack.splice(-2,1);
    }
  }
  // Guard against cumulative error from a long run of near-linear keys.
  const keep=new Set(stack),remove=[];
  let i=0;
  for(const b of samples){
    if(keep.has(b)){i++;continue;}
    if(!matches(stack[i-1],b,stack[i]))return [];
    remove.push(b.index);
  }
  return remove;
}
function reduce(o,start,end){
  const patch={};
  let before=0,removed=0;
  if(o.curve==='linear'){
    const tracks={...o.tracks};
    for(const [key,rows] of Object.entries(tracks)){
      if(rows.some(k=>k[2]!=null))continue;
      before+=rows.length;
      const drop=new Set(redundant(rows.map(([f,v],index)=>({f,v,index})),start,end));
      if(drop.size){
        tracks[key]=rows.filter((_,i)=>!drop.has(i));
        removed+=drop.size;
      }
    }
    if(removed)patch.tracks=tracks;
  }
  let changed=false;
  const directions=(o.rig?.directions||[]).map(d=>{
    if(!d.enabled||d.curve!=='linear'||d.sharedWith||d.cues||d.end<start||d.start>end)return d;
    const channels=new Map();
    const keys=structuredClone(d.keys);
    keys.forEach((k,index)=>{
      function add(field,id,v){
        const name=field+':'+id;
        if(!channels.has(name))channels.set(name,[]);
        channels.get(name).push({f:k.frame,v,index,field,id});
        before++;
      }
      if(k.offset)add('offset','',k.offset);
      for(const [id,v] of Object.entries(k.rotations||{}))add('rotations',id,v);
      for(const [id,v] of Object.entries(k.weights||{}))add('weights',id,[v]);
    });
    let count=0;
    for(const trace of channels.values()){
      const {field,id}=trace[0];
      for(const i of redundant(trace,start,end)){
        if(field==='offset')delete keys[i].offset;
        else delete keys[i][field][id];
        count++;
      }
    }
    if(!count)return d;
    changed=true;removed+=count;
    return {...d,keys:keys.filter(k=>{
      for(const field of ['rotations','weights'])if(k[field]&&!Object.keys(k[field]).length)delete k[field];
      return k.offset||k.rotations||k.weights;
    })};
  });
  if(changed)patch.rig={...o.rig,directions};
  const bytes=Buffer.byteLength(JSON.stringify(o))-Buffer.byteLength(JSON.stringify({...o,...patch}));
  return {before,removed,bytes,patch};
}
module.exports={reduce};
