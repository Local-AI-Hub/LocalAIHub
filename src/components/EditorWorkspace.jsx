import CameraPhoto from './CameraPhoto';
import ShotBoard from './ShotBoard';
import EditorMediaBin from './EditorMediaBin';
import timeline from '../../electron/shared/editorTimeline.cjs';
import React,{useEffect,useRef,useState} from 'react';
import MediaEditReview from './MediaEditReview';
import mediaEdits from '../../electron/shared/mediaEdits.cjs';
import './editorWorkspace.css';

const Studio=React.lazy(()=>import('./Studio'));
const labels={photoEditor:'Photo',sceneEditor:'Video',studio:'3D Studio'};
async function call(method,payload){
  const result=await window.localAIHub.editorProjects[method](payload);
  if(!result?.ok)throw Error(result?.message||'Could not complete the editor operation.');
  return result.data;
}
async function pick(kind){
  const result=await window.localAIHub.pickPipelineFile({kind});
  if(!result?.ok)throw Error(result?.message||'Could not open the file picker.');
  return result.data?.filePath;
}

export function ProjectSession({projectId,reviewing=false,busy=false,onApply,onCancel,onCopy,onSaved,navigation}){
  const [mediaRoot,setMediaRoot]=useState('');
  const [cameraOpen,setCameraOpen]=useState(false);
  const [progress,setProgress]=useState('');
  const [project,setProject]=useState(null),[recipe,showRecipe]=useState(null);
  const [includeFonts,setIncludeFonts]=useState(false);
  const [name,setName]=useState(''),[error,setError]=useState(''),[exported,setExported]=useState('');
  const [saving,setSaving]=useState(false),[acting,setActing]=useState(false);
  const [details,setDetails]=useState(()=>localStorage.getItem('hub-editor-properties')!=='hidden');
  const current=useRef(null),local=useRef(null),pending=useRef(null),writing=useRef(null);
  const alive=useRef(true),problem=useRef(''),editGroup=useRef(null),actionLock=useRef(false);
  const menu=useRef(null),dialog=useRef(null);

  const [destination,setDestination]=useState(null);
  const prompt=useRef(null);
  useEffect(()=>{if(destination)prompt.current?.showModal();},[destination]);
  function leave(go){
    if(actionLock.current)return;
    if(current.current&&(writing.current||current.current.dirty||(current.current.draft&&current.current.revision>1)||name!==current.current.name||error)){
      closeMenu();setDestination(()=>go);
    }else go();
  }
  useEffect(()=>{
    if(!navigation?.leaveRef)return;
    navigation.leaveRef.current=leave;
    return ()=>{navigation.leaveRef.current=null;};
  });
  async function finishLeave(save){
    if(actionLock.current)return;
    actionLock.current=true;setActing(true);
    try{
      await writing.current;
      const doc=current.current;
      if(save){mediaEdits.validateRecipe(doc.type,local.current);await call('change',{...await ready(),action:'save',name:name.trim()});}
      else if(doc.draft||doc.dirty)await call('change',{projectId:doc.id,revision:doc.revision,action:doc.draft?'discardDraft':'restore'});
      navigation.refresh();setDestination(null);destination();
    }catch(e){setError(e.message);}
    finally{actionLock.current=false;if(alive.current)setActing(false);}
  }
  function display(doc){
    current.current=doc;local.current=doc.recipe;problem.current='';
    if(alive.current){setProject(doc);showRecipe(doc.recipe);setName(doc.name);setError('');}
  }
  async function reload(){
    try{display(await call('open',current.current?.id||projectId));}catch(e){if(alive.current)setError(e.message);}
  }
  useEffect(()=>{
    let mounted=true,blankId;
    alive.current=true;
    const open=projectId?call('open',projectId):call('create',{type:navigation.type,transient:true});
    const release=()=>{if(blankId)call('change',{action:'releaseBlank',projectId:blankId}).catch(()=>{});};
    open.then(doc=>{
      if(!projectId)blankId=doc.id;
      if(mounted)display(doc);else release();
    }).catch(e=>{if(mounted)setError(e.message);});
    return ()=>{mounted=false;alive.current=false;release();};
  },[projectId]);
  useEffect(()=>{
    if(!reviewing)return;
    const modal=dialog.current;modal.showModal();
    return ()=>modal.close();
  },[reviewing]);
  useEffect(()=>{
    function dismiss(e){if(menu.current&&!menu.current.contains(e.target))menu.current.open=false;}
    document.addEventListener('pointerdown',dismiss);
    return ()=>document.removeEventListener('pointerdown',dismiss);
  },[]);

  function writePending(){
    if(writing.current)return writing.current;
    setSaving(true);
    writing.current=(async()=>{
      while(pending.current){
        const next=pending.current;pending.current=null;
        const doc=await call('change',{action:'edit',projectId:current.current.id,revision:current.current.revision,...next});
        current.current=doc;if(alive.current)setProject(doc);
      }
    })().catch(e=>{pending.current=null;problem.current=e.message;if(alive.current)setError(e.message);})
      .finally(()=>{writing.current=null;if(alive.current)setSaving(false);});
    return writing.current;
  }
  function setRecipe(update){
    if(actionLock.current||problem.current)return;
    const next=typeof update==='function'?update(local.current):update;
    local.current=next;showRecipe(next);
    try{
      pending.current={recipe:mediaEdits.validateRecipe(current.current.type,next),group:editGroup.current||undefined};
      setError('');writePending();
    }catch(e){setError(e.message);}
  }
  async function ready(){
    await writing.current;
    if(problem.current)throw Error(problem.current);
    return {projectId:current.current.id,revision:current.current.revision};
  }
  function closeMenu(){if(menu.current)menu.current.open=false;}
  async function action(which,filePath){
    if(!alive.current||actionLock.current)return;
    actionLock.current=true;setActing(true);setError('');closeMenu();
    try{
      await writing.current;
      if(which==='reload'){await reload();return;}
      const args=await ready(),doc=current.current;
      if(!['undo','redo','restore'].includes(which))mediaEdits.validateRecipe(doc.type,local.current);
      if(which==='sharePhoto'){
        const result=await call('studioAction',{...args,action:'sharePhoto',entryId:filePath||undefined});
        setExported('Updated linked PNG'+(filePath?' in the video media bin':'')+' · '+result.filePath);
        return;
      }
      if(which==='apply'){
        const latest=await call('open',projectId);
        if(latest.revision!==doc.revision)throw Error('This project changed. Reload it to review the latest edits.');
        await onApply(doc.recipe);return;
      }
      if(['developRaw','useCameraVersion','proofCmyk'].includes(which)){
        let active=true;
        const timer=setInterval(()=>call('handoffStatus',{projectId:args.projectId}).then(s=>{if(active)setProgress(s.message);}).catch(()=>{}),500);
        try{
          const result=await call(which==='proofCmyk'?'proofCmyk':'change',{...args,...filePath,action:which});
          if(which!=='proofCmyk')display(result);
          return result;
        }finally{active=false;clearInterval(timer);setProgress('');}
      }
      if(['shotBoard','production','packageProject','footage','dialogue','reviewAudioTake','importAudioTake'].includes(which)){
        const out=await call('change',{...args,...filePath,action:which});
        if(which==='importAudioTake'||['shotBoard','production','footage','dialogue'].includes(which)&&out.recipe)display(out);
        return out;
      }
      const videoExport=['exportProRes','exportProResAlpha','exportPngSequence','exportRepairCopy','exportStems','exportOtio','exportPortableOtio','exportMxf','exportExrSequence','exportPolyWave'].includes(which);
      if(videoExport||['exportPsd','exportPsb','exportTiff','exportExr'].includes(which)){
        let active=true;
        const timer=setInterval(()=>call('handoffStatus',{projectId:args.projectId}).then(s=>{if(active)setProgress(s.message);}).catch(()=>{}),600);
        try{
          const out=await call(which==='exportRepairCopy'&&filePath?.openInAudacity?'change':videoExport?'saveVideo':'saveDocument',{...args,...(which==='exportRepairCopy'?filePath:{}),action:which});
          if(out.filePath)setExported((out.folder||out.filePath)+' — '+out.note);
          return out;
        }finally{active=false;clearInterval(timer);setProgress('');}
      }
      if(which==='exportVariants'){const out=await call('change',{...args,action:which});setExported(out.folder);return;}
      if(which==='saveOra'){const out=await call('saveOra',args);if(out.filePath)setExported(out.filePath);return;}
      if(which==='export'){const out=await call('export',{...args,variant:filePath});setExported([out.filePath,...(out.sidecarPaths||[out.sidecarPath]),out.loudness&&('Mix '+(out.loudness.before.lufs??'silent')+' to '+(out.loudness.after.lufs??'silent')+' LUFS, '+(out.loudness.after.dBTP??'silent')+' dBTP. '+out.loudness.warning)].filter(Boolean).join(' · '));return;}
      if(which==='relink'){args.filePath=filePath||await pick(doc.asset.kind);if(!args.filePath)return;}
      if(['appendCompound','refreshCompound','indexCamera','smartBins','importSequence','importMedia','relinkFolder','relinkAsset','batch','cutout','repair','makeLinked'].includes(which))Object.assign(args,filePath);
      if(which==='save'||which==='saveAs')args.name=name.trim();
      if(which==='restore'&&!window.confirm('Restore this project to its last explicit save?'))return;
      const changed=await call('change',{...args,action:which});
      if(which==='saveAs'&&reviewing){setExported('Saved project copy: '+changed.name);return;}
      if(which==='makeLinked')navigation?.refresh();
      if(which==='saveAs')onCopy(changed);
      else{display(changed);if(which==='save')onSaved?.();}
      return changed;
    }catch(e){setError(e.message);if(['shotBoard','footage','packageProject','production'].includes(which))return {error:e.message};}
    finally{actionLock.current=false;if(alive.current)setActing(false);}
  }
  const type=project?.type||navigation?.type;
  const locked=acting||busy,leaving=locked||saving;
  const Frame=reviewing?'dialog':'section';
  function picker(){
    return <label>Open project<select className="store-input" disabled={leaving} value={navigation.rows.some(p=>p.id===project?.id)?project.id:''} onFocus={navigation.refresh}
      onChange={e=>{closeMenu();const id=e.target.value;if(id)leave(()=>navigation.select(type,id));}}>
      <option value="">Choose a project</option>{navigation.rows.filter(p=>p.warning).map(p=><option disabled key={p.id}>{p.warning}</option>)}{navigation.rows.filter(p=>p.type===type).map(p=><option key={p.id} value={p.id}>{p.name}{p.draft?' (draft)':''}</option>)}
    </select></label>;
  }
  return <Frame ref={dialog} className="editor-frame" data-properties={details?'shown':'hidden'} aria-label="Editor workspace"
    onCancel={reviewing?e=>e.preventDefault():undefined} onKeyDown={e=>{if(e.key==='Escape'&&menu.current?.open){closeMenu();menu.current.querySelector('summary')?.focus();e.preventDefault();}}}>
    <header className="editor-bar">
      {navigation?.parent&&<button disabled={leaving} onClick={()=>leave(navigation.returnToParent)}>Return to parent photo</button>}
      {navigation?<><button disabled={leaving} onClick={navigation.back}>← Back to Hub</button>
        <div className="editor-switch" aria-label="Workspace">{Object.entries(labels).map(([t,label])=><button key={t} disabled={leaving} aria-pressed={type===t}
          onClick={()=>{if(t!==type)leave(()=>navigation.select(t,''));}}>{label}</button>)}</div></>:<span>{labels[type]} pipeline review</span>}
      {project?.blankCanvas&&type==='photoEditor'&&!recipe?.strokes?.length&&
        <button className="editor-primary" disabled={locked} onClick={()=>action('relink')}>Import photo</button>}
      <details className="editor-project-menu" ref={menu}><summary title="Project menu"><span>{project?.name||'Project'}</span></summary>
        <div className="editor-popover">
          {navigation&&<button disabled={leaving} onClick={async()=>{
            closeMenu();
            try{
              const {folderPath}=await call('packageFolder','open');
              if(folderPath)leave(async()=>{try{onCopy(await call('create',{type,packageFolder:folderPath}));}catch(e){setError(e.message);}});
            }catch(e){setError(e.message);}
          }}>Open portable project…</button>}
          {project&&<label><input type="checkbox" checked={includeFonts} onChange={e=>setIncludeFonts(e.target.checked)}/> Include matching library fonts I may redistribute</label>}
          {project&&<button disabled={leaving} onClick={async()=>{
            closeMenu();
            try{
              const {folderPath}=await call('packageFolder','collect');
              if(!folderPath)return;
              const out=await action('packageProject',{folderPath,production:{includeFonts}});
              if(out?.folderPath)setExported(['Collected '+out.projects+' projects and '+out.files+' files in '+out.folderPath,...out.warnings].join(' · '));
            }catch(e){setError(e.message);}
          }}>Collect portable project…</button>}
          {navigation&&<>{type==='photoEditor'&&<button disabled={leaving} onClick={async()=>{
              closeMenu();try{const {filePath}=await call('pickOra');if(filePath)leave(async()=>{try{onCopy(await call('create',{type,filePath}));}catch(e){setError(e.message);}});}catch(e){setError(e.message);}
            }}>Open layered ORA, PSD or PSB…</button>} {type==='sceneEditor'&&<label>OTIO replacement folder (optional)<input placeholder="Match all original filenames" value={mediaRoot} onChange={e=>setMediaRoot(e.target.value)}/></label>}
            {type==='sceneEditor'&&<button disabled={leaving} onClick={async()=>{
              closeMenu();try{
                const filePath=await pick('file');
                if(!filePath)return;
                if(!/\.otio$/i.test(filePath))throw Error('Choose an OTIO timeline.');
                leave(async()=>{try{onCopy(await call('create',{type,filePath,mediaRoot:mediaRoot.trim()||undefined}));}catch(e){setError(e.message);}});
              }catch(e){setError(e.message);}
            }}>Open editable OTIO timeline</button>}<button disabled={leaving} onClick={()=>{closeMenu();leave(navigation.create);}}>New {labels[type]?.toLowerCase()} project</button>{picker()}</>}
          {project&&<>
            {type==='sceneEditor'&&Object.entries({exportProRes:'ProRes 422 HQ',exportProResAlpha:'ProRes 4444 with alpha',exportPngSequence:'PNG sequence + WAV',exportStems:'Sound stems + pre-limiter mix',exportOtio:'Editable timeline (.otio)',exportPortableOtio:'OTIO + local media copies',exportMxf:'MXF · DNxHR HQX',exportExrSequence:'EXR sequence + WAV (SDR)',exportPolyWave:'Multichannel bus WAV'}).map(([key,label])=><button key={key} disabled={locked} onClick={()=>action(key)}>Export {label}</button>)}
            {type==='photoEditor'&&Object.entries({exportPsd:'Layered PSD',exportPsb:'Large document PSB',exportTiff:'16-bit TIFF',exportExr:'Float EXR'}).map(([key,label])=><button key={key} disabled={locked} onClick={()=>action(key)}>Export {label}…</button>)}
            {navigation&&type==='photoEditor'&&<>
              <button disabled={locked} onClick={()=>action('sharePhoto')}>Update shared PNG for 3D and Video</button>
              <select disabled={locked} aria-label="Share photo to Video" value="" onChange={e=>action('sharePhoto',e.target.value)}>
                <option disabled value="">Send linked PNG to Video</option>
                {navigation.rows.filter(p=>p.type==='sceneEditor').map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </>}
            {type==='photoEditor'&&<button disabled={locked} onClick={()=>action('saveOra')}>Export layered source canvas (.ora)…</button>}
            <label>Project name<input className="store-input" value={name} maxLength={200} onChange={e=>setName(e.target.value)}/></label>
            <div className="flex gap-2"><button disabled={locked||!name.trim()} onClick={()=>action('save')}>Save</button>
              <button disabled={locked||!name.trim()} onClick={()=>action('saveAs')}>Save as copy</button></div>
            <small className="break-all">{project.blankCanvas?"Blank canvas":project.asset.filePath}</small>
            <button hidden={project.blankCanvas&&type==='sceneEditor'} disabled={locked} onClick={()=>action('relink')}>{project.blankCanvas?'Import source':'Relink source'}</button>
            {!project.draft&&project.dirty&&<button disabled={locked} onClick={()=>action('restore')}>Restore last save</button>}
          </>}
        </div></details>
      {project&&type==='photoEditor'&&<button disabled={locked} onClick={()=>{closeMenu();setError('');setCameraOpen(true);}}>Camera &amp; print</button>}
      {project&&<>{project.recipe.timeline&&<ShotBoard key={project.id} project={project} action={action} busy={locked}/>}<EditorMediaBin project={project} action={action} busy={locked} report={setError}/><small className="editor-save-state" role="status">{saving?'Saving…':project.draft?(project.dirty?'Draft autosaved':'Untitled'):project.dirty?'Autosaved':'Saved'}</small>
        <div className="editor-history"><button disabled={locked||!project.canUndo} onClick={()=>action('undo')}>Undo</button>
          <button disabled={locked||!project.canRedo} onClick={()=>action('redo')}>Redo</button></div>
        <button aria-pressed={details} onClick={()=>{setDetails(!details);localStorage.setItem('hub-editor-properties',details?'hidden':'shown');}}>Properties</button></>}
      {reviewing&&<button disabled={locked} onClick={onCancel}>Cancel run</button>}
      {project&&!reviewing&&!!recipe?.variants?.length&&<button disabled={locked} onClick={()=>action('exportVariants')}>Export all variants + manifest</button>}
      {project&&!reviewing&&!!recipe?.variants?.length&&<select disabled={locked} value="" onChange={e=>action('export',Number(e.target.value))}><option disabled value="">Export variant…</option>{recipe.variants.map((v,i)=><option key={i} value={i}>{v.name}</option>)}</select>}
      {project&&<button className="editor-primary"  disabled={locked||project.missingDependencies?.length>0||project.missing||!!recipe?.timeline&&!timeline.duration(recipe.timeline)} onClick={()=>action(reviewing?'apply':'export')}>{reviewing?'Apply and resume':'Export to Outputs'}</button>}
    </header>
    {error&&<div className="editor-notice" role="alert">{error} <button disabled={locked} onClick={()=>action('reload')}>Reload project</button></div>}
    {cameraOpen&&project&&<CameraPhoto project={project} locked={locked} action={action} error={error} progress={progress} close={()=>setCameraOpen(false)} cancel={()=>call('handoffStatus',{projectId:project.id,cancel:true}).catch(e=>setError(e.message))}/>}
    {!cameraOpen&&progress&&<div className="editor-notice" role="status">{progress} <button onClick={()=>call('handoffStatus',{projectId:project.id,cancel:true}).catch(e=>setError(e.message))}>Cancel export</button></div>}
    {project?.importWarnings?.map(w=><div key={w} className="editor-notice" role="status">{w}</div>)}
    {exported&&<div className="editor-notice" role="status">{exported} <button onClick={()=>setExported('')}>Dismiss</button></div>}
    {!!project?.missingDependencies?.filter(id=>id!==project.asset.id).length&&<p className="editor-notice" role="alert">This project has missing media. Open Media to relink it.</p>}
    {project?.missingSource&&<div className="editor-notice" role="alert">Missing source · {project.asset.filePath} <button disabled={locked} onClick={()=>action('relink')}>Relink source</button></div>}
    {destination&&<dialog ref={prompt} className="editor-leave" onCancel={e=>{e.preventDefault();if(!acting)setDestination(null);}}>
      <h2>Save changes before leaving?</h2><label>Project name<input className="store-input" value={name} onChange={e=>setName(e.target.value)} maxLength={200}/></label>
      {error&&<p role="alert">{error}</p>}<footer><button disabled={acting} onClick={()=>setDestination(null)}>Cancel</button><button disabled={acting} onClick={()=>finishLeave(false)}>Discard changes</button><button disabled={acting||!name.trim()} className="editor-primary" onClick={()=>finishLeave(true)}>Save</button></footer></dialog>}
    {!project&&!error&&<p className="p-4">Opening project.</p>}
    {project&&!project.missingSource&&<MediaEditReview saving={saving} key={project.id+project.asset.filePath} review={{artifact:{...project.asset,fileUrl:project.fileUrl},reviewContext:{editorType:project.type}}}
      project={project} openChild={navigation?async child=>{try{const {projectId}=await ready();navigation.enter(projectId,child);}catch(e){setError(e.message);}}:undefined}
      makeLinked={(ids,name)=>action('makeLinked',{layerIds:ids,name})} maskForSelection={async()=>call('captureFilterMask',await ready())} previewSelection={async()=>call('repairSelection',await ready())} repair={fields=>action('repair',{repair:fields})} cutout={async fields=>fields.operation==='exportChannel'?call('exportAlpha',{...await ready(),name:fields.name}):action('cutout',{cutout:fields})} analyze={async fields=>call('analyze',{...await ready(),...fields})} precision={op=>action('batch',{operations:[op]})} grading={async fields=>fields.action==='pickLut'?call('pickLut'):call('grading',{...await ready(),...fields})} interview={async fields=>fields.action==='projects'?call('list'):fields.childId?action(fields.action,{childId:fields.childId}):call('interview',{...await ready(),...fields})} repairCopy={(which,fields)=>action(which,fields)} prepareRange={async fields=>call('audition',{...await ready(),...fields})} onImportPhoto={path=>action('relink',path)} prepareFrame={async timeSeconds=>call('preview',{...await ready(),timeSeconds})}
      prepareProxy={async (size,signal)=>{
        const args=await ready(),token=crypto.randomUUID();
        if(signal.aborted)return;
        const cancel=()=>call('proxy',{...args,token,cancel:true}).catch(()=>{});
        signal.addEventListener('abort',cancel,{once:true});
        try{return await call('proxy',{...args,size,token});}
        finally{signal.removeEventListener('abort',cancel);}
      }} recipe={recipe} setRecipe={setRecipe} onGesture={active=>{editGroup.current=active?crypto.randomUUID():null;}}/>}
  </Frame>;
}

export default function EditorWorkspace({initialProject,onSelected,onBack,leaveRef}){
  const [type,setType]=useState(initialProject?.type||localStorage.getItem('hub-editor-type')||'photoEditor');
  const [id,setId]=useState(initialProject?.id||'');
  const [generation,setGeneration]=useState(0);
  const [parents,setParents]=useState([]);
  const [rows,setRows]=useState([]),[message,setMessage]=useState('');
  async function refresh(){try{setRows(await call('list'));}catch(e){setMessage(e.message);}}
  useEffect(()=>{refresh();},[]);
  useEffect(()=>{localStorage.setItem('hub-editor-type',type);},[type]);
  function navigate(t,projectId){setGeneration(n=>n+1);setType(t);setId(projectId);setMessage('');onSelected({id:projectId,type:t});}
  function select(t,projectId){setParents([]);navigate(t,projectId);}
  function enter(parent,child){setParents(p=>[...p,parent]);navigate('photoEditor',child);}
  function returnToParent(){const parent=parents.at(-1);setParents(p=>p.slice(0,-1));navigate('photoEditor',parent);}
  function selectCreated(project){select(project.type,project.id);refresh();}
  function create(){select(type,'');}
  if(type==='studio')return <React.Suspense fallback={<p>Loading 3D Studio...</p>}><Studio initialId={id} select={select} onBack={onBack} leaveRef={leaveRef} labels={labels} onSelected={onSelected}/></React.Suspense>;
  return <div className="editor-host">{message&&<p className="editor-notice" role="alert">{message}</p>}
    <ProjectSession key={generation} projectId={id} onSaved={refresh} onCopy={selectCreated}
      navigation={{type,rows,select,refresh,create,enter,returnToParent,parent:parents.at(-1),leaveRef,back:onBack}}/></div>;
}
