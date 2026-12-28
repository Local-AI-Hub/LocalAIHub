import {loadEpic} from './src/epic/index.js'
import {project,calculate} from './src/app/models.js'
import {posedRig,skinSurface} from './src/studio/rig-export.js'
import {joinRig} from './src/rig/combined.js'
import {performanceSettings} from './src/head/performance.js'
import * as T from 'three'
const b=await loadEpic({native:false})

await b.enableReference()
const head=await b.enableHead()
const s=project('neutral')
const cfg=JSON.parse(process.env.HUB_FIT)
import {faceSettings,controls,allPresets} from './src/head/catalog.js'
import {dentition} from './src/portrait/dentition.js'
if(!Object.hasOwn(allPresets,cfg.identity)||Object.entries(cfg.faceValues).some(([k,v])=>!controls.some(c=>c.id===k)||!Number.isFinite(v)||Math.abs(v)>100))throw Error('Invalid identity')
s.head=faceSettings(cfg.identity)
Object.assign(s.head.values,cfg.faceValues)
s.pose=cfg.pose
import {reduceGameRig} from './src/rig/game.js'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {writeFileSync} from 'node:fs'
import {transientShapes} from './src/rig/morphs.js'
import {exportGeometry} from './src/studio/bake.js'
globalThis.FileReader=class {readAsArrayBuffer(blob){blob.arrayBuffer().then(value=>{this.result=value;this.onloadend()})}}

s.targets={0:cfg.heightCm,21:cfg.shouldersCm,29:cfg.muscularity}
const m=calculate(b,s)

const rig=joinRig(posedRig(b,m),b,m,performanceSettings(s))

const geom=new T.BufferGeometry()
geom.setAttribute('position',new T.BufferAttribute(m.positions,3))
const g=exportGeometry({body:b,geometry:geom,exportNormals:()=>new T.BufferAttribute(m.normals,3)})
skinSurface(g,b,m)
const all=await transientShapes(head,performanceSettings(s))
const shapes=cfg.face?all:[]

rig.skin(g,'Fitted body',shapes)

const out=new T.Group();out.userData.ultrahuman={heightCm:m.stature,shapes:shapes.length}
const mesh=new T.SkinnedMesh(g,new T.MeshStandardMaterial({color:cfg.color}))
mesh.name='Fitted_body';out.add(rig.root,mesh);mesh.bind(rig.skeleton);mesh.normalizeSkinWeights()
if(cfg.anatomy){
  const group=new T.Group()
  dentition(group,m.head,b.head.mirrorVertex).update(m.head)
  const attach=(geometry,name,material)=>{
    geometry.applyMatrix4(rig.space.model)
    rig.skin(geometry,name,shapes)
    geometry.userData={}
    const part=new T.SkinnedMesh(geometry,material)
    part.name=name
    out.add(part)
    part.bind(rig.skeleton,new T.Matrix4())
    part.normalizeSkinWeights()
  }
  const teeth=group.getObjectByName('Teeth').geometry
  teeth.deleteAttribute('tissue')
  teeth.deleteAttribute('restPoint')
  attach(teeth,'Teeth',new T.MeshStandardMaterial({name:'Dental',vertexColors:true,roughness:.35}))
  for(const key of ['eyeLeft','eyeRight']){
    const eye=new T.BufferGeometry()
    eye.setAttribute('position',new T.BufferAttribute(m.head[key].slice(),3))
    eye.setIndex(new T.BufferAttribute(m.head.layout[key],1))
    eye.computeVertexNormals()
    eye.computeBoundingSphere()
    const center=eye.boundingSphere.center
    const colors=[]
    for(let i=0;i<eye.attributes.position.count;i++){
      const v=new T.Vector3().fromBufferAttribute(eye.attributes.position,i).sub(center)
      const r=Math.hypot(v.x,v.y)/eye.boundingSphere.radius
      colors.push(...new T.Color(v.z<0||r>.46?0xeeeae4:r<.17?0x111111:0x536965).toArray())
    }
    eye.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    attach(eye,key==='eyeLeft'?'Left eye':'Right eye',new T.MeshStandardMaterial({name:key,vertexColors:true,roughness:.22}))
  }
}
reduceGameRig(out,rig,{profile:cfg.profile})
if(rig.skeleton.bones.length!==52||!Number.isFinite(m.stature))throw Error('Unexpected Humanoit rig')
const bytes=await new GLTFExporter().parseAsync(out,{binary:true})
writeFileSync(process.env.HUB_OUTPUT,Buffer.from(bytes),{flag:'wx'})
console.log(JSON.stringify({identity:cfg.identity,faceValues:cfg.faceValues,profile:cfg.profile,anatomy:cfg.anatomy,heightCm:m.stature,joints:52,expressions:shapes.length}))
