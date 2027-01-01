const sides=['left','right'];
const roles=['hips','head',...sides.flatMap(s=>['Foot','Toe','Hand','Forearm','Shin','Thigh','Arm'].map(k=>s+k))];
const name={type:'string',minLength:1,maxLength:200};
const number={type:'number'},positive={...number,exclusiveMinimum:0},frame={type:'integer'};
const array=(items,maxItems,minItems=0)=>({type:'array',items,minItems,maxItems});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const vector=array(number,3,3);
const fields=(keys,rule)=>Object.fromEntries(keys.map(k=>[k,rule]));
const interval=(props,required)=>object({start:frame,end:frame,...props},['start','end',...required]);
const profile={
  plane:object({normal:vector,point:vector},['normal','point']),surface:name,
  map:object(fields(roles,name)),plants:object(fields(sides,array(array(frame,2,2),1000))),
  heightMeters:positive,soleMeters:{...number,minimum:0},wristDegrees:{...positive,maximum:180},
  popDegreesPerSecond:positive,slideFraction:positive,heading:vector,stanceFraction:positive,
  colliders:array(name,16),
  props:array(interval({object:name,kind:{...name,enum:['prop','door']},limit:positive},['object','kind']),16),
  contacts:array(interval({object:name,role:{...name,enum:['hips','leftHand','rightHand']},offset:vector,limit:positive},['object','role']),64),
  references:array(interval({role:{...name,enum:roles},position:vector,direction:vector,shape:name,object:name,value:number,limit:positive},[]),512),
  intentional:array(interval({role:name,metric:name},['role','metric']),100)
};
const schema=object({...profile,actors:array(object({actor:name,...profile},['actor']),3)});
function inspect(v,s,path){
  const bad='Check '+path+'.';
  if(s.type==='object'){
    if(!v||typeof v!=='object'||Array.isArray(v))return bad;
    for(const key of s.required)if(!Object.hasOwn(v,key))return 'Supply '+path+'.'+key+'.';
    for(const key of Object.keys(v)){
      if(!Object.hasOwn(s.properties,key))return 'Unknown blenderMotionQA option '+path+'.'+key+'.';
      const error=inspect(v[key],s.properties[key],path+'.'+key);
      if(error)return error;
    }
  }else if(s.type==='array'){
    if(!Array.isArray(v)||v.length<s.minItems||v.length>s.maxItems)return bad;
    for(let i=0;i<v.length;i++){
      const error=inspect(v[i],s.items,path+'['+i+']');
      if(error)return error;
    }
  }else if(s.type==='string'){
    if(typeof v!=='string'||!v.trim()||v.length>s.maxLength||s.enum&&!s.enum.includes(v))return bad;
  }else if(!Number.isFinite(v)||s.type==='integer'&&!Number.isInteger(v)||v<s.minimum||v>s.maximum||v<=s.exclusiveMinimum)return bad;
}
function validate(options,actor,start,end){
  const error=inspect(options,schema,'options');
  if(error)return error;
  const actors=new Set([actor]);
  const range=(a,b)=>a>=start&&b<=end&&a<=b;
  for(const p of [options,...options.actors||[]]){
    if(p.actor&&actors.has(p.actor))return 'Choose distinct QA actors.';
    if(p.actor)actors.add(p.actor);
    if(p.plane&&p.surface||p===options&&!p.plane&&!p.surface)return 'Choose one support plane or named surface.';
    if(p.plane&&Math.hypot(...p.plane.normal)<=.001||p.heading&&!Math.hypot(...p.heading))return 'Supply a nonzero normal and heading.';
    const bones=Object.values(p.map||{});
    if(new Set(bones).size!==bones.length)return 'Map distinct QA bones.';
    for(const list of Object.values(p.plants||{}))if(list.some(pair=>!range(...pair)))return 'Check QA plant frame ranges.';
    for(const key of ['props','contacts','references','intentional'])
      if(p[key]?.some(r=>!range(r.start,r.end)))return 'Check '+key+' intervals against the sampled frames.';
    for(const r of p.references||[]){
      if(r.shape){
        if(!r.object||r.value===undefined||r.position||r.direction||r.role)return 'Specify a shape, object and expected weight.';
      }else if(!r.role||r.object||r.value!==undefined||!!r.position===!!r.direction||r.direction&&!Math.hypot(...r.direction))
        return 'Specify a mapped role and either a position or a nonzero direction.';
    }
  }
}
module.exports={roles,schema,validate};
