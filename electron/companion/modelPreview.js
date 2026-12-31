// Decode only GLB 2 triangle meshes. No loaders, extension handlers or URI resolution.
const {Matrix4,Matrix3,Quaternion,Vector3}=require('three');
const check=v=>{if(!v)throw Error('Unsupported model preview.');};
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const get=(a,i)=>{check(Array.isArray(a)&&uint(i)&&i<a.length&&a[i]);return a[i];};
const vec=(a,n)=>{check(Array.isArray(a)&&a.length===n&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<1e10));return a;};
function textureSize(data,png){
  if(png){
    check(data.length>=33&&data.readUInt32BE(8)===13&&data.toString('ascii',12,16)==='IHDR');
    return [data.readUInt32BE(16),data.readUInt32BE(20)];
  }
  let at=2;
  while(at+9<data.length&&data[at++]===255){
    while(data[at]===255)at++;
    const marker=data[at++],size=data.readUInt16BE(at);
    check(size>=2&&at+size<=data.length);
    if([192,193,194].includes(marker)){
      check(size>=8);return [data.readUInt16BE(at+5),data.readUInt16BE(at+3)];
    }
    check(marker!==218);at+=size;
  }
  throw Error();
}
function convert(b){
  check(b.length>=32&&b.length<=16777216&&b.readUInt32LE()===0x46546c67&&b.readUInt32LE(4)===2&&b.readUInt32LE(8)===b.length);
  const end=20+b.readUInt32LE(12);
  check(end<=1048596&&end%4===0&&end+8<=b.length&&b.readUInt32LE(16)===0x4e4f534a&&b.readUInt32LE(end+4)===0x004e4942);
  const g=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(20,end)));
  const bin=b.subarray(end+8),buffer=get(g.buffers,0);
  check(g.asset?.version==='2.0'&&g.buffers.length===1&&!('uri' in buffer)&&!g.extensionsRequired?.length&&uint(buffer.byteLength)&&
    bin.length%4===0&&bin.length===b.readUInt32LE(end)&&bin.length>=buffer.byteLength&&bin.length-buffer.byteLength<4);
  check((g.materials||[]).length<=64&&(g.images||[]).length<=16&&g.nodes?.length<=1024);
  function view(i){
    const v=get(g.bufferViews,i),off=v.byteOffset??0;
    check(v.buffer===0&&uint(off)&&uint(v.byteLength)&&off+v.byteLength<=buffer.byteLength&&!v.extensions);
    return bin.subarray(off,off+v.byteLength);
  }
  for(const img of g.images||[]){
    check(!('uri' in img)&&['image/png','image/jpeg'].includes(img.mimeType));
    const data=view(img.bufferView);
    check(data.length>=16&&data.length<=4194304&&(img.mimeType==='image/png'?data.readBigUInt64BE()===0x89504e470d0a1a0an:data.readUInt16BE()===65496));
    const [width,height]=textureSize(data,img.mimeType==='image/png');
    check(width>0&&width<=4096&&height>0&&height<=4096);
  }
  function attribute(i,type){
    const a=get(g.accessors,i),v=get(g.bufferViews,a.bufferView),data=view(a.bufferView);
    const n={SCALAR:1,VEC3:3,VEC2:2}[type],width={5121:1,5123:2,5125:4,5126:4}[a.componentType];
    const start=a.byteOffset??0,stride=v.byteStride??n*width;
    check(a.type===type&&!a.sparse&&!a.normalized&&(n===1?[5121,5123,5125].includes(a.componentType):a.componentType===5126)&&
      uint(a.count)&&a.count>0&&a.count<=300000&&uint(start)&&uint(stride)&&stride>=n*width&&stride<=252&&
      start+(a.count-1)*stride+n*width<=data.length);
    return {count:a.count,read(index){
      check(uint(index)&&index<a.count);
      const at=start+index*stride;
      if(n===1)return data.readUIntLE(at,width);
      return vec(Array.from({length:n},(_,k)=>data.readFloatLE(at+k*4)),n);
    }};
  }
  const seen=new Set(),parts=[],low=new Vector3(Infinity,Infinity,Infinity),high=new Vector3(-Infinity,-Infinity,-Infinity);
  let count=0,imageBytes=0;
  function visit(i,parent,depth){
    check(depth<64&&!seen.has(i));seen.add(i);
    const node=get(g.nodes,i);
    const local=node.matrix?new Matrix4().fromArray(vec(node.matrix,16)):new Matrix4().compose(
      new Vector3().fromArray(vec(node.translation??[0,0,0],3)),new Quaternion().fromArray(vec(node.rotation??[0,0,0,1],4)).normalize(),
      new Vector3().fromArray(vec(node.scale??[1,1,1],3)));
    const matrix=parent.clone().multiply(local),normal=new Matrix3().getNormalMatrix(matrix);
    if(node.mesh!==undefined)for(const p of get(g.meshes,node.mesh).primitives){
      check((p.mode??4)===4&&!p.extensions&&parts.length<64);
      const pos=attribute(p.attributes.POSITION,'VEC3');
      const norm=p.attributes.NORMAL===undefined?null:attribute(p.attributes.NORMAL,'VEC3');
      const uv=p.attributes.TEXCOORD_0===undefined?null:attribute(p.attributes.TEXCOORD_0,'VEC2');
      const idx=p.indices===undefined?null:attribute(p.indices,'SCALAR');
      const size=idx?.count??pos.count;
      count+=size;check(size%3===0&&count<=300000);
      const mat=p.material===undefined?{}:get(g.materials,p.material);
      const base=mat.pbrMetallicRoughness||{},tex=base.baseColorTexture;
      const color=vec(base.baseColorFactor??[.8,.8,.85,1],4);
      check(color.every(x=>x>=0&&x<=1));
      let image=Buffer.alloc(0);
      if(tex){
        check(uv&&(tex.texCoord??0)===0);
        image=view(get(g.images,get(g.textures,tex.index).source).bufferView);
        imageBytes+=image.length;check(imageBytes<=6291456);
      }
      const header=Buffer.alloc(24),vertices=Buffer.alloc(size*32);
      header.writeUInt32LE(size);header.writeUInt32LE(image.length,4);
      color.forEach((c,j)=>header.writeFloatLE(c,8+j*4));
      for(let j=0;j<size;j+=3){
        const ids=[j,j+1,j+2].map(k=>idx?idx.read(k):k);
        const points=ids.map(k=>new Vector3().fromArray(pos.read(k)).applyMatrix4(matrix));
        const face=points[1].clone().sub(points[0]).cross(points[2].clone().sub(points[0])).normalize();
        points.forEach((point,t)=>{
          low.min(point);high.max(point);
          const k=ids[t],n=norm?new Vector3().fromArray(norm.read(k)).applyNormalMatrix(normal):face;
          const data=[...point.toArray(),...n.toArray(),...(uv?uv.read(k):[0,0])];
          vec(data,8).forEach((x,l)=>vertices.writeFloatLE(x,(j+t)*32+l*4));
        });
      }
      parts.push({header,vertices,image});
    }
    for(const child of node.children||[])visit(child,matrix,depth+1);
  }
  for(const i of get(g.scenes,g.scene??0).nodes)visit(i,new Matrix4(),0);
  const radius=low.distanceTo(high)/2,center=low.add(high).multiplyScalar(.5).toArray();
  check(count>0&&radius>1e-12);
  const head=Buffer.alloc(4);head.writeUInt32LE(parts.length);
  for(const {vertices} of parts)for(let off=0;off<vertices.length;off+=32)
    for(let k=0;k<3;k++)vertices.writeFloatLE((vertices.readFloatLE(off+4*k)-center[k])/radius,off+4*k);
  return Buffer.concat([head,...parts.flatMap(p=>[p.header,p.vertices,p.image])]);
}
module.exports={convert};
