const fs = require('fs-extra');
const path = require('path');
const { assertNoReparsePointTraversal } = require('./pathSafetyService');

function nameOf(value) {
  const name = String(value || '').trim();
  if (!name || name.length > 80 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[.]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error('Choose a folder name of 1 to 80 characters that is valid on Windows.');
  }
  return name;
}
async function listFolders(parent, root) {
  await assertNoReparsePointTraversal(parent, root);
  const entries = await fs.readdir(root, {withFileTypes:true}).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return entries.filter(e => e.isDirectory() && !e.isSymbolicLink()).map(e => e.name).sort((a,b)=>a.localeCompare(b));
}
async function createFolder(parent, root, value) {
  const name = nameOf(value);
  const existing = (await listFolders(parent, root)).find(f => f.toLowerCase() === name.toLowerCase());
  const target = path.join(root,existing || name);
  await assertNoReparsePointTraversal(parent,target);
  await fs.ensureDir(target);
  return existing || name;
}
module.exports = { nameOf, listFolders, createFolder };
