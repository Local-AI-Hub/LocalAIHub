const darktableEntry={id:'darktable',name:'darktable',icon:'dt',category:'Photography',
  compatibility:{recommendedRamMb:8192},
  installCapabilities:[{id:'default',installLabel:'Install'}],
  installContract:{lifecycleMode:'official-installer'},
  setupNotes:['Downloads the official Windows x64 installer, checks its SHA-256 checksum and runs setup for your account.','Use Camera & print in the Photo editor. Windows manages removal.'],
  description:'Camera RAW development, lens correction, XMP sidecars and 16-bit TIFF masters'};
const audacityEntry={id:'audacity',name:'Audacity',icon:'Au',category:'Audio',
  compatibility:{recommendedRamMb:4096},
  installCapabilities:[{id:'default',installLabel:'Install'}],
  installContract:{lifecycleMode:'portable'},
  setupNotes:['Installs the verified Windows x64 portable archive.','Open an audio clip in the Video editor to repair a copy.'],
  description:'Waveform editing, spectral noise repair and audio restoration'};
const blenderEntry={id:'blender',name:'Blender',icon:'Bl',category:'3D',
  compatibility:{recommendedRamMb:8192},
  installCapabilities:[{id:'default',installLabel:'Install'}],
  installContract:{lifecycleMode:'portable'},
  setupNotes:['Install portable Blender 5.2 LTS for Windows x64, or link the folder containing blender.exe.',
    'Steam manages updates for Steam copies. Removing Blender from Library keeps your installation and projects.'],
  description:'3D modeling, animation and rendering. Check background support for Cycles and glTF in Library.'};
const humanoitEntry={id:'humanoit',name:'Humanoit',icon:'Hu',category:'3D',
 compatibility:{recommendedRamMb:8192},installCapabilities:[{id:'default',installLabel:'Install'}],
 installContract:{lifecycleMode:'portable'},
 setupNotes:['Requires Node.js 22.18 or newer with npm. Install or link a trusted 1.3.0 source folder.','In Library settings run official setup and personally review Epic terms. Private assets stay outside the editor.'],
 description:'Local character editor and measurement fitting with reduced-rig GLB export in Pipelines.'};
const godotEntry={id:'godot',name:'Godot',icon:'Go',category:'3D',
 compatibility:{recommendedRamMb:4096},installCapabilities:[{id:'default',installLabel:'Install'}],
 installContract:{lifecycleMode:'portable'},
 setupNotes:['Install the checksum-verified standard Windows x64 Godot 4 editor or link a trusted editor folder.',
 'Export templates are separate. Updates keep older installations and projects on disk.'],
 description:'Game editor with trusted project validation, GLB, texture and audio handoff and Windows export in Pipelines.'};
const entries=[godotEntry,darktableEntry,audacityEntry,blenderEntry,humanoitEntry];
const editorIds=entries.map(entry=>entry.id);
const editorName=id=>entries.find(entry=>entry.id===id)?.name;
const isEditorTool=id=>entries.some(entry=>entry.id===id);
const byName=(a,b)=>String(a.name||a.id).localeCompare(String(b.name||b.id),'en',{sensitivity:'base',numeric:true});
function catalog(tools,manifests,bin,audacityBin,blenderBin,humanoitBin,godotBin){
  const library=tools.filter(t=>!isEditorTool(t.id));
  const store=manifests.filter(t=>!isEditorTool(t.id));
  for(const entry of entries){
    const photo=entry.id==='darktable',installDir=entry.id==='godot'?godotBin:entry.id==='humanoit'?humanoitBin:photo?bin:entry.id==='blender'?blenderBin:audacityBin;
    if(installDir)library.push({...entry,status:'installed',integration:entry.id==='godot'?'Game projects':entry.id==='humanoit'?'Humanoit Character':photo?'Camera & print':entry.id==='blender'?'3D production':'Waveform restoration',
      installDir,lifecycleMode:photo?'official-installer':'external'});
    else store.push(entry);
  }
  return {library:library.sort(byName),store:store.sort(byName)};
}
module.exports={catalog,byName,isEditorTool,editorIds,editorName};
