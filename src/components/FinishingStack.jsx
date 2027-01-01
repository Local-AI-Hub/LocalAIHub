import React,{useState} from 'react';
import grades from '../../electron/shared/videoGrade.cjs';
const defaults={
  curve:{channel:'rgb',points:[[0,0],[.5,.55],[1,1]]},
  hsl:{hue:0,width:25,softness:12,s:[.2,1],l:[0,1],saturation:1,exposure:0},
  region:{x:.5,y:.5,rx:.2,ry:.2,feather:.2,exposure:.25,saturation:1},
  opacity:{amount:1}
};
export function DataField({value,change,label}){
  const [error,setError]=useState('');
  return <label>{label}<textarea rows={3} key={JSON.stringify(value)} defaultValue={JSON.stringify(value)} onBlur={e=>{
    try{
      const parsed=JSON.parse(e.target.value);
      if(JSON.stringify(parsed)!==JSON.stringify(value))change(parsed);
      setError('');
    }catch(err){setError(err instanceof SyntaxError?'Enter valid JSON.':err.message);}
  }}/>{error&&<small role="alert">{error}</small>}</label>;
}
export default function FinishingStack({clip,local,update,request}){
  const stages=clip.grade?.stack||[],[message,report]=useState('');
  function commit(stack){update({stack:grades.grade({stack},clip.frames).stack});}
  return <details><summary>Ordered finishing stages ({stages.length}/8)</summary>
    {Object.keys(defaults).map(type=><button type="button" key={type} disabled={stages.length>=8} onClick={()=>commit([...stages,{type,...defaults[type]}])}>Add {type}</button>)}
    {stages.map((s,i)=>{
      const patch=fields=>commit(stages.map((v,j)=>i===j?{...v,...fields}:v));
      const fields=s.type==='region'?['x','y','rx','ry','feather','exposure','saturation']:s.type==='hsl'?['hue','width','softness','exposure','saturation']:s.type==='opacity'?['amount']:[];
      return <fieldset key={i+s.type}><legend>{i+1}. {s.type}</legend>
        <button type="button" onClick={()=>patch({disabled:!s.disabled})}>{s.disabled?'Enable':'Bypass'}</button>
        <button type="button" disabled={!i} onClick={()=>{const next=[...stages];next.splice(i-1,0,...next.splice(i,1));commit(next);}}>Move earlier</button>
        <button type="button" onClick={()=>commit(stages.filter((_,j)=>i!==j))}>Remove</button>
        {fields.map(k=><label key={k}>{k}<input type="number" step="any" key={s[k]} defaultValue={s[k]} onBlur={e=>{
          try{if(e.target.valueAsNumber!==s[k])patch({[k]:e.target.valueAsNumber});report('');}catch(err){report(err.message);}
        }}/></label>)}
        {s.type==='curve'&&<select value={s.channel} onChange={e=>patch({channel:e.target.value})}>{['rgb','r','g','b'].map(c=><option key={c}>{c}</option>)}</select>}
        {s.type==='region'&&<>
          <button type="button" onClick={()=>patch({planeKeys:undefined,points:s.points?undefined:[{x:.3,y:.3},{x:.7,y:.3},{x:.7,y:.7},{x:.3,y:.7}]})}>{s.points?'Use ellipse':'Use polygon'}</button>
          <label><input type="checkbox" checked={!!s.matte} onChange={()=>patch({matte:!s.matte})}/> Use as alpha matte</label>
          {s.points?.length<=5&&<button type="button" onClick={async()=>{try{
            const result=await request({action:'track',clipId:clip.id,frame:local,stage:i,count:32,planar:true});
            if(window.confirm('Replace motion with '+result.keys.length+' polygon keys? Weak frames: '+(result.occluded?.join(', ')||'none')+'. Review points after applying.'))patch({planeKeys:result.keys,keys:undefined});
          }catch(e){report(e.message);}}}>Track vertices</button>}
          <button type="button" onClick={async()=>{try{
            const result=await request({action:'track',clipId:clip.id,frame:local,stage:i,count:32});
            report(result.stopped?'Weak match. Review positions.':'Review proposed positions before applying.');
            if(window.confirm('Replace this region track with '+result.keys.length+' positions through frame '+result.keys.at(-1).frame+'?'))patch({keys:result.keys,planeKeys:undefined});
          }catch(e){report(e.message);}}}>Track region</button>
        </>}
        <DataField label="Stage settings and keys (JSON)" value={s} change={value=>commit(stages.map((v,j)=>i===j?value:v))}/>
      </fieldset>;
    })}
    <small>{message}</small>
  </details>;
}
