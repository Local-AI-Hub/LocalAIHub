import React,{useState} from 'react';

export function Reconstruction({filePath,model,settings,change,request,setError,info,job}){
  const [spec,set]=useState({type:'chain',segments:5}),[tree,edit]=useState(''),[weights,paint]=useState('');
  const [views,update]=useState([]),[video,clip]=useState(''),[angles,order]=useState('');
  const recon=settings.reconstruction||{},repair=settings.repair||{};
  const patch=v=>change('reconstruction',{...recon,...v});
  const engine=recon.engine||'triposr';
  async function pick(kind){
    try{
      const r=await window.localAIHub.editorProjects.performance({action:'generationInput',kind});
      if(!r.ok)throw Error(r.message);
      if(kind==='video'&&r.data.filePath)clip(r.data.filePath);
      if(kind==='views'&&r.data.files){update(r.data.files);order('');}
    }catch(e){setError(e.message);}
  }
  function build(){
    try{
      request('skeleton',{filePath,skeleton:{...spec,bones:tree.trim()?JSON.parse(tree):[],weights:weights.trim()?JSON.parse(weights):[]}});
    }catch{setError('Check the skeleton and weight patch JSON.');}
  }
  const number=(label,value,min,max,step,save)=><label>{label}<input type="number" {...{value,min,max,step}} onChange={e=>save(+e.target.value)}/></label>;
  if(model)return <>
    <details><summary>Repair and texture preparation</summary>
      {number('Fill boundary loops up to edges',repair.holes??0,0,100,1,holes=>change('repair',{...repair,holes}))}
      {number('Interior smoothing passes',repair.smoothing??0,0,10,1,smoothing=>change('repair',{...repair,smoothing}))}
      <label><input type="checkbox" checked={!!repair.uv} onChange={e=>change('repair',{...repair,uv:e.target.checked})}/> Add a packed UV layout</label>
      <p>Zero leaves holes open. Apply these settings with Clean a copy.</p>
    </details>
    <details><summary>Creature and custom skeletons</summary>
      <label>Template<select value={spec.type} onChange={e=>set({...spec,type:e.target.value,rigid:e.target.value==='mechanical'})}>
        {['chain','quadruped','creature','mechanical','custom'].map(t=><option key={t}>{t}</option>)}
      </select></label>
      {spec.type!=='custom'&&number('Links or tail segments',spec.segments,2,32,1,segments=>set({...spec,segments}))}
      <label><input type="checkbox" checked={!!spec.rigid} onChange={e=>set({...spec,rigid:e.target.checked})}/> Rigid weights</label>
      <p>Use bounding box coordinates from 0 to 1. Z points up. Animals face −Y. Place parents before children.</p>
      {job.rig?.samples&&<>
        <p>Last binding · front and side views. Orange lines show the fitted bones.</p>
        <svg viewBox="0 0 220 110" width="100%" aria-label="Last bound mesh and skeleton">
          {[0,1].map(axis=><g key={axis} transform={'translate('+(axis*110+5)+' 105) scale(100 -100)'}>
            <path d={job.rig.samples.map(p=>'M'+p[axis]+' '+p[2]+'h.01').join(' ')} stroke="currentColor" strokeWidth=".009" opacity=".6"/>
            {job.rig.tree.map(b=><line key={b.name} x1={b.head[axis]} y1={b.head[2]} x2={b.tail[axis]} y2={b.tail[2]} stroke="#fb923c" strokeWidth=".014"><title>{b.name}</title></line>)}
          </g>)}
        </svg>
      </>}
      {job.rig?.tree&&<button onClick={()=>{edit(JSON.stringify(job.rig.tree,null,2));set({...spec,type:'custom'});}}>Edit last skeleton</button>}
      {spec.type==='custom'&&<textarea rows={7} aria-label="Custom bones" value={tree} onChange={e=>edit(e.target.value)} placeholder='[{"name":"Root","head":[0.5,0.5,0],"tail":[0.5,0.5,1]}]'/>}
      <label>Weight corrections<textarea rows={4} value={weights} onChange={e=>paint(e.target.value)} placeholder='[{"bone":"Link0","center":[0.5,0.5,0.1],"radius":0.2,"strength":1}]'/></label>
      <button onClick={build}>Bind and test a copy</button>
    </details>
  </>;
  return <details open><summary>Reconstruction and foreground</summary>
    <label>Method<select value={engine} onChange={e=>patch({engine:e.target.value})}>
      <option value="triposr">TripoSR</option><option value="rounded">Rounded silhouette · CPU</option>
      <option value="relief">Brightness relief · CPU</option><option value="hull">Visual hull · CPU</option>
    </select></label>
    <label>Subject isolation<select value={recon.isolation||'auto'} onChange={e=>patch({isolation:e.target.value,threshold:undefined})}>
      <option value="auto">{engine==='triposr'?'Automatic (compare uncertain borders with local subject mask)':'Alpha or border color'}</option><option value="alpha">Existing alpha</option><option value="border">Border color</option>
      <option value="subject" disabled={!info?.subjectReady}>U²-Net · local weights</option>
    </select></label>
    {number('Threshold',recon.threshold??(recon.isolation==='subject'?.5:.18),.01,1,.01,threshold=>patch({threshold}))}
    <label><input type="checkbox" checked={!!recon.single} onChange={e=>patch({single:e.target.checked})}/> Keep largest foreground only</label>
    {['rounded','relief'].includes(engine)&&number('Thickness',recon.depth??.4,.01,1,.01,depth=>patch({depth}))}
    {engine!=='triposr'&&<p>CPU methods use the local Python environment and cap resolution at 128. They approximate unseen surfaces.</p>}
    {engine==='hull'&&<>
      <p>Use aligned views at the same height or one level revolution. Keep the whole subject visible. Check local setup first.</p>
      <button onClick={()=>pick('views')}>Choose 2–16 views</button>
      {views.map((v,i)=><div key={v}>{i+1} · {v.split(/[\\/]/).at(-1)} {i>0&&<button onClick={()=>{const a=views.slice();[a[i],a[i-1]]=[a[i-1],a[i]];update(a);}}>Move up</button>}</div>)}
      <label>Angles in degrees, optional<input value={angles} onChange={e=>order(e.target.value)} placeholder="0, 90, 180, 270"/></label>
      <button disabled={views.length<2} onClick={()=>request('generate',{...settings,filePath:views[0],material:'vertex',reconstruction:{...recon,images:views,angles:angles.trim()?angles.split(',').map(Number):undefined}})}>Build from views</button>
      <button onClick={()=>pick('video')}>Choose turntable video</button>
      <p>{video.split(/[\\/]/).at(-1)}</p>
      {number('Start seconds',recon.start??0,0,7200,.01,start=>patch({start}))}
      {number('Seconds per turn',recon.duration??4,.01,600,.01,duration=>patch({duration}))}
      {number('Frames',recon.count??8,3,16,1,count=>patch({count}))}
      <label><input type="checkbox" checked={!!recon.reverse} onChange={e=>patch({reverse:e.target.checked})}/> Reverse rotation</label>
      <button disabled={!video} onClick={()=>request('turntable',{...settings,filePath:video,material:'vertex',reconstruction:{duration:4,...recon}})}>Build from video</button>
    </>}
  </details>;
}
