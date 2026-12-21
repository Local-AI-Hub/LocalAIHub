const React=require('react'),{renderToString}=require('react-dom/server'),assert=require('assert/strict');
const {buildSync}=require('esbuild');
const source=buildSync({stdin:{contents:"export {PerformancePanel} from './src/components/Performance';export {default as StudioStage} from './src/components/StudioStage'",resolveDir:process.cwd()},write:false,bundle:true,platform:'node',packages:'external',format:'cjs'}).outputFiles[0].text;
const components={};
new Function('require','module',source)(require,{exports:components});
for(const reference of [undefined,{filePath:'reference.mp4',start:0,duration:5,inSeconds:0,notes:[],fps:24}]){
 for(const object of [undefined,{id:'actor',type:'skeleton',name:'Actor',source:'actor.glb',clip:-1,rig:{skin:0,map:{},faceControls:{}}}]){
  const project={id:'test',revision:1,objects:object?[object]:[],fps:24,reference};
  const props={project,object,frame:1,range:[0,12],Field:'input'};
  for(const component of Object.values(components))assert(renderToString(React.createElement(component,props)).length>0);
 }
}
console.log('Studio panel render checks passed');
// Seed the normally asynchronous open state for server rendering. No browser or WebGL.
const fs=require('fs'),path=require('path');
const studioSource=fs.readFileSync('src/components/Studio.jsx','utf8')
 .replace("import './studio.css';",'')
 .replace('setProject]=useState(null)','setProject]=useState(initialId)')
 .replace('showPerformance]=useState(false)','showPerformance]=useState(!!initialId.reference)');
const compiled=buildSync({stdin:{contents:studioSource,loader:'jsx',resolveDir:path.resolve('src/components')},write:false,bundle:true,platform:'node',packages:'external',format:'cjs'}).outputFiles[0].text;
const panel={};
new Function('require','module',compiled)(require,panel);
function Harness({initialId}){
 const tree=panel.exports.default({initialId,labels:{},leaveRef:{current:null}});
 function check(node){
  const children=node?.props?.children;
  if(!children)return;
  const keys=new Set();
  React.Children.forEach(children,c=>{
   if(c?.key!=null){assert(!keys.has(c.key),'Duplicate sibling key '+c.key);keys.add(c.key);}
   check(c);
  });
 }
 check(tree);
 return tree;
}
for(let i=0;i<6;i++){
 const initialId={version:1,name:'Fixture',id:'scene-'+i,revision:1,objects:[],fps:24,background:'#181818',light:'studio',camera:null,missing:[],reference:i%2?{filePath:'test.mp4',duration:3,inSeconds:0,start:0,notes:[]}:undefined};
 const html=renderToString(React.createElement(Harness,{initialId}));
 assert.equal(html.split('Motion transfer &amp; Blender rigs').length-1,1);
}
console.log('Studio sidebar keys and reference-backed projects passed');
