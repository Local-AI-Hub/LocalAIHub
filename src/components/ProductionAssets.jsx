import React,{useState} from 'react';

export function ProductionLibrary({attach,busy}){
  const [rows,list]=useState([]),[filter,search]=useState(''),[error,report]=useState('');
  async function refresh(){
    const result=await window.localAIHub.listAssetLibraries('production');
    report(result.ok?'':result.message);
    if(result.ok)list(result.data.libraries);
  }
  return <details onToggle={e=>{if(e.target===e.currentTarget&&e.currentTarget.open)refresh();}} className="rounded-lg border border-white/15 p-2">
    <summary className="cursor-pointer">Production assets</summary>
    <p className="my-2 text-xs">Save reusable variants from an editor’s Media bin. Library copies stay available across projects.</p>
    <input className="store-input" placeholder="Find a name, role or variant" value={filter} onChange={e=>search(e.target.value)}/>
    <button className="ghost-button" onClick={refresh}>Refresh</button>
    {error&&<p role="alert">{error}</p>}
    <div className="max-h-64 overflow-auto">{rows.filter(r=>[r.name,r.variant,r.role].join(' ').toLowerCase().includes(filter.toLowerCase())).map(r=>
      <div className="border-t border-white/10 py-2 break-words" key={r.id}>
        <strong>{r.name} · {r.role} {r.variant}</strong> {r.approved?'✓ Approved':'Draft'}
        <p className="text-xs">{[r.source,r.model,r.settings,r.notes].filter(Boolean).join(' · ')}</p>
        {attach&&<button disabled={busy} onClick={()=>attach(r.id)}>Attach to project</button>}
      </div>)}</div>
  </details>;
}
export function ProductionTag({asset,record,action,busy}){
  const [draft,update]=useState(record||{role:'character',name:asset.filePath.split(/[\\/]/).pop()});
  const [notice,tell]=useState('');
  async function save(mode){
    const out=await action('production',{assetId:asset.id,production:{...draft,mode}});
    tell(out?.error||(!out?'':mode==='publish'?'Saved a separate library copy.':mode==='tag'?'Attached to project.':'Tag removed.'));
  }
  return <details className="my-2 rounded border border-white/10 p-2">
    <summary>{record?[record.name,record.variant,record.approved?'Approved':'Draft'].filter(Boolean).join(' · '):'Tag production asset'}</summary>
    <label>Role <select value={draft.role} onChange={e=>update({...draft,role:e.target.value})}>
      {['character','prop','background','voice','look','other'].map(r=><option key={r}>{r}</option>)}</select></label>
    {Object.entries({name:'Name',variant:'Variant',source:'Source or creator',model:'Model',settings:'Generation settings',notes:'Usage and rights notes'}).map(([k,label])=>
      <label key={k}>{label}<input className="w-full" maxLength={2000} value={draft[k]||''} onChange={e=>update({...draft,[k]:e.target.value})}/></label>)}
    <label><input type="checkbox" checked={!!draft.approved} onChange={e=>update({...draft,approved:e.target.checked})}/> Approved variant</label>
    <small>Tagged files travel with the project. Omit credentials and private details.</small>
    <button disabled={busy} onClick={()=>save('tag')}>Save tag</button>
    <button disabled={busy||asset.missing} onClick={()=>save('publish')}>Save tag and copy to library</button>
    {record&&<button disabled={busy} onClick={()=>save('detach')}>Remove tag</button>}
    <small role="status">{notice}</small>
  </details>;
}
