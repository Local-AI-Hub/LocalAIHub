const clock=require('../shared/editorClock.cjs');
const {offset}=require('../shared/videoFx.cjs');

// Invert the integral of each linear speed segment. Preserve subframe
// timestamps until the final fps filter samples the sequence clock.
function retime(r,fps,frames){
  const x='(N/'+(r.flow?4:1)+')';
  let expr;
  for(let i=r.keys.length-1;i>=0;i--){
    const a=r.keys[i],b=r.keys[i+1],base=offset(r,a.frame),delta='('+x+'-'+base+')';
    const slope=b?(b.speed-a.speed)/(b.frame-a.frame):0;
    const local=slope?'2*'+delta+'/('+a.speed+'+sqrt(max(0,'+a.speed**2+'+('+2*slope+')*'+delta+')))':delta+'/'+a.speed;
    const value=a.frame+'+'+local;
    expr=b?'if(lt('+x+','+offset(r,b.frame)+'),'+value+','+expr+')':value;
  }
  return 'fps='+clock.text(fps)+',tpad=stop_mode=clone:stop=4'+
    (r.flow?',format=yuv444p,minterpolate=fps='+clock.text(fps,4)+':mi_mode=mci:mc_mode=aobmc:me_mode=bidir:mb_size=8:vsbmc=1:scd=fdiff':'')+
    ",settb="+clock.base(fps,10000)+",setpts='round(("+expr+")*10000)',fps="+clock.text(fps)+':round=up:start_time=0,trim=end_frame='+frames+',settb='+clock.base(fps)+',setpts=N';
}
function curve(keys,get,base){
  if(!keys?.length)return base;
  function part(lo,hi){
    if(lo===hi){
      const a=keys[lo],b=keys[lo+1],v=get(a);
      if(!b||get(b)===v)return String(v);
      return v+'+('+(get(b)-v)+')*clip((N-'+a.frame+')/'+(b.frame-a.frame)+',0,1)';
    }
    const mid=Math.floor((lo+hi)/2);
    return 'if(lt(N,'+keys[mid+1].frame+'),'+part(lo,mid)+','+part(mid+1,hi)+')';
  }
  return part(0,keys.length-1);
}
const center=(r,k)=>curve(r.keys,p=>p[k],r[k]);
function matte(f,preview){
  const key=f.key,m=f.mask;
  if(!key&&!m)return '';
  const rgb=['r(X,Y)','g(X,Y)','b(X,Y)'];
  let coverage='alpha(X,Y)',channels=[...rgb];
  if(key){
    const target=rgb.map((_,i)=>parseInt(key.color.slice(1+i*2,3+i*2),16)/255);
    const dist='sqrt(('+rgb.map((v,i)=>'('+v+'/65535-'+target[i]+')^2').join('+')+')/3)';
    const keep='clip(('+dist+'-'+key.tolerance+')/'+Math.max(.00001,key.softness)+',0,1)';
    coverage+='*'+keep;
    const i=target.indexOf(Math.max(...target)),a=rgb[(i+1)%3],b=rgb[(i+2)%3];
    channels[i]+='-max(0,'+rgb[i]+'-max('+a+','+b+'))*'+key.spill;
  }
  if(m){
    const dist='sqrt(((X/W-('+center(m,'x')+'))/'+m.rx+')^2+((Y/H-('+center(m,'y')+'))/'+m.ry+')^2)';
    coverage+='*('+(m.invert?'1-':'')+'clip((1-'+dist+')/'+Math.max(.00001,m.feather)+',0,1))';
  }
  const show=preview&&(key?.matte||m?.matte);
  return ',geq='+['r','g','b'].map((v,i)=>v+"='"+(show?coverage:channels[i])+"'").join(':')+":a='"+(show?'65535':coverage)+"':interpolation=nearest";
}
// Map a destination quadrilateral back to the unit square using the
// adjugate of the square-to-quad projective matrix.
function inverse([a,b,c,d]){
  const x=b.x-c.x,y=b.y-c.y,u=d.x-c.x,v=d.y-c.y;
  const dx=a.x-b.x+c.x-d.x,dy=a.y-b.y+c.y-d.y;
  const g=(dx*v-u*dy)/(x*v-u*y),h=(x*dy-dx*y)/(x*v-u*y);
  const A=b.x-a.x+g*b.x,B=d.x-a.x+h*d.x,C=a.x,D=b.y-a.y+g*b.y,E=d.y-a.y+h*d.y,F=a.y;
  const z=A*E-B*D;
  return [E-F*h,C*h-B,B*F-C*E,F*g-D,A-C*g,C*D-A*F,D*h-E*g,B*g-A*h].map(n=>n/z);
}
function warp(f){
  if(!f?.pin&&!f?.stabilize&&!f?.lens)return '';
  let x,y;
  if(f.lens){
    const {radial,skew,crop}=f.lens;
    const factor='((1+('+radial+')*2*((X/W-.5)^2+(Y/H-.5)^2))/'+crop+')';
    x='.5+(X/W-.5)*'+factor+'+('+skew+')*(Y/H-.5)';
    y='.5+(Y/H-.5)*'+factor;
  }else if(f.pin){
    const p=f.pin,base=inverse(p.points),keys=p.keys.map(k=>({frame:k.frame,v:inverse(k.points)}));
    const coeff=i=>'('+curve(keys,k=>k.v[i],base[i])+')';
    const row=i=>coeff(i)+'*X/W+'+coeff(i+1)+'*Y/H+';
    const denom='('+row(6)+'1)';
    x='('+row(0)+coeff(2)+')/'+denom;y='('+row(3)+coeff(5)+')/'+denom;
  }else{
    const s=f.stabilize;
    const coord=(v,k)=>'.5+('+v+'-.5)/'+s.crop+'+(('+center(s,k)+')-'+s[k]+')*'+s.strength;
    x=coord('X/W','x');y=coord('Y/H','y');
  }
  const init='st(0,'+x+');st(1,'+y+');';
  const sample=k=>k+'(clip(ld(0)*W,0,W-1),clip(ld(1)*H,0,H-1))';
  return ',geq='+['lum','cb','cr'].map(k=>k+"='"+init+sample(k)+"'").join(':')+
    ":a='"+init+"between(ld(0),0,1)*between(ld(1),0,1)*"+sample('alpha')+"'";
}
module.exports={curve,retime,matte,warp};
