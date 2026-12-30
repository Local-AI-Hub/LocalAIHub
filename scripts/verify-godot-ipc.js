const assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../electron/main.js'),'utf8');
const start=source.indexOf('async function withPlainEnglishErrors(');
const end=source.indexOf('\n}',source.indexOf('function registerIpcHandlers()'))+2;
const handlers=new Map(),calls=[],parent={},sender={},paths={},app={bin:'trusted'};
let canceled=true;
const service={
 discover:p=>{assert.equal(p,paths);return app;},
 link:(p,bin)=>{assert.equal(p,paths);assert.equal(bin,app.bin);calls.push('link');return app;},
 launch:a=>{assert.equal(a,app);calls.push('launch');},
 check:a=>{assert.equal(a,app);return {ready:true};},
 disconnect:p=>{assert.equal(p,paths);calls.push('disconnect');}
};
const progress=()=>{};
vm.runInNewContext(source.slice(start,end)+'\nregisterIpcHandlers();',{
 ipcMain:{handle:(k,v)=>handlers.set(k,v),on(){}},
 BrowserWindow:{fromWebContents(s){assert.equal(s,sender);return parent;}},
 dialog:{showOpenDialog(w,o){assert.equal(w,parent);assert.deepEqual([...o.properties],['openDirectory']);return {canceled,filePaths:[app.bin]};}},
 shell:{openPath:p=>{assert.equal(p,app.bin);calls.push('folder');return '';}},
 humanizeError:e=>e.message,sendInstallProgress:progress,getAppPaths:()=>paths,
 require(id){
  if(id==='./services/editorProjectService')return {};
  if(id==='./services/godotService')return service;
  if(id==='./services/installerService')return {installGodot(root,cb,update){
   assert.equal(root,'root');assert.equal(cb,progress);calls.push(update?'update':'install');return app;
  }};
  throw Error(id);
 }
});
async function test(){
 const handler=handlers.get('editor-projects:godot');
 async function invoke(action){
  const r=await handler({sender},{action,installRoot:'root'});
  assert(r.ok,r.message);return r.data;
 }
 assert((await invoke('link')).canceled);
 assert((await invoke('project')).canceled);
 canceled=false;
 assert.equal((await invoke('project')).folder,app.bin);
 assert((await invoke('check')).ready);
 for(const action of ['status','link','launch','folder','install','update','disconnect'])await invoke(action);
 assert.deepEqual(calls,['link','launch','folder','install','update','disconnect']);
 assert(!(await handler({sender},{action:'script'})).ok);
 console.log('Godot editor IPC checks passed.');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
