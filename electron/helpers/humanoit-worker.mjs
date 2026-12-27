import {loadIsolated} from './scripts/character-runtime/isolated.mjs'
import {mountMaterials} from './scripts/character-runtime/material-routes.mjs'
import {materialSurface} from './scripts/character-runtime/native-surface.mjs'
import {componentRoute} from './src/character/components.js'
import {build} from 'esbuild'
import {loadEnv} from 'vite'
import {createRequire} from 'node:module'
const home=loadEnv('web',process.cwd(),'HUMANOIT_PREVIEW_HOME').HUMANOIT_PREVIEW_HOME
const {assets,body}=await loadIsolated(home)
const routes=new Map()
await mountMaterials(home,routes,!!body.surfaceFit)
console.log('Verified',assets.size,routes.size,body.vertexCount)
for(const [name,data] of assets)routes.set(componentRoute+name,data)
routes.set(componentRoute+'layout.bin',materialSurface(body).get('layout.bin'))
globalThis.fetch=async url=>{if(!routes.has(url))throw Error('Unmapped local file '+url);return new Response(routes.get(url))}

if(process.env.HUB_OUTPUT){
 const result=await build({stdin:{contents:process.env.HUB_SOURCE,resolveDir:process.cwd()},bundle:true,
   platform:'node',format:'esm',write:false,
   define:{'import.meta.env':JSON.stringify({MODE:'petite',HUMANOIT_PROFILE_ONLY:true,HUMANOIT_STUDENT:true,HUMANOIT_NATIVE_TILES:true})}})
 globalThis.require=createRequire(import.meta.url)
 await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'))
}
