import photoLimits from '../../electron/shared/photoLimits.cjs';
import React from 'react';

export function cropFromCorners(anchor,point,size,ratio){
  const [x,y]=anchor,[w,h]=size;
  const sx=point[0]<x?-1:1,sy=point[1]<y?-1:1;
  let dx=Math.abs(point[0]-x),dy=Math.abs(point[1]-y);
  if(ratio){
    dx=Math.min(Math.max(dx,dy*h*ratio/w),sx<0?x:1-x,(sy<0?y:1-y)*h*ratio/w);
    dy=dx*w/(h*ratio);
  }
  return {x:sx<0?x-dx:x,y:sy<0?y-dy:y,width:dx,height:dy};
}

function PixelField({label,value,onCommit}){
  return <label>{label} <input key={value} className="store-input w-24" type="number" step="1" defaultValue={value}
    onBlur={e=>{if(e.target.value!==''&&+e.target.value!==value)onCommit(Math.round(+e.target.value));}}/></label>;
}
export default function PhotoLayout({recipe,setRecipe,w,h,ratio,setRatio,snap,setSnap,align,report,cropOnly=false}){
  const crop=recipe.crop;
  const dims={width:Math.max(1,Math.round(crop.width*w)),height:Math.max(1,Math.round(crop.height*h))};
  const guides=recipe.guides||[];
  function resizeCrop(key,pixels){
    const unit=['x','width'].includes(key)?w:h;
    const c={...crop,[key]:pixels/unit};
    if(ratio&&key==='width')c.height=pixels/(ratio*h);
    if(ratio&&key==='height')c.width=pixels*ratio/w;
    if(c.x<0||c.y<0||c.width*w<1||c.height*h<1||c.x+c.width>1.000001||c.y+c.height>1.000001)return report('Keep the crop inside the source image.');
    setRecipe({...recipe,crop:c});
  }
  if(cropOnly)return (
    <div className="flex flex-wrap items-center gap-2"><strong>Crop</strong>
      {['x','y','width','height'].map(k=><PixelField key={k} label={k} value={Math.round(crop[k]*(['x','width'].includes(k)?w:h))} onCommit={v=>resizeCrop(k,v)}/>)}
      <label>Aspect lock <select value={ratio} onChange={e=>setRatio(+e.target.value)}><option value={0}>Free</option>{[[1,1],[16,9],[9,16],[4,3],[3,2]].map(([a,b])=><option key={a+'/'+b} value={a/b}>{a}:{b}</option>)}</select></label>
    </div>
  );
  return <details open className="canvas-layout"><summary>Layout and guides</summary><div className="canvas-sections">
    {['imageSize','canvasSize'].map(k=>{
      const size=recipe[k]||(k==='canvasSize'&&recipe.imageSize)||dims;
      return <div key={k} className="canvas-size"><strong>{k==='imageSize'?'Resize cropped image':'Resize canvas (centered)'}</strong>
        {['width','height'].map(axis=><PixelField key={axis} label={axis==='width'?'Width (px)':'Height (px)'} value={size[axis]} onCommit={v=>{
          const next={...size,[axis]:v};if(!photoLimits.fits(next.width,next.height))return report('Choose dimensions within 16384 pixels and 50.3 megapixels.');
          setRecipe({...recipe,[k]:next});
        }}/>)}
        <button disabled={!recipe[k]} onClick={()=>setRecipe({...recipe,[k]:undefined})}>Reset</button></div>;
    })}
    <div className="canvas-guides"><strong>Guides</strong><div className="photo-actions">
      {['x','y'].map(axis=><button key={axis} disabled={guides.length>=64} onClick={()=>setRecipe({...recipe,guides:[...guides,{axis,position:.5}]})}>Add {axis==='x'?'vertical':'horizontal'}</button>)}
      </div><label><input type="checkbox" checked={snap} onChange={e=>setSnap(e.target.checked)}/> Snap to guides and center</label>
      {guides.map((g,i)=><span className="canvas-guide" key={i}><PixelField label={g.axis==='x'?'Vertical (px)':'Horizontal (px)'} value={Math.round(g.position*(g.axis==='x'?w:h))} onCommit={v=>setRecipe({...recipe,guides:guides.map((item,j)=>i===j?{...g,position:Math.max(0,Math.min(1,v/(g.axis==='x'?w:h)))}:item)})}/><button aria-label="Remove guide" onClick={()=>setRecipe({...recipe,guides:guides.filter((_,j)=>i!==j)})}>Ã—</button></span>)}
    </div>
    <label>Align selected layer to crop <select value="" onChange={e=>align(e.target.value)}><option value="">Choose edge or center</option>{['left','horizontal center','right','top','vertical center','bottom'].map(v=><option key={v}>{v}</option>)}</select></label>
  </div></details>;
}
