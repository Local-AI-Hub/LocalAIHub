// Append position deltas only. Keep the original buffer views, node IDs, skins and clips intact.
const {check}=require('../shared/performance.cjs');
function reader(doc){
  const cache=new Map();
  return (index,type)=>{
    const a=doc.accessors?.[index],v=doc.bufferViews?.[a?.bufferView];
    const width=type==='VEC3'?3:4,bytes=({5121:1,5123:2,5126:4})[a?.componentType];
    if(!v||a.type!==type||!bytes||a.sparse||v.extensions||!Number.isInteger(a.count)||a.count<1||a.count>200000)return;
    const uri=doc.buffers?.[v.buffer]?.uri;
    if(!uri?.startsWith('data:'))return;
    if(!cache.has(v.buffer))cache.set(v.buffer,Buffer.from(uri.slice(uri.indexOf(',')+1),'base64'));
    const data=cache.get(v.buffer),stride=v.byteStride??width*bytes,offset=a.byteOffset??0,base=v.byteOffset??0;
    if(![stride,offset,base,v.byteLength].every(x=>Number.isSafeInteger(x)&&x>=0)||stride<width*bytes||
      offset+(a.count-1)*stride+width*bytes>v.byteLength||base+v.byteLength>data.length)return;
    return {count:a.count,get(i,j){
      const pos=base+offset+i*stride+j*bytes;
      if(bytes===4)return data.readFloatLE(pos);
      return data.readUIntLE(pos,bytes)/(a.normalized?2**(8*bytes)-1:1);
    }};
  };
}
function prepare(doc,skin,head,driver){
  const names=['jawOpen','browInnerUp','mouthPucker','mouthFunnel','eyeBlinkLeft','eyeBlinkRight',
    'mouthSmileLeft','mouthSmileRight','mouthFrownLeft','mouthFrownRight','mouthStretchLeft','mouthStretchRight']
    .filter(n=>driver.resolve(n)===undefined);
  if(!names.length)return {added:[]};
  const slot=doc.skins[skin].joints.indexOf(head);
  check(slot>=0,'Map the head before preparing facial animation.');
  const read=reader(doc);
  let best,scanned=0;
  for(const [id,node] of doc.nodes.entries()){
    if(node.skin!==skin||node.mesh==null)continue;
    const mesh=doc.meshes[node.mesh],p=mesh?.primitives?.[0];
    if(!p||mesh.primitives.some(part=>part.extensions||(part.targets?.length||0)!==(p.targets?.length||0))||doc.nodes.some(n=>n!==node&&n.mesh===node.mesh)||
      doc.animations?.some(a=>a.channels.some(c=>c.target.node===id&&c.target.path==='weights')))continue;
    const existing=p.targets?.length||0;
    if((mesh.extras?.targetNames?.length||0)!==existing||[mesh.weights,node.weights].some(v=>v&&v.length!==existing))continue;
    const points=[],min=[Infinity,Infinity,Infinity],max=min.map(x=>-x),parts=[];
    let count=0;
    for(const part of mesh.primitives){
    const p=part;
    const xyz=read(p.attributes.POSITION,'VEC3'),joints=read(p.attributes.JOINTS_0,'VEC4'),weights=read(p.attributes.WEIGHTS_0,'VEC4');
    if(!xyz||xyz.count!==joints?.count||xyz.count!==weights?.count)continue;
    scanned+=xyz.count;
    check(scanned<=1500000,'Simplify the character before preparing the face.');
    parts.push({part,start:count,count:xyz.count});
    for(let i=0;i<xyz.count;i++){
      let influence=0;
      for(let j=0;j<4;j++)if(joints.get(i,j)===slot)influence+=weights.get(i,j);
      if(!(influence>=.35&&influence<=1.01))continue;
      const point=[0,1,2].map(k=>xyz.get(i,k));
      point.forEach((v,k)=>{min[k]=Math.min(min[k],v);max[k]=Math.max(max[k],v);});
      points.push([count+i,point,influence]);
    }
    count+=xyz.count;
    }
    if(parts.length!==mesh.primitives.length)continue;
    const [w,h,d]=max.map((v,k)=>v-min[k]);
    if(points.length<80||!(h>0&&w/h>.35&&w/h<1.6&&d/h>.2&&d/h<1.6))continue;
    const score=points.length*(/head|face|portrait/i.test(mesh.name||'')?4:1);
    if(!best||score>best.score)best={score,node,mesh,p,points,min,w,h,d,count,parts,existing};
  }
  check(best,'Choose an Y-up, forward-facing uncompressed head with enough head weights and no embedded morph animation, or disable prepareFace and use an expression-enabled Humanoit export.');
  const {node,mesh,p,points,min,w,h,d,count,existing}=best;
  const added=[],chunks=[];
  for(const name of names){
    const data=Buffer.alloc(count*12),lo=[0,0,0],hi=[0,0,0],side=name.endsWith('Left')?1:-1;
    for(const [i,[a,b,c],weight] of points){
      const x=(a-min[0])/w-.5,y=(b-min[1])/h,z=(c-min[2])/d;
      if(z<.5)continue;
      const strength=weight*Math.min(1,(z-.5)*4);
      const bell=(u,v,r,s)=>Math.exp(-(((x-u)/r)**2+((y-v)/s)**2))*strength;
      const corner=bell(side*.16,.25,.13,.10),lip=bell(0,.25,.22,.1);
      let delta;
      if(name==='jawOpen')delta=[0,-h*.09*strength*Math.max(0,Math.min(1,(.29-y)*10)),0];
      else if(name==='browInnerUp')delta=[0,h*.045*bell(0,.59,.18,.07),0];
      else if(name.startsWith('eye'))delta=[0,h*(.48-y)*bell(side*.2,.48,.15,.07),0];
      else if(name==='mouthFunnel'||name==='mouthPucker')delta=[-w*x*lip*.36,h*(y-.25)*lip*(name==='mouthFunnel'?.6:0),d*.045*lip];
      else if(name.startsWith('mouthStretch'))delta=[side*w*.065*corner,0,0];
      else delta=[side*w*.02*corner,(name.startsWith('mouthSmile')?1:-1)*h*.045*corner,0];
      delta.forEach((v,k)=>{
        data.writeFloatLE(v,i*12+k*4);
        const value=data.readFloatLE(i*12+k*4);
        lo[k]=Math.min(lo[k],value);hi[k]=Math.max(hi[k],value);
      });
    }
    if(![...lo,...hi].every(Number.isFinite)||Math.max(...hi,...lo.map(Math.abs))<h*.001)continue;
    // glTF requires identical target ordering across all material primitives.
    for(const {part:p,start,count} of best.parts){
    const lo=[0,0,0],hi=[0,0,0];
    for(let j=0;j<count*3;j++){
      const x=data.readFloatLE(start*12+j*4);
      lo[j%3]=Math.min(lo[j%3],x);hi[j%3]=Math.max(hi[j%3],x);
    }
    const bufferView=doc.bufferViews.push({buffer:doc.buffers.length,byteOffset:data.length*chunks.length+start*12,byteLength:count*12,target:34962})-1;
    const POSITION=doc.accessors.push({bufferView,componentType:5126,count,type:'VEC3',min:lo,max:hi})-1;
    (p.targets??=[]).push({POSITION});
    }
    chunks.push(data);added.push(name);
  }
  check(added.length,'The head has too little usable front detail for automatic expression shapes.');
  const data=Buffer.concat(chunks);
  doc.buffers.push({byteLength:data.length,uri:'data:application/octet-stream;base64,'+data.toString('base64')});
  mesh.extras??={};
  (mesh.extras.targetNames??=[]).push(...added);
  const zeros=added.map(()=>0);
  (mesh.weights??=Array(existing).fill(0)).push(...zeros);
  if(node.weights)node.weights.push(...zeros);
  return {mesh:node.mesh,added};
}
module.exports={prepare};
