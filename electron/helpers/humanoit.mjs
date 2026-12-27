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
reduceGameRig(out,rig,{profile:'mixamo'})
if(rig.skeleton.bones.length!==52||!Number.isFinite(m.stature))throw Error('Unexpected Humanoit rig')
const bytes=await new GLTFExporter().parseAsync(out,{binary:true})
writeFileSync(process.env.HUB_OUTPUT,Buffer.from(bytes),{flag:'wx'})
console.log(JSON.stringify({heightCm:m.stature,joints:52,expressions:shapes.length}))
