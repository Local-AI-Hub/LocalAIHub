const token = v=>typeof v==='string' && /^[\w-]{43}$/.test(v);
const label = v=>typeof v==='string' && /^[\p{L}\p{N} ._()-]{1,80}$/u.test(v) && !v.includes('..');
const id = v=>typeof v==='string' && /^[\w-]{1,128}$/.test(v);
const number = v=>Number.isSafeInteger(v) && v>=0;
const yes = v=>v===true;
const seq = v=>number(v)&&v>0;
const page = {offset:number};
const selection = {selectionId:id,choiceIndex:v=>Number.isInteger(v)&&v>=-1&&v<64};
const digest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const take=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const optional=v=>v===''||token(v);
const routes = {
  clock:['capture',{}],
  begin:['capture',{take,sha:digest,size:v=>number(v)&&v>0&&v<=2147483648,
    mode:v=>['microphone','webcam','webcamMic'].includes(v),lens:v=>['front','back','none'].includes(v),
    started:v=>number(v)&&v>1000000000000&&v<4102444800000,elapsed:number,
    offset:v=>Number.isSafeInteger(v)&&Math.abs(v)<86400000,uncertainty:v=>number(v)&&v<=60000,
    pc:v=>typeof v==='string'&&(!v||/^recording-\d{14}-[a-f0-9]{8}$/.test(v)),
    session:optional,ticket:optional,rotation:v=>[0,90,180,270].includes(v)}],
  chunk:['capture',{take,at:number,sha:digest,data:v=>typeof v==='string'&&v.length<=699052&&/^[A-Za-z0-9+/]+=*$/.test(v)}],
  finish:['capture',{take}],discard:['capture',{take}],
  deliver:['capture',{take,ticket:token,confirm:yes,seq}],
  pair:['public',{challenge:token,device:token,proof:token,name:label}],
  status:['read',{}], unpair:['read',{seq}],
  pipelines:['read',{...page,query:v=>v===''||label(v)}],
  validate:['run',{id}], start:['run',{id,revision:token,confirm:yes,seq}],
  cancel:['run',{id,seq}],
  outputs:['media',page], recordings:['media',page],
  files:['media',{id:token}], preview:['media',{id:token}], download:['media',{id:token,offset:number}],
  tools:['read',{}], models:['read',{toolId:id,...page}],
  search:['models',{toolId:id,source:id,query:label}],
  check:['models',selection],
  install:['models',{...selection,confirm:yes,lowDiskConfirmed:v=>typeof v==='boolean',seq}],
  stopDownload:['models',{id,seq}]
};
function validate(route,data){
  const spec=Object.hasOwn(routes,route)&&routes[route];
  if(!spec || !data || Array.isArray(data) || typeof data!=='object' ||
    Object.keys(data).length!==Object.keys(spec[1]).length ||
    !Object.entries(spec[1]).every(([k,test])=>Object.hasOwn(data,k)&&test(data[k]))) throw Error();
  return spec[0];
}
module.exports={validate,token};

