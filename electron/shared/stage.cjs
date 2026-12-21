function check(ok,msg='Check production settings and numeric limits.'){if(!ok)throw Error(msg);}
function number(x,min,max,int=false){check(Number.isFinite(x)&&x>=min&&x<=max&&(!int||Number.isInteger(x)));return x;}
function fields(o,keys){check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k)),'Unknown production setting. Check the selected operation.');}
function stage(scene,map){
 const s=scene.stage??{};
 fields(s,['proxies','shots','hdri','style','outline','exposure','ambient','glow','contrast']);
 check(s.hdri===undefined||typeof s.hdri==='string');
 if(s.hdri)check(typeof s.hdri==='string'&&/^(?:[A-Za-z]:[\\/]|\/(?!\/))[^:\0]+[.](hdr|exr)$/i.test(s.hdri)&&s.hdri.length<2048,'Choose an absolute local HDR or EXR file.');
 check(['standard','toon','flat'].includes(s.style??'standard'));
 for(const key of ['proxies','outline','glow','contrast'])check(s[key]===undefined||typeof s[key]==='boolean');
 number(s.exposure??0,-8,8);number(s.ambient??1,0,20);
 check(Array.isArray(s.shots??[])&&(s.shots??[]).length<=500);
 let prev=-1;
 for(const cut of s.shots||[]){
  check(Array.isArray(cut)&&cut.length===2&&number(cut[0],0,100000,true)>prev&&map.get(cut[1])?.type==='camera','Order cuts by frame and choose existing cameras.');
  prev=cut[0];
 }
 for(const o of scene.objects){
  if(o.landscape){
   const {n,heights}=o.landscape;
   number(n,4,96,true);
   check(o.type==='plane'&&Array.isArray(heights)&&heights.length===(n+1)**2&&heights.every(x=>Number.isFinite(x)&&Math.abs(x)<=500),'Check landscape elevations.');
  }
  if(o.aim){
   fields(o.aim,['target','height','autoFocus']);
   check(o.type==='camera'&&map.has(o.aim.target)&&map.get(o.aim.target).type!=='camera'&&typeof o.aim.autoFocus==='boolean','Select a camera and a separate subject.');
   number(o.aim.height,-1000,1000);
  }
  if(o.lamp){
   fields(o.lamp,['kind','energy','size','keys']);
   check(o.type==='group'&&['AREA','SUN','SPOT','POINT'].includes(o.lamp.kind));
   number(o.lamp.energy,0,1e6);number(o.lamp.size,.01,100);
   let last=-1;check(Array.isArray(o.lamp.keys)&&o.lamp.keys.length<=1000);
   for(const pair of o.lamp.keys){check(Array.isArray(pair)&&pair.length===2&&number(pair[0],0,100000,true)>last);number(pair[1],0,1e6);last=pair[0];}
  }
  if(o.finishes!=null){
   check(Array.isArray(o.finishes)&&o.finishes.length<=64,'Use up to 64 additional surface overrides.');
   const used=new Set([o.surface?.slot]);
   for(const v of o.finishes){
    fields(v,['surface','material','color','texture']);
    fields(v.surface,['slot','emission','coat','glass']);fields(v.material,['metalness','roughness']);
    number(v.surface.slot,0,1024,true);check(!used.has(v.surface.slot),'Choose distinct material indices.');used.add(v.surface.slot);
    number(v.surface.emission,0,100);number(v.surface.coat,0,1);number(v.surface.glass,0,1);
    number(v.material.metalness,0,1);number(v.material.roughness,0,1);
    check(typeof v.texture==='string'&&v.texture.length<=2048&&(!v.texture||/[.](png|jpe?g|webp)$/i.test(v.texture))&&typeof v.color==='string'&&/^#[0-9a-f]{6}$/i.test(v.color),'Check the surface image and color.');
   }
  }
  if(o.surface){
   fields(o.surface,['slot','emission','glass','coat']);
   number(o.surface.slot,-1,1024,true);number(o.surface.emission,0,100);
   number(o.surface.glass,0,1);number(o.surface.coat,0,1);
  }
 }
}
function shot(scene,f){return scene.stage?.shots?.filter(([t])=>t<=f).at(-1)?.[1]??scene.camera;}
module.exports={stage,shot,check,number,fields};
