import React,{useEffect,useRef,useState} from 'react';

export const darktableEntry={id:'darktable',name:'darktable',icon:'dt',category:'Photography',
  compatibility:{recommendedRamMb:8192},
  installCapabilities:[{id:'default',installLabel:'Install'}],
  installContract:{lifecycleMode:'official-installer'},
  setupNotes:['Downloads the official Windows x64 installer, checks its SHA-256 checksum and runs setup for your account.','Use Camera & print in the Photo editor. Windows manages removal.'],
  description:'Camera RAW development, lens correction, XMP sidecars and 16-bit TIFF masters'};
async function camera(action,filePath){
  const reply=await window.localAIHub.editorProjects.camera({action,filePath});
  if(!reply.ok)throw Error(reply.message||'Could not open darktable.');
  return reply.data;
}
export default function CameraPhoto({project,action,locked,error,progress,cancel,close}){
  const ref=useRef(null),versions=project.cameraVersions||[];
  const [version,setVersion]=useState(versions.at(-1)?.id||''),[raw,setRaw]=useState(''),[xmp,setXmp]=useState('');
  const [message,setMessage]=useState(''),[bin,setBin]=useState(''),[proof,setProof]=useState(null);
  const selected=versions.find(v=>v.id===version),file=selected?.original||raw;
  async function pick(key){
    setMessage('');
    try{
      const result=await camera(key,file);
      if(key==='status'||key==='launch')setBin(result.bin||'');
      if(!result.filePath)return;
      if(key==='raw'){setRaw(result.filePath);setVersion('');setXmp('');}
      if(key==='xmp')setXmp(result.filePath);
      if(key==='profile')setProof(await action('proofCmyk',{filePath:result.filePath,warn:ref.current.querySelector('input').checked}));
    }catch(e){setMessage(e.message);}
  }
  useEffect(()=>{if(!ref.current.open)ref.current.showModal();pick('status');},[]);
  async function reveal(){
    try{
      const reply=await window.localAIHub.openPath({path:selected.masterPath,reveal:true});
      if(!reply.ok)setMessage(reply.message);
    }catch{setMessage('Could not locate the saved TIFF.');}
  }
  async function develop(which,useCurrent=false){
    setMessage('');
    const result=await action(which,{filePath:file,versionId:version||undefined,sidecarPath:xmp||undefined,useCurrent});
    if(result){
      if(which==='developRaw')setVersion(result.cameraVersions.at(-1).id);
      setMessage('Placed in the photo. Close this panel to inspect the result.');setXmp('');setProof(null);
    }
  }
  return <dialog className="camera-photo" ref={ref} onCancel={e=>{e.preventDefault();if(!locked)close();}}>
    <header><strong>Camera &amp; print</strong><button disabled={locked} onClick={close}>Close</button></header>
    <fieldset disabled={locked}>
      <legend>Develop a camera file</legend>
      {!bin&&<p>Install or link darktable in Store, then <button onClick={()=>pick('status')}>Check again</button></p>}
      <div><button onClick={()=>pick('raw')}>Choose RAWâ€¦</button>
        <button disabled={!file||!bin} onClick={()=>pick('launch')}>Edit in darktable</button>
        <button disabled={!file} onClick={()=>pick('xmp')}>Choose XMPâ€¦</button></div>
      {!!versions.length&&<label>Development history<select value={version} onChange={e=>{setVersion(e.target.value);setXmp('');}}>
        <option value="">New import</option>{versions.map((v,i)=><option key={v.id} value={v.id}>v{i+1} Â· {v.original.split(/[\\/]/).pop()} Â· {new Date(v.createdAt).toLocaleString()}</option>)}</select></label>}
      {file&&<><p>{file}</p><small>Settings Â· {xmp||selected?.sidecarPath||(selected?'Saved defaults':'Adjacent RAW.xmp if present, otherwise darktable defaults')}</small>
        {selected&&<small>16-bit master Â· {selected.masterPath}</small>}</>}
      <p>For lens corrections, edit in darktable and save its XMP sidecar before returning. Each development creates a new TIFF and a 16-bit Hub image. The RAW stays unchanged.</p>
      <div><button disabled={!bin||!file} onClick={()=>develop('developRaw')}>{selected?'Redevelop placement':project.blankCanvas?'Develop as source':'Develop as new layer'}</button>
        {selected&&<><button disabled={!bin||!!xmp} onClick={()=>develop('developRaw',true)}>Use latest RAW.xmp</button>
        <button onClick={()=>develop('useCameraVersion')}>Restore this version</button>
        <button onClick={reveal}>Show master in Explorer</button></>}</div>
    </fieldset>
    <fieldset disabled={locked}>
      <legend>CMYK soft proof</legend>
      <p>Choose a printer ICC or ICM file for the press and paper. This reduced 8-bit preview uses relative colorimetric conversion on white. It cannot simulate paper white or calibrate your display.</p>
      <label><input type="checkbox"/> Flag large color shifts in magenta on the next proof</label>
      <small>Approximate gamut warning Â· at least 16 of 255 levels of change in any RGB channel after the CMYK round trip.</small>
      <div><button onClick={()=>pick('profile')}>Choose profile and previewâ€¦</button></div>
      {proof&&<div>{[['original','sRGB'],['proof',proof.name+(proof.warn?' Â· warnings':'')]].map(([key,title])=><figure key={key}><figcaption>{title}</figcaption><img alt={title} src={proof[key]}/></figure>)}</div>}
    </fieldset>
    {(error||message)&&<p role="status">{error||message}</p>}
    {locked&&<p role="status">{progress||'Preparing photoâ€¦'} <button onClick={cancel}>Cancel job</button></p>}
  </dialog>;
}
