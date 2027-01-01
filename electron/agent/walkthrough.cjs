const vec={type:'array',minItems:3,maxItems:3,items:{type:'number'}};
const names={type:'array',items:{type:'string'},maxItems:512};
const schema={type:'object',additionalProperties:false,properties:{
 switchedLights:names,sampleProps:{type:'boolean'},sourceHash:{type:'string'},scene:{type:'string'},frame:{type:'integer'},include:names,collision:names,
 pages:{type:'array',items:{type:'integer',minimum:0,maximum:31}},resolution:{type:'integer',enum:[64,128,256,512,1024,2048]},
 samples:{type:'integer',minimum:1,maximum:128},floor:{type:'string'},start:vec,windows:{type:'boolean'},
 interactions:{type:'array',items:{type:'object',additionalProperties:false,properties:{
 object:{type:'string'},kind:{type:'string',enum:['hinge','slide','drawer','switch','pickup']},degrees:{type:'number'},pivot:vec,delta:vec}}},
 zones:{type:'array',items:{type:'object',additionalProperties:false,properties:{center:vec,radius:{type:'number'},indices:{type:'array',items:{type:'integer'}}}}}
}};
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e6);
const keys=(v,s)=>v&&typeof v==='object'&&Object.keys(v).every(k=>Object.hasOwn(s.properties,k));
function valid(p){
 const name=n=>typeof n==='string'&&n.length>0&&n.length<=255;
 const array=(a,max)=>Array.isArray(a)&&a.length<=max;
 return keys(p,schema)&&/^[a-f0-9]{64}$/.test(p.sourceHash)&&name(p.scene)&&Number.isInteger(p.frame)&&Math.abs(p.frame)<=1048574&&
 array(p.include,512)&&p.include.every(name)&&new Set(p.include).size===p.include.length&&
 array(p.switchedLights,32)&&p.switchedLights.every(name)&&typeof p.sampleProps==='boolean'&&
 array(p.collision,512)&&p.collision.includes(p.floor)&&p.collision.every(n=>p.include.includes(n))&&
 vector(p.start)&&array(p.pages,512)&&p.pages.length===p.include.length&&p.pages.every(n=>Number.isInteger(n)&&n>=0&&n<32)&&
 schema.properties.resolution.enum.includes(p.resolution)&&Number.isInteger(p.samples)&&p.samples>=1&&p.samples<=128&&typeof p.windows==='boolean'&&
 array(p.interactions,128)&&p.interactions.every(a=>keys(a,schema.properties.interactions.items)&&a.object!==p.floor&&p.include.includes(a.object)&&
 (!a.pivot||vector(a.pivot))&&(['switch','pickup'].includes(a.kind)||(['slide','drawer'].includes(a.kind)&&vector(a.delta)&&Math.hypot(...a.delta)>.001&&Math.hypot(...a.delta)<100)||
 (a.kind==='hinge'&&Number.isFinite(a.degrees)&&Math.abs(a.degrees)>0&&Math.abs(a.degrees)<=180)))&&
 new Set(p.interactions.map(a=>a.object)).size===p.interactions.length&&
 array(p.zones,64)&&p.zones.every(z=>keys(z,schema.properties.zones.items)&&vector(z.center)&&Number.isFinite(z.radius)&&z.radius>0&&array(z.indices,512)&&z.indices.every(i=>Number.isInteger(i)&&i>=0&&i<p.include.length));
}
function propose(info,sourceHash,scene,frame){
 const list=info.objects.filter(o=>!o.cast);
 if(!list.length||list.length>512)throw Error('Choose a smaller scene with 1 to 512 static meshes.');
 const area=({bounds:[a,b]})=>(b[0]-a[0])*(b[1]-a[1]);
 const floor=list.find(o=>/floor|ground/i.test(o.name))||list.reduce((a,b)=>area(a)>area(b)?a:b);
 const [lo,hi]=floor.bounds;
 const include=list.map(o=>o.name);
 const interactions=[];
 for(const {name:object,bounds:[a,b]} of list){
  if(object===floor.name)continue;
  if(/drawer|sliding/i.test(object))interactions.push({object,kind:/drawer/i.test(object)?'drawer':'slide',delta:[0,-.42,0]});
  else if(/door/i.test(object))interactions.push({object,kind:'hinge',degrees:90,pivot:[a[0],(a[1]+b[1])/2,a[2]]});
  else if(/switch|pickup/i.test(object))interactions.push({object,kind:/switch/i.test(object)?'switch':'pickup'});
 }
 return {scene,frame,sourceHash,include,collision:[...include],floor:floor.name,start:[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,hi[2]],
  interactions,switchedLights:interactions.some(i=>i.kind==='switch')?info.lights.slice(0,32).map(l=>l.name):[],sampleProps:false,pages:list.map((_,i)=>Math.floor(i/32)),resolution:512,samples:4,zones:[],windows:false};
}
module.exports={schema,valid,propose};
