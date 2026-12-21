const modes=['linear','hold','smooth','easeIn','easeOut'];
const frame=k=>Array.isArray(k)?k[0]:k.frame;
function ensure(ok,message='Check the animation layer, frame range and blend settings.'){
  if(!ok)throw Error(message);
}
function curve(c){
  ensure(c===undefined||modes.includes(c)||(Array.isArray(c)&&c.length===2&&c.every(n=>Number.isFinite(n)&&n>=0&&n<=1)),'Choose interpolation or two Bézier weights from zero to one.');
}
function weight(t,c){
  if(t>=1)return 1;
  if(Array.isArray(c))return 3*(1-t)**2*t*c[0]+3*(1-t)*t*t*c[1]+t**3;
  return c==='hold'?0:c==='smooth'?t*t*(3-2*t):c==='easeIn'?t*t:c==='easeOut'?t*(2-t):t;
}
function layers(list,validateKeys){
  if(list===undefined)return;
  ensure(Array.isArray(list)&&list.length<=16);
  const ids=new Set();
  for(const l of list){
    ensure(l&&typeof l.id==='string'&&/^[\w-]{1,80}$/.test(l.id)&&!ids.has(l.id));
    ids.add(l.id);
    ensure(typeof l.name==='string'&&l.name.trim()&&l.name.length<=80&&['add','replace'].includes(l.mode));
    ensure(Number.isFinite(l.weight)&&l.weight>=0&&l.weight<=1&&typeof l.enabled==='boolean');
    ensure([l.start,l.end,l.fadeIn,l.fadeOut].every(v=>Number.isInteger(v)&&v>=0&&v<=100000)&&l.start<=l.end&&l.fadeIn+l.fadeOut<=l.end-l.start);
    validateKeys(l);
  }
}
function strength(l,f){
  if(!l.enabled||f<l.start||f>l.end)return 0;
  return l.weight*Math.min(1,l.fadeIn?(f-l.start)/l.fadeIn:1,l.fadeOut?(l.end-f)/l.fadeOut:1);
}
function mix(a,b,w,mode,scale=false){
  return a.map((v,i)=>mode==='replace'?v+(b[i]-v)*w:scale?v*(1+(b[i]-1)*w):v+b[i]*w);
}
function sample(keys,f,c){
  if(!keys?.length)return;
  let lo=0,hi=keys.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(keys[mid][0]<f)lo=mid+1;else hi=mid;}
  if(!lo||lo===keys.length)return keys[lo?lo-1:0][1];
  const [s,a,shape]=keys[lo-1],[e,b]=keys[lo];
  return mix(a,b,weight((f-s)/(e-s),shape??c),'replace');
}
function evaluate(o,f){
  const result={...o};
  for(const [k,keys] of Object.entries(o.tracks)){
    if(keys.length)result[k]=sample(keys,f,o.curve);
  }
  for(const l of o.layers||[]){
    const w=strength(l,f);
    if(w)for(const [k,keys] of Object.entries(l.tracks)){
      if(keys.length)result[k]=mix(result[k],sample(keys,f,o.curve),w,l.mode,k==='scale');
    }
  }
  if(o.constraintFrames?.length)Object.assign(result,require('./interactions.cjs').at(o,f));
  return result;
}
// Convert a viewport drag back into the base track, undoing each layer in reverse.
function unblend(o,f,k,value){
  let v=value;
  for(const l of [...(o.layers||[])].reverse()){
    const w=strength(l,f),b=sample(l.tracks[k],f,o.curve);
    if(!w||!b)continue;
    ensure(l.mode!=='replace'||w<1,'A replace layer controls this channel. Edit the layer in Graph or mute it first.');
    v=v.map((n,i)=>l.mode==='replace'?(n-b[i]*w)/(1-w):k==='scale'?n/(1+(b[i]-1)*w):n-b[i]*w);
  }
  return v;
}
// Each operation edits one lane. Multiple lanes share one atomic Studio update.
function edit(o,{channel,layerId,frames,action,delta=0,factor=1,pivot=0,curve:shape}){
  const body=channel==='pose';
  ensure(body||['position','rotation','scale'].includes(channel),'Choose a transform or pose track.');
  const root=body?o.rig:o;
  const target=layerId==null?root:root?.layers?.find(l=>l.id===layerId);
  const keys=body?target?.keys:target?.tracks?.[channel];
  ensure(keys&&Array.isArray(frames)&&frames.length&&frames.length<=10000,'Select keys on an existing track.');
  const selected=new Set(frames);
  ensure(keys.filter(k=>selected.has(frame(k))).length===frames.length,'Reload the timeline and select existing keys.');
  ensure(['move','copy','delete','curve','retime'].includes(action),'Choose a timeline edit.');
  ensure(Number.isInteger(delta)&&Number.isFinite(factor)&&factor>0&&Number.isInteger(pivot));
  if(action==='curve'){ensure(shape!=null);curve(shape);}
  const out=[];
  for(const key of keys){
    if(!selected.has(frame(key))){out.push(key);continue;}
    if(action==='delete')continue;
    if(action==='copy')out.push(key);
    const k=structuredClone(key);
    if(action==='curve'){
      if(body)k.curve=shape;else k[2]=shape;
    }else{
      const f=action==='retime'?Math.round(pivot+(frame(k)-pivot)*factor)+delta:frame(k)+delta;
      ensure(f>=0&&f<=100000,'Keep edited keys between frames 0 and 100000.');
      if(body)k.frame=f;else k[0]=f;
    }
    out.push(k);
  }
  out.sort((a,b)=>frame(a)-frame(b));
  ensure(out.every((k,i)=>!i||frame(k)!==frame(out[i-1])),'Two keys would occupy the same frame. Choose a different offset or scale.');
  if(body)target.keys=out;else target.tracks[channel]=out;
}
module.exports={unblend,evaluate,edit,sample,weight,curve,layers,strength,mix,modes,frame};
