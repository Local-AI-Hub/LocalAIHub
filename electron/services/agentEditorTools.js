const {editorIds, editorName} = require('../shared/darktableCatalog.cjs');

const installers = {darktable:'installDarktable', audacity:'installAudacity', blender:'installBlender'};

async function installedEditor(id) {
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
  return {installActionMessage:editorName(id) + ' is ready in Library.'};
}

module.exports = {editorInventory, installEditor};
