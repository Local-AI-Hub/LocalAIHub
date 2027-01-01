// Shared by the graph validator, MCP discovery and the inspector.
const refinement=require('./assetRefinement.cjs');
const motionOptions=require('../agent/motionOptions.cjs');
const definitions={};
const kinds=['mesh','character','scene3d','motion','renderset'];
const port=(id,kind=id,required=true,label=id)=>({
 id,label,required,...(Array.isArray(kind)?{kind:'any',allowedKinds:kind}:{kind})
});
const scene=port('scene','scene3d'),mesh=port('mesh'),actor=port('actor','character');
const model=port('mesh',['mesh','character']),report=port('report','text');
const images={...port('images','any'),allowedKinds:['image'],collectionBehavior:'only'};
const identityKeys='faceWidth forehead temples skullDepth browHeight browArch browDepth eyeSize eyeSpace eyeHeight eyeDepth eyeTilt eyeOpen eyeWidth bridge noseWidth noseLength noseDepth tipAngle cheekbone cheekHeight cheekVolume mouthWidth mouthHeight mouthDepth upperLip lowerLip cornerLift jawWidth jawHeight chinLength chinDepth chinWidth earSize earHeight earDepth earAngle'.split(' ');
const extras={options:{}};
function define(type,label,description,inputPorts,outputPorts,configDefaults={}){
 definitions[type]={type,label,description,category:outputPorts.length?'3D Studio':'Outputs',
  inputPorts,outputPorts,configDefaults,terminal:!outputPorts.length};
}
const reconstruction={engine:'triposr',environment:'triposr',mode:'lowVram',resolution:96,isolation:'auto',threshold:0,depth:.4,single:false,...extras};
const render={mode:'still',size:720,samples:4,start:0,end:23,engine:'cycles',device:'cpu',textureLimit:1024,lod:1,denoise:true,qc:true,correct:false,passes:false,...extras};
const target={objectId:'actor',start:0,end:23,...extras};
define('blenderWalkthrough','Blender to Godot','Inspect a trusted packed scene, then review the proposed plan in options before converting. Outputs inspection JSON or a portable playable project ZIP. Requires Godot 4.8 for conversion.',[],[port('file'),report],{filePath:'',trusted:false,scene:'',frame:1,task:'inspect',options:{}});
define('godotProject','Godot Project','Only confirm trusted local Godot 4 projects. Validate a script-free compatibility copy with a res:// main text scene. Optional GLB, texture and audio go in hub_assets. File returns a project ZIP or a Windows x64 release ZIP for a configured all-resources preset. Requires matching templates for export. No gameplay test.',
 [port('model',['mesh','character'],false),port('texture','image',false),port('audio','audio',false)],[port('file'),report],
 {projectFolder:'',trusted:false,task:'validate',preset:''});
define('humanoitCharacter','Humanoit Character','Fit a local Humanoit identity with faceValues (-100 to 100), optional expressions, eye and dental anatomy, Mixamo or Godot naming. Requires official setup. For a dressed character supply nativeGlb from Humanoit Animation rig with neutral A bind and embedded textures. Alternatively supply a self-contained portableGlb to preserve its existing materials, accessories, rig and shapes instead of fitting.',[],[port('character'),report],
 {heightCm:175,shouldersCm:33.2,muscularity:.2,pose:'a',color:'#929aa8',face:true,identity:'neutral',faceValues:{},profile:'mixamo',anatomy:false,portableGlb:'',nativeGlb:''});
define('photogrammetry','Photo Reconstruction','Register 8–48 overlapping, matching JPEG or PNG photos of one textured rigid object. Requires linked CPU COLMAP and OpenMVS. Enter a centered pinhole focal length in pixels or 0 to estimate it.',[images],[mesh,report],{focalPx:0});
define('depthShot','Depth Camera Shot','Animate a photo with optional white-near depth or linked Depth Anything Small. Travel is a percentage, limited to 2%. Flat renders a control. Size is the longest edge.',[port('image'),port('depth','image',false)],[port('video'),port('depthMap','image'),port('blend','file'),report],
 {travelX:1.5,travelY:0,frames:48,fps:24,size:720,flat:false});
define('meshInput','Mesh Input','Read a local GLB or glTF and bundle its dependencies.',[],[mesh,report],{filePath:''});
define('imageTo3D','Image to 3D','Reconstruct one image with local TripoSR, rounded silhouette or brightness relief. Optional 1K TripoSR field bake with vertex fallback.',[port('image')],[mesh,port('mask','image'),report],{...reconstruction,...refinement.defaults,bake:false});
define('batchImageTo3D','Batch Image to 3D','Convert an ordered collection independently, one local job at a time. Optional 1K TripoSR field bake.',[images],[port('models','collection:file'),report],{...reconstruction,...refinement.defaults,bake:false});
define('multiView3D','Multi-view Reconstruction','Build one visual hull from two to sixteen ordered photographs. Angles are in degrees.',[images],[mesh,port('mask','image'),report],{...reconstruction,engine:'hull',angles:[]});
define('turntable3D','Turntable Reconstruction','Extract one full revolution from a video in seconds.',[port('video')],[mesh,port('mask','image'),report],{...reconstruction,engine:'hull',count:8,start:0,duration:2,reverse:false});
define('meshCleanup','Mesh Cleanup','Clean a static mesh or refine it with photo views, triangle target, high-to-low transfer and estimated material maps.',[mesh],[mesh,report],{weld:.0001,ratio:1,holes:0,smoothing:0,uv:false,normalize:false,largest:false,...refinement.defaults,...extras});
define('meshOutput','Mesh Output','Save a self-contained model in Outputs.',[model],[],{title:'Model'});
define('studioFile','3D Artifact to File','Expose a model, scene reference, motion or render manifest as a general file.',[port('asset',kinds)],[port('file')]);
define('characterPreparation','Character Preparation','Fit a biped, build a skeleton or package a skinned model. Review deformation warnings per model.',[model],[port('character'),report],{method:'packageCharacter',pose:'auto',skeleton:'chain',rigid:false,...extras});
define('studioScene','Studio Scene Input','Copy a saved scene ID or open a portable Studio folder. Revision zero uses the latest.',[],[scene],{projectId:'',revision:0,folderPath:''});
define('studioAssembly','Scene Assembly','Add models to a private scene. Use named slots, construction steps and timed actions.',[{...scene,required:false},...['actor','prop','extra'].map(id=>port(id,['character','mesh'],false))],[scene,report],
 {actor:'actor',prop:'prop',extra:'extra',steps:[],operations:[],actions:[],fps:24});
define('studioReview','Studio Review','Pause on a private copy. Open it in Studio, edit and approve the saved revision.',[scene],[scene]);
define('studioPhysics','Physics Bake','Bake rigid objects or cloth, or inspect contacts. Options accept Studio physics parameters.',[scene],[scene,report],{task:'rigid',id:'prop',start:0,end:48,floor:0,...extras});
for(const [type,label] of [['clothBake','Garment Cloth / Bedding'],['hairBake','Strand Hair']])
 define(type,label,'Bake a trusted Blender target to a separate editable project and relative point cache. Keep the output folder together.',[],[port('file'),report],
 {filePath:'',trusted:false,scene:'Scene',target:'',start:1,end:24,options:{colliders:[]}});
define('blenderMotionQA','Blender Motion QA','Evaluate a trusted animation and report stance, sliding, wrist rotation and sudden motion. Specify support and bone mapping in options.',[],[port('file'),report],
 {filePath:'',trusted:false,scene:'Scene',armature:'Armature',start:1,end:24,options:{plane:{point:[0,0,0],normal:[0,0,1]}}});
define('bodyMotion','Body Motion','Draft procedural movement on a mapped actor. Connect the motion to Apply Motion on the same scene. Options use body settings.',[scene],[port('motion'),report],{...target,motion:'walk',backend:'mediapipe'});
define('motionCapture3D','Motion Capture','Extract body or face motion from video against a mapped actor.',[scene,port('video')],[port('motion'),report],{...target,mode:'body',backend:'mediapipe',smoothing:.35});
define('facialMotion','Facial Animation','Draft speech from audio or generate an expression, blink or gaze.',[scene,port('audio','audio',false)],[port('motion'),report],{...target,action:'speech',weights:{jawOpen:.5}});
define('applyMotion','Apply Motion','Apply captured or facial keys to their matching rig. Retarget through a source actor for other rigs.',[scene,port('motion')],[scene,report],{objectId:'actor'});
define('retargetMotion','Retarget Motion','Transfer authored motion or an embedded clip between mapped actors. Clip -1 uses authored keys.',[scene],[scene,report],{...target,sourceId:'source',clip:-1,at:0,rootScale:1,mapping:{}});
define('studioPreview','3D Preview','Create a framed thumbnail or a rotating video directly from a model.',[model],[port('image'),port('video'),port('render','renderset')],{...render,mode:'thumbnail',engine:'auto'});
define('studioRender','Studio Render','Queue a private scene in Blender. Output ports follow the chosen format.',[scene],[port('image'),port('video'),port('file'),port('render','renderset')],render);
define('renderReview','Render Quality Review','Report exposure and unusual frames. Optionally rerender a corrected copy and retain the original.',[port('render','renderset')],[port('render','renderset'),report,port('flagged','text')],{correct:false,failOnIssues:false});
define('renderDelivery','Render Delivery','Export a reviewed still, movie, Blender file, sequence or EXR manifest. Optionally append media to Video.',[port('render','renderset')],[port('image'),port('video'),port('file')],{format:'image',videoProjectId:'',append:false,seconds:3});
function outputs(node){
 const def=definitions[node.type],cfg={...def.configDefaults,...node.config};
 const format=node.type==='renderDelivery'?cfg.format:['studioRender','studioPreview'].includes(node.type)?
  (['still','thumbnail'].includes(cfg.mode)?'image':['mp4','turntable'].includes(cfg.mode)?'video':'file'):null;
 return def.outputPorts.filter(p=>!format||p.id==='render'||p.id===format);
}
// The inspector, assistant schemas and preflight all use these per-node rules.
// Shared field names such as mode and engine have different domains by node.
const choice=(...values)=>({enum:values});
const range=(minimum,maximum,type='number')=>({type,minimum,maximum});
const integer=(min,max)=>range(min,max,'integer');
const frames={start:integer(0,100000),end:integer(0,100000)};
const materialOptions={material:choice('vertex','preserve','solid'),metalness:range(0,1),roughness:range(0,1)};
const meshLimits={ratio:range(.05,1),weld:range(0,.05)};
const assemblyActions=choice('attach','transfer','reach','sit','hinge','unlink','place','camera','dialogue','cuts','light','environment','surface','collect');
const reconstructionRules={
 options:{properties:{...materialOptions,...meshLimits,normalize:{type:'boolean'}}},
 engine:choice('triposr','rounded','relief'),environment:choice('triposr','forge'),
 mode:choice('lowVram','cpu'),resolution:choice(64,96,128,192,256),
 isolation:choice('auto','alpha','border','subject'),threshold:range(0,1),
 depth:{exclusiveMinimum:0,maximum:1}
};
const hull={...reconstructionRules,engine:choice('hull')};
const renderRules={
 ...frames,mode:choice('still','mp4','sequence','blend','turntable'),engine:choice('cycles','eevee'),
 device:choice('cpu','auto','cuda','optix','hip','oneapi','metal'),size:integer(64,3840),
 samples:integer(1,128),textureLimit:integer(64,8192),lod:range(.01,1),
 options:{properties:{threads:integer(1,64),noise:range(.001,1),bounces:integer(0,32),
  transparent:{type:'boolean'},blur:{type:'boolean'}}}
};
const surface={frameSpan:range(.5,10),target:integer(0,200000),views:{maxItems:6,items:{type:'object'}},preset:choice(...refinement.presets),delight:range(0,1)};
const rules={
 blenderWalkthrough:{task:choice('inspect','convert'),options:require('../agent/walkthrough.cjs').schema},
 godotProject:{task:choice('validate','export')},
 photogrammetry:{focalPx:range(0,100000)},
 depthShot:{travelX:range(-100,100),travelY:range(-100,100),frames:integer(2,240),fps:integer(1,60),size:integer(256,1280)},
 clothBake:{...frames},hairBake:{...frames},blenderMotionQA:{...frames,options:motionOptions.schema},
 bodyMotion:{...frames,backend:choice('mediapipe','sam'),motion:choice('capture','walk','run','turn','idle','gesture','reach','sit','stand','stereo')},
 humanoitCharacter:{identity:choice('neutral','iris','lena','mira','noa','orion','kai','ari'),profile:choice('mixamo','godot'),faceValues:{type:'object',properties:Object.fromEntries(identityKeys.map(k=>[k,range(-100,100)])),additionalProperties:false},heightCm:range(135,220),shouldersCm:range(22,54),muscularity:range(0,1),pose:choice('a','relaxed')},
 imageTo3D:{...reconstructionRules,...surface},batchImageTo3D:{...reconstructionRules,...surface},
 multiView3D:{...hull,angles:{maxItems:16,items:range(-3600,3600)}},
 turntable3D:{...hull,count:integer(3,16),start:{minimum:0},duration:{exclusiveMinimum:0,maximum:600}},
 meshCleanup:{...surface,holes:integer(0,100),smoothing:integer(0,10),...meshLimits,
  options:{properties:{...materialOptions,smooth:{type:'boolean'}}}},
 characterPreparation:{options:{properties:{segments:integer(2,32)}},method:choice('packageCharacter','fit','skeleton'),pose:choice('auto','A','T'),
  skeleton:choice('chain','quadruped','creature','mechanical','custom')},
 studioScene:{revision:{type:'integer',minimum:0}},
 studioAssembly:{fps:integer(1,120),steps:{maxItems:32},actions:{maxItems:100,items:{type:'object',required:['task'],properties:{task:assemblyActions}}},operations:{maxItems:100}},
 studioPhysics:{...frames,task:choice('rigid','cloth','collisions'),floor:{...range(-1000,1000),type:['number','null']},
  options:{properties:{gravity:range(0,50),mass:range(.001,10000),quality:integer(2,32),friction:range(0,1),
   bounce:range(0,1),pin:choice('none','edge','corners'),grid:integer(4,28),bending:range(0,100),
   radius:range(.001,1),tolerance:range(0,.5),self:{type:'boolean'}}}},
 motionCapture3D:{...frames,backend:choice('mediapipe','sam'),mode:choice('body','face'),smoothing:range(0,.95)},
 facialMotion:{...frames,action:choice('speech','expression','blink','gaze')},
 retargetMotion:{...frames,clip:{type:'integer',minimum:-1},at:integer(0,99999),rootScale:range(0,100)},
 studioPreview:{...renderRules,engine:choice('auto','cycles','eevee'),mode:choice('thumbnail','turntable')},studioRender:renderRules,
 renderDelivery:{format:choice('image','video','file'),seconds:range(.01,3600)}
};
function choices(type){
 return Object.fromEntries(Object.entries(rules[type]||{}).filter(([,rule])=>rule.enum).map(([key,rule])=>[key,rule.enum]));
}
function fieldError(name,value,rule){
 if(rule.enum&&!rule.enum.includes(value))return 'Choose '+name+' from '+rule.enum.join(', ')+'.';
 if(rule.type==='integer'&&!Number.isInteger(value))return 'Use a whole number for '+name+'.';
 if(rule.type==='number'&&!Number.isFinite(value))return 'Enter a number for '+name+'.';
 if(rule.type==='boolean'&&typeof value!=='boolean')return 'Turn '+name+' on or off.';
 if(typeof value==='number'&&(value<rule.minimum||value>rule.maximum||value<=rule.exclusiveMinimum)){
  const low=rule.exclusiveMinimum!==undefined?'above '+rule.exclusiveMinimum:'at least '+rule.minimum;
  return 'Set '+name+' to '+low+(rule.maximum===undefined?'':' and at most '+rule.maximum)+'.';
 }
 if(rule.maxItems!==undefined&&value.length>rule.maxItems)return 'Use at most '+rule.maxItems+' entries for '+name+'.';
 for(const [key,sub] of Object.entries(rule.properties||{})){
  if(Object.hasOwn(value,key)){
   const error=fieldError(key,value[key],sub);
   if(error)return error;
  }
 }
}
function validate(node){
 const defaults=definitions[node.type].configDefaults;
 if(node.type==='blenderMotionQA'){
  const qa={...defaults,...node.config};
  const problem=motionOptions.validate(qa.options,qa.armature,qa.start,qa.end);
  if(problem)return problem;
 }
 const c={...defaults,...node.config};
 for(const [key,def] of Object.entries(defaults)){
  const value=c[key];
  if(value===null&&rules[node.type]?.[key]?.type?.includes('null'))continue;
  if(value===null||typeof value!==typeof def||Array.isArray(value)!==Array.isArray(def)||
     (typeof def==='number'&&!Number.isFinite(value)))return 'Check the '+key+' setting.';
  const rule=rules[node.type]?.[key];
  if(rule){
   const error=fieldError(key,value,rule);
   if(error)return error;
  }
 }
 if(['clothBake','hairBake','blenderMotionQA'].includes(node.type)&&(!c.trusted||!c.scene||!(node.type==='blenderMotionQA'?c.armature:c.target)||!/^[a-z]:[\\/][^:]+\.blend$/i.test(c.filePath)||c.end<=c.start||c.end-c.start>=3000))return 'Confirm a trusted local Blender scene and select 2 to 3000 frames.';
 if(node.type==='motionCapture3D'&&c.backend==='sam'&&c.mode!=='body')return 'Use MediaPipe for facial tracking.';
 if(node.type==='bodyMotion'&&c.backend==='sam'&&!['capture','stereo'].includes(c.motion))return 'Choose capture or stereo for the SAM backend.';
 if(node.type==='blenderWalkthrough'&&(!c.trusted||!c.scene||!c.filePath||!Number.isInteger(c.frame)||!['inspect','convert'].includes(c.task)||c.task==='convert'&&!require('../agent/walkthrough.cjs').valid(c.options)))return 'Confirm the trusted source, scene, frame and reviewed conversion plan.';
 if(node.type==='godotProject'){
  if(!c.trusted||!/^([a-z]:[\\/])[^:]+$/i.test(c.projectFolder))return 'Choose a local project folder and confirm that you trust it.';
  if(c.task==='export'&&!/^[\w][\w .()-]{0,79}$/.test(c.preset))return 'Enter the Windows Desktop preset name.';
 }
 if(node.type==='humanoitCharacter'&&c.nativeGlb&&(c.portableGlb||! /\.glb$/i.test(c.nativeGlb)))return 'Choose one Animation rig GLB or one portable GLB.';
 if(node.type==='humanoitCharacter')for(const [k,v] of Object.entries(c.faceValues)){
   if(!identityKeys.includes(k)||!Number.isFinite(v)||Math.abs(v)>100)return 'Use a supported faceValues field from -100 to 100. Check '+k+'.';
 }
 if(node.type==='humanoitCharacter'&&!/^#[a-f0-9]{6}$/i.test(c.color))return 'Use a six-digit hex material color such as #929aa8.';
 if('project' in defaults){
  const o=Object.fromEntries(Object.keys(refinement.defaults).map(k=>[k,c[k]]));
  const error=refinement.validate(o,node.type!=='meshCleanup');
  if(error)return error;
  if(node.type==='batchImageTo3D'&&o.views.length)return 'Project each batch input separately. Leave the additional views empty.';
  if(refinement.enabled(o)&&(c.ratio??c.options?.ratio??1)!==1)return 'Use the triangle target with a cleanup ratio of 1.';
  if(c.engine&&c.engine!=='triposr'&&(o.project||o.views.length||o.preset!=='none'&&!o.transfer))return 'Choose TripoSR for automatic UV texture baking.';
 }
 if(c.bake&&(c.engine!=='triposr'||(c.options?.material||'vertex')!=='vertex'))return 'Baking requires TripoSR with vertex colors as fallback.';
 const length=c.end-c.start+1;
 if(node.type==='studioPhysics'){
  const max={rigid:600,cloth:120,collisions:300}[c.task];
  if(length>max||length<2&&c.task!=='collisions')return 'Choose '+(c.task==='collisions'?1:2)+' to '+max+' frames for this physics operation.';
 }
 if(['studioRender','studioPreview'].includes(node.type)&&!['still','thumbnail'].includes(c.mode)&&length>10000)return 'Render up to 10,000 frames at a time.';
 if(['bodyMotion','facialMotion','motionCapture3D'].includes(node.type)&&length>600)return 'Choose up to 600 performance frames.';
 if(node.type==='retargetMotion'&&(length>6000||c.end>=100000||c.at+length>100000))return 'Transfer up to 6,000 frames and stay below frame 100,000.';
 if(node.type==='multiView3D'&&(!Array.isArray(c.angles)||c.angles.length===1||c.angles.length>16||!c.angles.every(v=>Number.isFinite(v)&&Math.abs(v)<=3600)))return 'Use automatic angles or enter one angle per view.';
 if(node.type==='meshInput'&&!/\.(glb|gltf)$/i.test(c.filePath||''))return 'Choose a local GLB or glTF model.';
 if(node.type==='studioScene'&&!c.projectId&&!c.folderPath)return 'Choose a Studio scene or portable folder.';
 if(c.options&&(!Object.keys(c.options).every(k=>!['__proto__','constructor','prototype'].includes(k))||typeof c.options!=='object'||Array.isArray(c.options)))return 'Use a JSON object for additional settings.';
 if(c.start!=null&&c.end!=null&&(!Number.isInteger(c.start)||!Number.isInteger(c.end)||c.start<0||c.end<c.start))return 'Choose an ordered frame range.';
 if(node.type==='studioAssembly'){
  if(![c.operations,c.actions,c.steps].every(a=>a.every(x=>x&&typeof x==='object'&&!Array.isArray(x))))return 'Supply an object for each scene edit.';
  if(c.actions.some(step=>!assemblyActions.enum.includes(step.task)))return 'Choose a scene layout or interaction action.';
 }
}
module.exports={definitions,kinds,outputs,validate,rules,choices};
