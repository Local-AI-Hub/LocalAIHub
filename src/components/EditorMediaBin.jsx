import React,{useRef,useState} from 'react';
import {ProductionLibrary,ProductionTag} from './ProductionAssets';
import Footage from './Footage';
export const assetDrag='application/x-local-ai-hub-editor-asset';
export default function EditorMediaBin({project,action,busy,report}){
  const files=useRef(),folder=useRef(),[oldFolder,setOldFolder]=useState(''),[newFolder,setNewFolder]=useState('');
  const [query,setQuery]=useState(''),[selected,select]=useState(''),[count,setCount]=useState(24);
  const bins=project.smartBins||[],matches=project.binMatches?.[selected];
  const entries=project.media.filter(a=>!matches||matches.includes(a.id)).filter(a=>!project.blankCanvas||a.id!==project.asset.id);
  async function place(asset,track){
    try{
      const result=await window.localAIHub.editorProjects.clipInfo({filePath:asset.filePath});
      if(!result.ok)throw Error(result.message);
      const op={kind:'placeAsset',assetId:asset.id};
      if(track){
        if(['narration','music','effects'].includes(track.kind)&&!result.data.audio)throw Error('Choose a file with an audio stream.');
        op.trackId=track.id;op.frames=Math.max(1,Math.round((result.data.durationSeconds??result.data.frames/30)*(project.sequence.settings?.fps||30)));
        op.frame=track.clips.reduce((end,c)=>Math.max(end,(c.at||0)+c.frames),0);
      }else{
        const src=await window.localAIHub.editorProjects.clipInfo({filePath:project.asset.filePath});
        if(!src.ok)throw Error(src.message);
        const {width,height}=result.data,scale=Math.min(src.data.width/width,src.data.height/height);
        const dx=.5*width*scale/src.data.width,dy=.5*height*scale/src.data.height;
        op.points=[[.5-dx,.5-dy],[.5+dx,.5+dy]];
      }
      await action('batch',{operations:[op]});
    }catch(e){report(e.message);}
  }
  return <details className="editor-project-menu"><summary>Media ({entries.length})</summary><div className="editor-popover media-bin">
    {project.type==='sceneEditor'&&<details><summary>Camera search and numbered frames</summary>
      <button disabled={busy} onClick={()=>action('indexCamera',{})}>Refresh camera metadata</button>
      <input placeholder="Codec, model, used, missing…" value={query} onChange={e=>setQuery(e.target.value)}/>
      <button disabled={busy||!query.trim()} onClick={()=>action('smartBins',{queries:[...bins,query.trim()]})}>Save smart bin</button>
      <select value={selected} onChange={e=>select(e.target.value)}><option value="">All media</option>{bins.map(q=><option key={q}>{q}</option>)}</select>
      {selected&&<button onClick={()=>{action('smartBins',{queries:bins.filter(q=>q!==selected)});select('');}}>Remove search</button>}
      <label>Consecutive frame count<input type="number" min="1" max="10000" value={count} onChange={e=>setCount(+e.target.value)}/></label>
      <label>First numbered image · conform at timeline rate to 16-bit FFV1. EXR values outside 0–1 clip.
      <input type="file" disabled={busy} accept=".png,.jpg,.jpeg,.tif,.tiff,.exr" onChange={e=>{const f=e.target.files[0];if(f)action('importSequence',{filePath:f.path,frameCount:count});e.target.value='';}}/></label>
    </details>}
    <input hidden multiple ref={files} type="file" onChange={e=>{const paths=Array.from(e.target.files,f=>f.path);if(paths.length)action('importMedia',{files:paths});e.target.value='';}}/>
    <input hidden ref={folder} type="file" webkitdirectory="" onChange={e=>{
      const f=e.target.files[0];
      if(f){const nested=f.webkitRelativePath.split('/').length-1;action('importMedia',{folderPath:f.path.split(/[\\/]/).slice(0,-nested).join('\\')});}
      e.target.value='';
    }}/>
    <div><button disabled={busy} onClick={()=>files.current.click()}>Import files</button> <button disabled={busy} onClick={()=>folder.current.click()}>Import folder</button></div>
    <ProductionLibrary busy={busy} attach={id=>action('production',{production:{mode:'attach',id}})}/>
    {project.recipe.timeline&&<Footage key={project.id} project={project} action={action} busy={busy}/>}
    {entries.length>0&&<small>Drag media to the canvas or a track. Expand an asset to see its uses.</small>}
    {entries.map(a=><details key={a.id}><summary draggable={!a.missing} onDragStart={e=>e.dataTransfer.setData(assetDrag,a.id)}>{a.filePath.split(/[\\/]/).pop()} · {a.missing?'Missing':a.kind} · {a.uses.length} uses</summary>
      <small>{a.filePath}</small>
      {project.camera?.[a.id]&&<dl>{Object.entries(project.camera[a.id]).filter(([k])=>k!=='stamp').map(([k,v])=><div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>}{a.uses.map(u=><small key={u.kind+'-'+u.id+'-'+(u.index??'')}>{u.kind==='alpha'?'Alpha channel or mask':u.kind==='clip'?u.trackKind+' clip '+(u.index+1):u.kind==='layer'?'Layer '+u.index:'Source'}</small>)}
      {project.type==='photoEditor'?<button disabled={busy||a.missing} onClick={()=>place(a)}>Add image layer</button>:project.recipe.timeline?.tracks.filter(t=>t.kind!=='title'&&(['visual','overlay'].includes(t.kind)?a.kind!=='audio':a.kind!=='image')).map(t=><button key={t.id} disabled={busy||a.missing||t.locked} onClick={()=>place(a,t)}>Add to {t.name||t.kind}</button>)}
      <ProductionTag key={JSON.stringify(project.production?.[a.id])} asset={a} record={project.production?.[a.id]} action={action} busy={busy}/>
      <label>Relink file<input type="file" disabled={busy} onChange={e=>{const f=e.target.files[0];if(f)action('relinkAsset',{assetId:a.id,filePath:f.path});e.target.value='';}}/></label>
      <button onClick={()=>setOldFolder(a.filePath.replace(/[\\/][^\\/]+$/,''))}>Use this folder for relinking</button></details>)}
    <details><summary>Relink a moved folder</summary><label>Original folder<input value={oldFolder} onChange={e=>setOldFolder(e.target.value)}/></label>
    <label>New folder<input value={newFolder} onChange={e=>setNewFolder(e.target.value)}/></label><button disabled={busy||!oldFolder||!newFolder} onClick={()=>action('relinkFolder',{fromFolder:oldFolder,folderPath:newFolder})}>Relink folder</button></details>
  </div></details>;
}

