const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Register the real handlers without starting Electron or displaying a dialog.
async function test() {
  const source = fs.readFileSync(require.resolve('../electron/main.js'), 'utf8');
  const start = source.indexOf('async function withPlainEnglishErrors(');
  const end = source.indexOf('\n}', source.indexOf('function registerIpcHandlers()')) + 2;
  assert(start >= 0 && end > start);
  const handlers = new Map(), calls = [], opened = [];
  const folder = 'D:\\Trusted source\\Humanoit';
  const service = {
    address: 'http://127.0.0.1:5848/editor',
    async action(...args) { calls.push(args); return {bin:folder}; },
  };
  const progress = () => {};
  const sender = {}, parent = {};
  let selection = {canceled:true,filePaths:[]}, dialogs = 0;
  vm.runInNewContext(source.slice(start,end) + '\nregisterIpcHandlers();', {
    ipcMain: {handle:(id,fn)=>handlers.set(id,fn),on(){}},
    BrowserWindow: {fromWebContents(contents){assert.equal(contents,sender);return parent;}},
    dialog: {async showOpenDialog(owner,options){
      assert.equal(owner,parent);
      assert.deepEqual([...options.properties],['openDirectory']);
      dialogs++;
      return selection;
    }},
    shell: {openPath(p){opened.push(p);return '';},openExternal(url){opened.push(url);}},
    sendInstallProgress:progress,
    humanizeError:error=>error.message,
    require(id){
      if(id==='./services/editorProjectService')return {};
      if(id==='./services/humanoit')return service;
      if(id==='./services/installerService')return {installHumanoit(root,cb){
        assert.equal(cb,progress);calls.push(['install',root]);return {bin:folder};
      }};
      throw Error(id);
    },
  });
  const handler = handlers.get('editor-projects:humanoit');
  assert.equal(typeof handler,'function');
  async function invoke(action){
    const result = await handler({sender},{action,installRoot:'D:\\Tools'});
    assert.equal(result.ok,true,result.message);
    return result.data;
  }
  assert.equal((await invoke('link')).canceled,true);
  assert.equal(calls.length,0);
  selection={canceled:false,filePaths:[folder]};
  assert.equal((await invoke('link')).bin,folder);
  for(const action of ['status','check','launch','stop','folder','disconnect','install','setup'])await invoke(action);
  assert.equal(dialogs,2);
  assert.deepEqual(calls,[['link',folder],['status'],['check'],['launch'],['stop'],['status'],['disconnect'],['install','D:\\Tools'],['setup']]);
  assert.deepEqual(opened,[service.address,folder]);
  console.log('Humanoit IPC folder selection, cancellation and lifecycle routing passed.');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
