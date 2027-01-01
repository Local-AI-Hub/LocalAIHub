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
  const result={input:choice(g.input??'709',['709','srgb','slog3','logc3','vlog','linear2020','pq']),range:choice(g.range??'auto',['auto','limited','full'])};
  for(const field of ['lift','gamma','gain'])if(g[field])result[field]=triple(g[field],-1,1);
  if(g.lut){
    const p=g.lut.filePath;
    if(typeof p!=='string'||p.length>4096||!/^([a-z]:[\\/]|\/(?!\/))/i.test(p)||!/[.]cube$/i.test(p)||/[\x00-\x1f]/.test(p))throw Error('Select a local .cube file.');
    result.lut={filePath:p,intensity:number(g.lut.intensity??1,0,1)};
  }
  if(g.stack!=null){
    if(!Array.isArray(g.stack)||g.stack.length>8)throw Error('Use up to eight ordered finishing stages.');
    result.stack=g.stack.map(v=>{
      if(!v||typeof v!=='object')throw Error('Choose a finishing stage.');
      const type=choice(v.type,['curve','hsl','region','opacity']),stage={type,disabled:!!v.disabled};
      if(type==='region'){
        if(v.matte)stage.matte=true;
        Object.assign(stage,grade({secondary:v},frames).secondary);
        if(v.points){
          if(!Array.isArray(v.points)||v.points.length<3||v.points.length>12)throw Error('Use 3 to 12 clockwise polygon points.');
          stage.points=v.points.map(p=>({x:number(p.x,0,1),y:number(p.y,0,1)}));
          if(v.planeKeys?.length){
            if(stage.keys?.length)throw Error('Use center keys or plane keys on a region.');
            if(!Array.isArray(v.planeKeys)||v.planeKeys.length>64||stage.points.length>5)throw Error('Animate 3–5 vertices with up to 64 keys.');
            let last=-1;
            stage.planeKeys=v.planeKeys.map(k=>{
              if(!Number.isInteger(k.frame)||k.frame<=last||k.frame>=frames||k.points?.length!==stage.points.length)throw Error('Order polygon keys inside the clip with the same number of vertices.');
              last=k.frame;
              const points=grade({stack:[{type:'region',points:k.points}]},frames).stack[0].points;
              if(points.length===4)require('./videoFx.cjs').quad(points);
              return {frame:last,points};
            });
          }
          stage.points.forEach((a,i,P)=>{
            const b=P[(i+1)%P.length];
            if(P.some(c=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)<-1e-8)||Math.hypot(b.x-a.x,b.y-a.y)<.001)
              throw Error('Use a convex clockwise polygon.');
          });
        }
      }else if(type==='curve'){
        stage.channel=choice(v.channel??'rgb',['rgb','r','g','b']);
        stage.points=require('./layerEffects.cjs').effects({curve:v.points}).curve;
        if(!stage.points)throw Error('Supply curve points.');
      }else if(type==='opacity')stage.amount=number(v.amount,0,1);
      else{
        Object.assign(stage,{hue:number(v.hue,0,360),width:number(v.width,1,180),softness:number(v.softness??10,0,180),
          exposure:number(v.exposure??0,-3,3),saturation:number(v.saturation??1,0,3)});
        for(const k of ['s','l']){
          const range=v[k]??[0,1];
          if(!Array.isArray(range)||range.length!==2||range[0]>range[1])throw Error('Set the lower and upper qualifier limits in order.');
          stage[k]=range.map(n=>number(n,0,1));
        }
      }
      return stage;
    });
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
