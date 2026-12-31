const assert=require('assert/strict'),fs=require('fs/promises'),path=require('path');
const {convert}=require('../electron/companion/modelPreview');
module.exports=async({folder,check,foreign})=>{
  const png=await fs.readFile(path.join(folder,'test.png'));
  const bin=Buffer.alloc(Math.ceil((68+png.length)/4)*4);
  [0,0,0,1,0,0,0,1,0,0,0,1,0,0,1].forEach((v,i)=>bin.writeFloatLE(v,i*4));
  [0,1,2].forEach((v,i)=>bin.writeUInt16LE(v,60+2*i));png.copy(bin,68);
  const glb=(change=()=>{})=>{
    const g={asset:{version:'2.0'},scenes:[{nodes:[0]}],nodes:[{mesh:0,translation:[1,2,3]}],
      meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1},indices:2,material:0}]}],
      buffers:[{byteLength:bin.length}],bufferViews:[[0,36],[36,24],[60,6],[68,png.length]].map(([byteOffset,byteLength])=>({buffer:0,byteOffset,byteLength})),
      accessors:['VEC3','VEC2','SCALAR'].map((type,i)=>({type,componentType:i===2?5123:5126,count:3,bufferView:i})),
      images:[{bufferView:3,mimeType:'image/png'}],textures:[{source:0}],
      materials:[{pbrMetallicRoughness:{baseColorFactor:[.5,1,1,1],baseColorTexture:{index:0}}}]};
    change(g);
    const raw=JSON.stringify(g),json=Buffer.from(raw.padEnd(Math.ceil(raw.length/4)*4));
    const b=Buffer.alloc(28+json.length+bin.length);
    [0x46546c67,2,b.length,json.length,0x4e4f534a].forEach((v,i)=>b.writeUInt32LE(v,i*4));
    json.copy(b,20);b.writeUInt32LE(bin.length,20+json.length);b.writeUInt32LE(0x004e4942,24+json.length);bin.copy(b,28+json.length);
    return b;
  };
  for(const change of [g=>g.images[0].uri='file:///secret',g=>g.buffers[0].uri='https://example.invalid',
    g=>g.nodes[0].children=[0],g=>g.accessors[0].count=5000000,g=>g.bufferViews[0].byteLength=2,
    g=>g.meshes[0].primitives[0].mode=1,g=>g.extensionsRequired=['KHR_draco_mesh_compression']])assert.throws(()=>convert(glb(change)));
  const source=glb();assert.throws(()=>convert(source.subarray(0,-1)));assert.throws(()=>convert(Buffer.alloc(16777217)));
  const bomb=Buffer.from(source);bomb.writeUInt32BE(65535,bomb.indexOf(png)+16);
  assert.throws(()=>convert(bomb));
  const file=path.join(folder,'test.glb');await fs.writeFile(file,source);
  const row=(await check('outputs',{offset:0})).items.find(i=>i.name==='test.glb');assert(row);
  await foreign('modelPreview',{id:row.id});
  const part=await check('modelPreview',{id:row.id});
  const query={id:part.id,offset:0};await foreign('download',query);
  const data=Buffer.from((await check('download',query)).data,'base64');
  assert.equal(data.readUInt32LE(0),1);assert.equal(data.readUInt32LE(4),3);assert.equal(data.readFloatLE(12),.5);
  assert.equal(data.readFloatLE(48),1);assert.deepEqual(data.subarray(124),png);
  assert.deepEqual(await fs.readFile(file),source);
  await fs.appendFile(file,'changed');await check('download',query,422);
  console.log('Embedded GLB, geometry, material and texture parity, malformed data and isolation passed');
};
