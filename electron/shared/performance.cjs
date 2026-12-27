const frame=f=>Number.isInteger(f)&&f>=0&&f<100000;
function check(ok,message='Check the performance range and key values.'){
  if(!ok)throw Error(message);
}
function reference(r){
  if(r==null)return;
  check(typeof r.filePath==='string'&&r.filePath.length<=4096&&/\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(r.filePath)&&
    !/^[\\/]{2}/.test(r.filePath)&&!r.filePath.includes('\0')&&!r.filePath.slice(2).includes(':')&&/^(?:[a-z]:[\\/]|\/)/i.test(r.filePath),'Choose a local reference video.');
  check(frame(r.start)&&Number.isFinite(r.duration)&&r.duration>0&&Number.isFinite(r.inSeconds)&&r.inSeconds>=0&&r.inSeconds<r.duration&&typeof r.mirror==='boolean','Choose an in-point inside the source and a valid start frame.');
  check(Array.isArray(r.notes)&&r.notes.length<=500,'Use up to 500 performance notes.');
  for(const n of r.notes)check(typeof n.id==='string'&&n.id.length<=80&&frame(n.frame)&&frame(n.end)&&n.frame<=n.end&&typeof n.text==='string'&&n.text.trim()&&n.text.length<=500&&['beat','contact','pose','fix'].includes(n.kind),'Check note text, kind and range.');
}
const seconds=(r,f,fps)=>r.inSeconds+(f-r.start)/fps;
const last=(r,fps)=>Math.min(99999,r.start+Math.ceil((r.duration-r.inSeconds)*fps-1e-7)-1);
function validateCues(cues,start,end){
  check(Array.isArray(cues)&&cues.length>0&&cues.length<=600&&cues.every((c,i)=>c&&Number.isInteger(c.frame)&&
    c.frame>=(i?cues[i-1].frame+1:start)&&c.frame<=end&&['rest','AA','EE','OH','OO','SS','FV','MBP','TH','L','TD','KG','CH','R'].includes(c.shape)&&
    Number.isFinite(c.level)&&c.level>=0&&c.level<=1),'Order mouth cues inside the range with a known shape and strength from 0 to 1.');
}
function validate(directions){
  check(Array.isArray(directions)&&directions.length<=100,'Use up to 100 motion edits per character.');
  const ids=new Set();
  for(const d of directions){
    check(typeof d.id==='string'&&d.id.length<=80&&d.id&&!ids.has(d.id)&&typeof d.name==='string'&&d.name.trim()&&d.name.length<=120&&typeof d.enabled==='boolean');
    ids.add(d.id);
    check(frame(d.start)&&frame(d.end)&&d.start<=d.end&&['linear','smooth','hold'].includes(d.curve));
    check(Array.isArray(d.keys)&&Array.isArray(d.contacts)&&d.keys.length<=600&&d.contacts.length<=600&&(d.keys.length||d.contacts.length),'Supply body keys or contacts.');
    if(d.cues!=null)validateCues(d.cues,d.start,d.end);
    let previous=d.start-1;
    for(const k of d.keys){
      check(frame(k.frame)&&k.frame>previous&&k.frame<=d.end,'Order keys by frame inside the edit range.');
      previous=k.frame;
      const weights=Object.entries(k.weights??{});
      check(k.weights==null||typeof k.weights==='object'&&!Array.isArray(k.weights));
      check(weights.length<=128&&weights.every(([n,v])=>n.length&&n.length<=128&&Number.isFinite(v)&&v>=0&&v<=1),'Use named expression weights from zero to one.');
      check(k.offset||Object.keys(k.rotations||{}).length||weights.length,'Supply body or facial keys.');
    }
    for(const c of d.contacts)check(c.start>=d.start&&c.until<=d.end,'Keep each contact inside the edit range.');
  }
}
// Index only immutable snapshots used for a single review or bake. Interactive
// edits still use fresh keys and no derived data is saved in the project.
const indexKey=Symbol('channel index');
function channelsOf(d){
    const channels=new Map();
    for(const k of d.keys){
      function push(id,value){
        if(!channels.has(id))channels.set(id,[]);
        channels.get(id).push([k.frame,value]);
      }
      for(const [name,value] of Object.entries(k.weights||{}))push('face:'+name,[value]);
      if(k.offset)push('offset',k.offset);
      for(const [id,v] of Object.entries(k.rotations||{}))push(id,v);
    }
    return channels;
}
function compile(r){
  return {...r,directions:(r.directions||[]).map(d=>d.enabled?{...d,[indexKey]:channelsOf(d)}:d)};
}
// The newest enabled direction wins only for the channels that it addresses.
function sample(r,f,pose){
  for(const d of r.directions||[]){
    if(!d.enabled||f<d.start||f>d.end)continue;
    for(const [id,keys] of d[indexKey]||channelsOf(d)){
      let i=0,hi=keys.length-1;
      while(i<hi){
        const mid=(i+hi)>>1;
        if(keys[mid][0]<f)i=mid+1;else hi=mid;
      }
      const [b,y]=keys[i],[a,x]=keys[Math.max(0,i-1)];
      let u=a===b?1:Math.min(1,Math.max(0,(f-a)/(b-a)));
      if(d.curve==='smooth')u=u*u*(3-2*u);
      if(d.curve==='hold'&&u<1)u=0;
      const v=x.map((n,j)=>n+(y[j]-n)*u);
      if(id.startsWith('face:'))(pose.weights??=Object.create(null))[id.slice(5)]=v[0];
      else if(id==='offset')pose.offset=v;else pose.rotations[id]=v;
    }
  }
  return pose;
}
function contacts(r,f){
  const active=new Map();
  for(const group of [r,...(r.directions||[]).filter(d=>d.enabled)]){
    for(const c of group.contacts||[])if(f>=c.start&&f<=c.until)active.set(c.end,c);
  }
  return [...active.values()];
}
module.exports={compile,validateCues,frame,check,reference,seconds,last,validate,sample,contacts};
