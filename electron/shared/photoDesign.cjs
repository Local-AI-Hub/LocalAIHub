const cutout=require('./cutout.cjs');
const defaults={spacing:.18,hardness:.8,flow:1,pressure:'off'};
const grid=mode=>Array.from({length:mode==='mesh'?9:4},(_,i)=>{
  const n=mode==='mesh'?3:2;
  return [i%n/(n-1),Math.floor(i/n)/(n-1)];
});
function range(x,min,max,label){
  if(!Number.isFinite(x)||x<min||x>max)throw Error('Choose '+label+' between '+min+' and '+max+'.');
  return x;
}
function color(c){
  if(typeof c!=='string'||!/^#[0-9a-f]{6}$/i.test(c))throw Error('Choose a six-digit fill color.');
  return c;
}
function brush(b={}){
  const {spacing,hardness,flow,pressure}={...defaults,...b};
  if(!['off','size','opacity','both'].includes(pressure))throw Error('Choose a brush pressure mode.');
  const tip=b.tip??'round',paint=b.paint??'normal';
  if(!['round','square'].includes(tip)||!['normal','smudge','mixer'].includes(paint))throw Error('Choose round or square and normal, smudge or mixer.');
  return {...(b.tip||b.paint||b.angle!=null||b.aspect!=null?{tip,paint,angle:range(b.angle??0,-180,180,'tip angle'),aspect:range(b.aspect??1,.1,1,'tip aspect')}:{}),spacing:range(spacing,.05,2,'dab spacing'),hardness:range(hardness,0,1,'hardness'),flow:range(flow,.01,1,'flow'),pressure};
}
function preset(b={}){
  return {...brush(b),width:range(b.width,.001,.05,'brush width'),opacity:range(b.opacity,0,1,'brush opacity')};
}
function fill(f){
  if(typeof f==='string')return color(f);
  if(!['linear','radial'].includes(f?.type)||!cutout.point(f.from)||!cutout.point(f.to)||f.from.every((v,i)=>v===f.to[i]))
    throw Error('Give the gradient separate start and end points inside the layer.');
  if(!Array.isArray(f.stops)||f.stops.length<2||f.stops.length>16)throw Error('Use two to sixteen gradient stops.');
  const stops=f.stops.map(({at,color:c,opacity=1},i)=>{
    if(i&&at<=f.stops[i-1].at)throw Error('Keep gradient stops in increasing order.');
    return {at:range(at,0,1,'stop position'),color:color(c),opacity:range(opacity,0,1,'stop opacity')};
  });
  return {type:f.type,from:f.from,to:f.to,stops};
}
function validate(s,shape){
  const out={};
  if(s.brush||s.pressures){
    if(shape!=='brush')throw Error('Use brush settings on a brush stroke.');
    out.brush=brush(s.brush);
    if(s.pressures){
      if(!Array.isArray(s.pressures)||s.pressures.length!==s.points.length)throw Error('Save one pen pressure per brush point.');
      out.pressures=s.pressures.map(p=>range(p,0,1,'pen pressure'));
    }
  }
  if(s.fill!=null||s.noStroke){
    if(!['path','rectangle','ellipse'].includes(shape))throw Error('Apply fills to shapes or pen paths.');
    if(s.fill!=null)out.fill=fill(s.fill);
    if(s.noStroke)out.noStroke=true;
  }
  if(shape==='path'||s.path){
    const nodes=s.path?.nodes;
    if(!['path','text'].includes(shape)||!Array.isArray(nodes)||nodes.length<2||nodes.length>256||s.points.length!==2)
      throw Error('Use two frame corners and 2 to 256 anchors for a path.');
    if(s.path.closed&&nodes.length<3)throw Error('Close a path with at least three anchors.');
    const checked=cutout.contours([nodes.length===2?[...nodes,nodes[0]]:nodes])[0].slice(0,nodes.length);
    out.path={nodes:checked,closed:!!s.path.closed};
    if(shape==='text'){
      out.path.offset=range(s.path.offset??0,0,1,'path offset');
      out.path.reverse=!!s.path.reverse;
    }
  }
  if(shape==='text'){
    if(s.baseline!=null)out.baseline=range(s.baseline,-4096,4096,'baseline shift');
    if(s.kerning!=null){
      if(!Array.isArray(s.kerning)||s.kerning.length>2000)throw Error('Use a list of spacing adjustments before each glyph.');
      out.kerning=s.kerning.map(k=>range(k,-1024,1024,'glyph spacing'));
    }
  }
  if(s.warp){
    const {mode,points}=s.warp;
    const n=s.warp.columns??Math.sqrt(points?.length),rows=points?.length/n;
    if(shape!=='image'||!['perspective','mesh'].includes(mode)||!Array.isArray(points)||
      (mode==='mesh'?![n,rows].every(v=>Number.isInteger(v)&&v>=3&&v<=9):n!==2||rows!==2)||!points.every(cutout.point))
      throw Error('Use a two by two perspective grid or mesh with 3 to 9 rows and columns.');
    for(let y=0;y<rows-1;y++)for(let x=0;x<n-1;x++){
      const i=y*n+x,quad=[points[i],points[i+1],points[i+n+1],points[i+n]];
      quad.forEach(([ax,ay],j)=>{
        const [bx,by]=quad[(j+1)%4],[cx,cy]=quad[(j+2)%4];
        if((bx-ax)*(cy-ay)-(by-ay)*(cx-ax)<.00001)throw Error('Keep warp corners in order without folding the grid.');
      });
    }
    out.warp={mode,points,...(rows!==n?{columns:n}:{})};
  }
  return out;
}
function pathPixels(s,w,h){
  const [[ax,ay],[bx,by]]=s.points;
  const points=cutout.flatten(s.path.nodes,Math.abs(bx-ax)*w,Math.abs(by-ay)*h,s.path.closed)
    .map(([x,y])=>[x+Math.min(ax,bx)*w,y+Math.min(ay,by)*h]);
  return s.path.reverse?points.reverse():points;
}
function sample(e){return e.pointerType==='pen'&&Number.isFinite(e.pressure)?Math.max(0,Math.min(1,e.pressure)):null;}
function special(s){return s.path||s.warp||s.brush||s.fill||s.noStroke||s.baseline||s.kerning;}
module.exports={defaults,validate,brush,preset,grid,pathPixels,sample,special};
