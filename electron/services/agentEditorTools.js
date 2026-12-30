const {editorIds, editorName} = require('../shared/darktableCatalog.cjs');

const installers = {godot:'installGodot',humanoit:'installHumanoit',darktable:'installDarktable', audacity:'installAudacity', blender:'installBlender'};

async function installedEditor(id) {
  if(id==='godot'){
    const app=await require('./godotService').discover(require('./configService').getAppPaths());
    if(app)return {id,name:'Godot',installed:true,version:app.version,status:app.missing?'unavailable':'linked'};
    return;
  }
  if(id==='humanoit'){
    const s=await require('./humanoit').action('status');
    if(s.bin)return {id,name:editorName(id),installed:true,address:s.address,problem:s.problem,status:s.problem?'unavailable':s.running?'running':s.configured?'configured':'setup required'};
    return;
  }
  if (id === 'blender') return require('./studioActions').blenderTool();
  const service = id === 'darktable' ? require('./cameraPhoto') : require('./audacity');
  if (await service.discover(require('./configService').getAppPaths())) {
    return {id, name:editorName(id), installed:true, status:'ready'};
  }
}

async function editorInventory() {
  return (await Promise.all(editorIds.map(installedEditor))).filter(Boolean);
}

async function installEditor(id, progress) {
  if (await installedEditor(id)) throw Error('This editor is already available in Library.');
  const result = await require('./installerService')[installers[id]](undefined, progress);
  if (!result?.bin) throw Error('The editor installation could not be verified. Check Library.');
  progress({stage:'complete', percent:100});
  if(id==='humanoit')return {installActionMessage:'Humanoit installed. Run official setup in Library to review publisher terms.'};
  return {installActionMessage:editorName(id) + ' is ready in Library.'};
}

async function diagnose(id){
  const tool=await installedEditor(id).catch(()=>null);
  if(!tool)return {toolId:id,installed:false,ready:false,status:'unavailable',message:'Install or relink this editor in Library.'};
  const result={toolId:id,installed:true,status:tool.status,address:tool.address,ready:false};
  if(tool.problem||tool.status==='setup required')return {...result,message:tool.problem||'Finish official setup in Library.'};
  try{
    if(id==='godot')return {...result,...await require('./godotService').check(await require('./godotService').discover(require('./configService').getAppPaths()))};
    if(id==='blender'&&tool.status!=='running'){
      const blender=require('./blenderService');
      const app=await blender.discover(require('./configService').getAppPaths());
      result.version=(await blender.check(app)).version;
    }
    if(id==='humanoit'&&tool.status!=='running')await require('./humanoit').action('check');
    return {...result,ready:true,message:'Local editor '+tool.status+'.'};
  }catch{
    return {...result,message:id==='humanoit'?'Wait for active exports or verify Node.js and official asset setup in Library.':'The background check failed. Verify the editor installation or relink it in Library.'};
  }
}
module.exports = {editorInventory, installEditor,diagnose};
