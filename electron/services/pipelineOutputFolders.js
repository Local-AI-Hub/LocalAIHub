const fs = require('fs-extra');
const path = require('path');
const { getAppPaths } = require('./configService');

const marker = 'output-folder.json';
const { nameOf, listFolders, createFolder } = require('./namedFolderService');
function root() { return path.join(getAppPaths().runtimesRoot,'output-folders'); }
function listOutputFolders() { return listFolders(getAppPaths().runtimesRoot, root()); }
function createOutputFolder(value) { return createFolder(getAppPaths().runtimesRoot, root(), value); }
async function assignRunFolder(runDirectory, value) {
  if (!value) return;
  await readMembership(runDirectory);
  const folder = await createOutputFolder(value);
  await saveMembership(runDirectory,{folder,assignments:new Map()});
}
async function readMembership(run) {
  const file = path.join(run, marker);
  const warning = ' Check '+file+' or restore it from backup before moving or deleting outputs.';
  let stat;
  try { stat = await fs.lstat(file); }
  catch (error) {
    if (error.code === 'ENOENT') return {folder:'', assignments:new Map()};
    throw Error('Cannot access folder information.'+warning);
  }
  if (!stat.isFile()) throw Error('Folder information is not a regular file.'+warning);
  let record;
  try { record = await fs.readJson(file); }
  catch (error) {
    throw Error((error instanceof SyntaxError ? 'Damaged folder JSON.' : 'Cannot read folder information.')+warning);
  }
  const valid = value => typeof value === 'string' && (!value || nameOf(value) === value);
  try {
    if (!valid(record.folder) || ('outputs' in record && (!record.outputs ||
        typeof record.outputs !== 'object' || Array.isArray(record.outputs)))) throw Error();
    const assignments = new Map();
    for (const [key,value] of Object.entries(record.outputs || {})) {
      const name = key.toLowerCase();
      if (!name || /[\\/:]/.test(name) || assignments.has(name) || !valid(value)) throw Error();
      assignments.set(name,value);
    }
    return {folder:record.folder, assignments};
  } catch { throw Error('Invalid output folder record.'+warning); }
}
function folderFor(record, filename) {
  return record.assignments.get(filename.toLowerCase()) ?? record.folder;
}
async function saveMembership(run, record) {
  const file = path.join(run,marker);
  if (!record.folder && !record.assignments.size) return fs.remove(file);
  const temporary = file + '.' + require('crypto').randomUUID() + '.tmp';
  try {
    await fs.writeJson(temporary,{folder:record.folder,outputs:Object.fromEntries(record.assignments)});
    await fs.rename(temporary,file);
  } finally { await fs.remove(temporary); }
}
module.exports = {listOutputFolders,createOutputFolder,assignRunFolder,readMembership,saveMembership,folderFor,nameOf,marker,root};

require('./storageOperations').protect(module.exports, ['createOutputFolder']);
