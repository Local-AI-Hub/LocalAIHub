// Resolve isolated groups from the leaves. Unstyled folders remain organizational.
function ancestry(layer,groups){
  const ids=[];
  let id=layer.groupId;
  while(id&&groups?.[id]){
    if(ids.includes(id)||ids.length>=6)throw Error('Use up to six group levels without circular parents.');
    ids.unshift(id);
    id=groups[id].parentId;
    if(id&&!groups[id])throw Error('Choose an existing isolated parent group.');
  }
  return ids;
}
function validate(strokes,groups){
  const paths=strokes.map(s=>ancestry(s,groups));
  for(const id of Object.keys(groups)){
    const a=paths.findIndex(p=>p.includes(id));
    if(a<0){delete groups[id];continue;}
    let b=a;
    while(paths[b]?.includes(id))b++;
    if(paths.slice(b).some(p=>p.includes(id))||strokes[a].clipped||strokes[b]?.clipped)
      throw Error('Keep styled groups together and clipping chains inside the same group.');
  }
}
module.exports={ancestry,validate};
