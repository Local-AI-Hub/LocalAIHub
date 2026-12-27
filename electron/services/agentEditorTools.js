const {editorIds, editorName} = require('../shared/darktableCatalog.cjs');

const installers = {humanoit:'installHumanoit',darktable:'installDarktable', audacity:'installAudacity', blender:'installBlender'};

async function installedEditor(id) {
  if(id==='humanoit'){
    const s=await require('./humanoit').action('status');
    if(s.bin)return {id,name:editorName(id),installed:true,status:s.running?'running':s.configured?'configured':'setup required'};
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

module.exports = {editorInventory, installEditor};
