function apply(recipe,v){
  const states=new Map(v.layers?.map(l=>[l.id,l]));
  if(v.layers?.some(l=>!recipe.strokes.some(s=>s.id===l.id)))throw Error('A comp layer was removed. Recapture the comp before using it.');
  return {...recipe,crop:v.crop||recipe.crop,strokes:recipe.strokes.map(s=>{
    const status=states.get(s.id);
    return status?{...s,hidden:status.hidden,opacity:status.opacity}:s;
  })};
}
module.exports={apply};
