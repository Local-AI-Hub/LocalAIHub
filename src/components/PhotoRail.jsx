import React,{useEffect,useRef,useState} from 'react';

const paths={
  Path:'M4 18C9 18 13 6 20 6M4 14v8m16-20v8M2 18h4m12-12h4',
  Select:'M5 3l14 10-7 1-3 7z', Pan:'M5 13l-2-3q1-2 3 0l2 2V6q0-3 2-1v5-6q1-3 3-1v7-5q2-3 3 0v6-3q2-2 3 0v6q0 7-7 7-3 0-5-4z',
  Crop:'M6 2v15h15M2 6h15v15', Brush:'M10 13l8-10q3-2 3 1l-8 11zM11 15q-4-3-5 2-1 3-4 3 9 3 10-4',
  Rectangle:'M3 5h18v14H3z',Ellipse:'M21 12a9 7 0 1 0-18 0 9 7 0 1 0 18 0',Line:'M3 20L21 4',Arrow:'M3 20L20 4M10 4h10v10',
  Text:'M4 6V4h16v2M12 4v16M8 20h8',Eyedropper:'M5 15L15 5l4 4L9 19l-6 2zM13 4l7 7M16 6l3-3q3-1 2 2l-3 3',
  Repair:'M5 14l9-9a4 4 0 0 1 6 6l-9 9a4 4 0 0 1-6-6zM8 11l5 5m-2-8 5 5',
  Mask:'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M12 3v18M15 6v12M18 9v6',
  Image:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5', Eye:'M2 12q10-14 20 0-10 14-20 0zM15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  Hidden:'M3 3l18 18M2 12q4-6 8-6m4 0q5 1 8 6-2 3-4 4m-4 2q-7 1-12-6',
  Lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3',Unlock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0'
};
export function PhotoIcon({name}){
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
const shapes=['Path','Line','Arrow','Rectangle','Ellipse'];
const keys={v:'Select',h:'Pan',c:'Crop',b:'Brush',u:'Shapes',t:'Text',i:'Eyedropper',m:'Mask',j:'Repair'};
export function PhotoRail({tool,choose,eyedropper,repair}){
  const [open,setOpen]=useState(false),rail=useRef(null),trigger=useRef(null);
  function activate(name){
    if(name==='Repair'&&!repair)return;
    if(name==='Shapes'){setOpen(v=>!v);return;}
    setOpen(false);
    if(name==='Eyedropper')eyedropper();else choose(name);
  }
  useEffect(()=>{
    function down(e){
      if(e.key==='Escape'&&open){setOpen(false);trigger.current?.focus();return;}
      if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.repeat||e.target.closest?.('input,textarea,select,[contenteditable=true],.editor-popover')||document.querySelector('.editor-project-menu[open]'))return;
      const name=e.key.toLowerCase()==='p'?'Path':keys[e.key.toLowerCase()];if(name){e.preventDefault();activate(name);}
    }
    function outside(e){if(!rail.current?.contains(e.target))setOpen(false);}
    document.addEventListener('keydown',down);document.addEventListener('pointerdown',outside);
    return ()=>{document.removeEventListener('keydown',down);document.removeEventListener('pointerdown',outside);};
  });
  return <nav ref={rail} className="photo-rail" aria-label="Photo tools">{Object.entries(keys).map(([key,name])=>{
    if(name==='Repair'&&!repair)return null;
    const shape=name==='Shapes',label=name==='Pan'?'Hand':name,active=shape?shapes.includes(tool):tool===name;
    return <div className="photo-tool-slot" key={name}><button ref={shape?trigger:undefined} aria-label={label} aria-keyshortcuts={key.toUpperCase()} title={label+' ('+key.toUpperCase()+')'}
      aria-expanded={shape?open:undefined} aria-pressed={name==='Eyedropper'?undefined:active} onClick={()=>activate(name)}>
      <PhotoIcon name={shape?(active?tool:'Rectangle'):name}/>{shape&&<small>▸</small>}</button>
      {shape&&open&&<div className="photo-shapes">{shapes.map(s=><button key={s} aria-pressed={tool===s} onClick={()=>{activate(s);trigger.current?.focus();}}><PhotoIcon name={s}/>{s}</button>)}</div>}
    </div>;
  })}</nav>;
}
