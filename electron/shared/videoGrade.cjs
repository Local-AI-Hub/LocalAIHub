function number(n,min,max){
  if(!Number.isFinite(n)||n<min||n>max)throw Error('Choose a grading value from '+min+' to '+max+'.');
  return n;
}
function choice(v,options){
  if(!options.includes(v))throw Error('Choose a supported color transform or range.');
  return v;
}
function color(c){
  const working=choice(c.working??'709',['709','pq']);
  const output=choice(c.output??working,['709','pq']);
  if(output==='pq'&&working!=='pq')throw Error('Choose a PQ working space before PQ output.');
  return {working,output};
}
function triple(a,min,max){
  if(!Array.isArray(a)||a.length!==3)throw Error('Choose three RGB channel values.');
  return a.map(v=>number(v,min,max));
}
function grade(g,frames){
  const result={input:choice(g.input??'709',['709','srgb','slog3','pq']),range:choice(g.range??'auto',['auto','limited','full'])};
  for(const field of ['lift','gamma','gain'])if(g[field])result[field]=triple(g[field],-1,1);
  if(g.lut){
    const p=g.lut.filePath;
    if(typeof p!=='string'||p.length>4096||!/^([a-z]:[\\/]|\/(?!\/))/i.test(p)||!/[.]cube$/i.test(p)||/[\x00-\x1f]/.test(p))throw Error('Select a local .cube file.');
    result.lut={filePath:p,intensity:number(g.lut.intensity??1,0,1)};
  }
  if(g.secondary){
    const s=g.secondary;
    const sec={x:number(s.x??.5,0,1),y:number(s.y??.5,0,1),rx:number(s.rx??.15,.005,1),ry:number(s.ry??.15,.005,1),
      feather:number(s.feather??.25,0,1),exposure:number(s.exposure??0,-3,3),saturation:number(s.saturation??1,0,3),
      tint:triple(s.tint??[0,0,0],-1,1),invert:!!s.invert};
    if(s.keys?.length){
      if(!Array.isArray(s.keys)||s.keys.length>64)throw Error('Use up to 64 mask positions.');
      let last=-1;
      sec.keys=s.keys.map(k=>{
        if(!Number.isInteger(k.frame)||k.frame<=last||k.frame>=frames)throw Error('Keep mask keys in frame order inside the clip.');
        last=k.frame;
        return {frame:last,x:number(k.x,0,1),y:number(k.y,0,1)};
      });
    }
    result.secondary=sec;
  }
  return result;
}
module.exports={color,grade};
