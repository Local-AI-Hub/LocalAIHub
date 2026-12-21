const {check}=require('../shared/performance.cjs');
function repair({holes=0,smoothing=0,uv=false}={}){
  check(Number.isInteger(holes)&&holes>=0&&holes<=100&&Number.isInteger(smoothing)&&smoothing>=0&&smoothing<=10&&typeof uv==='boolean','Choose 0 to 100 hole edges and up to 10 smoothing passes.');
  return {holes,smoothing,uv};
}
const point=p=>Array.isArray(p)&&p.length===3&&p.every(x=>Number.isFinite(x)&&x>=0&&x<=1);
function settings({type='chain',segments=5,rigid=type==='mechanical',weights=[],bones=[]}={}){
  check(['quadruped','creature','mechanical','chain','custom'].includes(type)&&Number.isInteger(segments)&&segments>=2&&segments<=32&&typeof rigid==='boolean','Select a skeleton and 2 to 32 segments.');
  const list=[];
  function add(name,head,tail,parent=null){
    check(typeof name==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,47}$/.test(name)&&!list.some(b=>b.name.toLowerCase()===name.toLowerCase())&&
      point(head)&&point(tail)&&head.some((x,i)=>x!==tail[i])&&(list.length?list.some(b=>b.name===parent):parent==null),
      'Use unique bone names, distinct endpoints inside 0 to 1 and parents listed before their children. Start with one root.');
    list.push({name,head,tail,parent});
  }
  if(type==='custom'){
    check(Array.isArray(bones)&&bones.length>=1&&bones.length<=96,'Supply 1 to 96 custom bones.');
    for(const b of bones)add(b?.name,b?.head,b?.tail,b?.parent);
  }else if(type==='quadruped'||type==='creature'){
    add('pelvis',[.5,.75,.6],[.5,.5,.65]);
    add('back',[.5,.5,.65],[.5,.25,.68],'pelvis');
    add('neck',[.5,.25,.68],[.5,.16,.84],'back');
    add('head',[.5,.16,.84],[.5,0,.83],'neck');
    for(const [side,x] of [['L',.8],['R',.2]])for(const [leg,y,parent] of [['Front',.25,'back'],['Hind',.75,'pelvis']]){
      const name=leg+side,mid=y+(leg==='Front'?.055:-.055);
      add(name,[x,y,.6],[x,mid,.32],parent);
      add(name+'Lower',[x,mid,.32],[x,y,.08],name);
      add(name+'Paw',[x,y,.08],[x,y-.09,.03],name+'Lower');
    }
    for(let i=0;i<segments;i++)add('Tail'+i,[.5,.75+.25*i/segments,.6],[.5,.75+.25*(i+1)/segments,.6],i?'Tail'+(i-1):'pelvis');
    if(type==='creature')for(const [s,x] of [['L',1],['R',0]])add('Wing'+s,[.5,.35,.7],[x,.48,.96],'back');
  }else{
    for(let i=0;i<segments;i++)add('Link'+i,[.5,.5,i/segments],[.5,.5,(i+1)/segments],i?'Link'+(i-1):null);
  }
  check(Array.isArray(weights)&&weights.length<=64&&weights.every(w=>w&&list.some(b=>b.name===w.bone)&&point(w.center)&&Number.isFinite(w.radius)&&w.radius>0&&w.radius<=2&&Number.isFinite(w.strength)&&w.strength>=0&&w.strength<=1),'Choose a known bone, normalized center, radius and correction strength from zero to one.');
  return {type,rigid,bones:list,weights};
}
module.exports={settings,repair};
