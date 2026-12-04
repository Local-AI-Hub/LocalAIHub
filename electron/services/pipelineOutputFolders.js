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
  const folder = await createOutputFolder(value);
  await fs.writeJson(path.join(runDirectory,marker),{folder});
}
async function readMembership(run) {
  const file = path.join(run, marker);
  const stat = await fs.lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!stat) return {folder:'', assignments:new Map()};
  if (!stat.isFile()) throw new Error('The saved output folder record is not a regular file.');
  const record = await fs.readJson(file);
  return {folder:record.folder || '', assignments:new Map(Object.entries(record.outputs || {}))};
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
