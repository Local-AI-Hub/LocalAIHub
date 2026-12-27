import React from 'react';

// Let the browser retain incomplete signed input and native spinner steps.
// Revert before dispatch so rejected edits cannot leave an uncommitted value.
export default function IntegerField({value,onCommit,onInvalid,...props}){
  return <input {...props} type="number" key={value} defaultValue={value} step="1"
    onKeyDown={e=>{
      if(e.key==='Escape'||e.key==='Enter'){
        e.stopPropagation();e.preventDefault();
        if(e.key==='Escape')e.currentTarget.value=String(value);
        e.currentTarget.blur();
      }
    }}
    onBlur={e=>{
      const field=e.currentTarget,n=field.valueAsNumber;
      const valid=field.validity.valid&&Number.isSafeInteger(n);
      field.value=String(value);
      if(!valid){onInvalid?.('Enter a whole number within the allowed range.');return;}
      if(n!==value)onCommit(n);
    }}/>;
}
