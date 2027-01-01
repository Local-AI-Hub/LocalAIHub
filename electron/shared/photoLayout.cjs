const {geometry}=require('./photoGeometry.cjs');
function rows(s,measure){
  const max=s.wrapWidth||Infinity,spacing=s.tracking||0;
  const width=t=>measure(t)+Math.max(0,Array.from(t).length-1)*spacing;
  const lines=[];
  for(const paragraph of s.text.replace(/\r/g,'').split('\n')){
    let current='';
    for(const token of paragraph.match(/\S+\s*|^\s+/gu)||[]){
      if(current&&width(current+token.trimEnd())>max){lines.push(current.trimEnd());current='';}
      for(const ch of token){if(current&&width(current+ch)>max&&!/\s/u.test(ch)){lines.push(current.trimEnd());current='';}current+=ch;}
    }
    lines.push(current.trimEnd());
  }
  return lines;
}
function frame(s,w,h){
  const {pts}=geometry(s,w,h),xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
  const x=Math.min(...xs),y=Math.min(...ys);
  const width=s.shape==='text'&&!s.path?s.wrapWidth||Math.max(s.fontSize*w,...s.text.split('\n').map(line=>line.length*s.fontSize*w*.6)):Math.max(1,Math.max(...xs)-x);
  const height=s.shape==='text'&&!s.path?s.fontSize*w*(s.lineSpacing||1.2)*Math.max(1,s.text.split('\n').length)+(s.paragraphSpacing||0)*(s.text.split('\n').length-1):Math.max(1,Math.max(...ys)-y);
  return {x,y,width,height};
}
function box(s,w,h){
  const f=frame(s,w,h);
  if(s.layout)return {...s.layout};
  return {...f,anchorX:.5,anchorY:.5,x:f.x+f.width/2,y:f.y+f.height/2};
}
function matrix(s,w,h){
  if(!s.layout)return null;
  const f=frame(s,w,h),b=s.layout,r=(s.rotation||0)*Math.PI/180;
  const sx=b.width/f.width*(s.scale||1),sy=b.height/f.height*(s.scale||1);
  const a=Math.cos(r)*sx,c=-Math.sin(r)*sy,d=Math.cos(r)*sy,e=Math.sin(r)*sx;
  const x=f.x+b.anchorX*f.width,y=f.y+b.anchorY*f.height;
  return [a,e,c,d,b.x-a*x-c*y,b.y-e*x-d*y];
}
function validate(b){
  const range=(k,min,max)=>{const n=b[k];if(!Number.isFinite(n)||n<min||n>max)throw Error('Choose a valid layout '+k+'.');return n;};
  return {x:range('x',-65536,65536),y:range('y',-65536,65536),width:range('width',.01,65536),height:range('height',.01,65536),anchorX:range('anchorX',0,1),anchorY:range('anchorY',0,1)};
}
function arrange(recipe,op,w,h){
  if(!Array.isArray(op.ids)||new Set(op.ids).size!==op.ids.length)throw Error('Select distinct layers.');
  const selected=op.ids.map(id=>recipe.strokes.find(s=>s.id===id));
  const distribute=op.kind==='distributeLayers';
  if(selected.length<(distribute?3:2)||selected.some(s=>!s||s.locked))throw Error('Select enough unlocked layers to arrange.');
  const axis=op.axis;if(!['x','y'].includes(axis))throw Error('Choose the horizontal or vertical axis.');
  const size=axis==='x'?'width':'height',anchor=axis==='x'?'anchorX':'anchorY';
  const entries=selected.map(s=>{const b=box(s,w,h);return {s,b,start:b[axis]-b[anchor]*b[size]};}).sort((a,b)=>a.start-b.start);
  const min=entries[0].start,max=Math.max(...entries.map(v=>v.start+v.b[size]));
  const ratio={start:0,center:.5,end:1}[op.align];
  if(!distribute&&ratio===undefined)throw Error('Choose start, center or end alignment.');
  const gap=(max-min-entries.reduce((n,v)=>n+v.b[size],0))/(entries.length-1);
  let cursor=min;
  for(const {s,b} of entries){b[axis]=(distribute?cursor:min+(max-min-b[size])*ratio)+b[anchor]*b[size];s.layout=validate(b);cursor+=b[size]+gap;}
  return op.ids;
}
module.exports={box,frame,matrix,validate,arrange,rows};
