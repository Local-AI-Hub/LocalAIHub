const fs=require('fs-extra'),path=require('path'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'editor-inventory-'));
const paths={configRoot:root,projectsRoot:root,toolsRoot:root,runtimesRoot:root,tempRoot:root};
require('../electron/services/configService').getAppPaths=()=>paths;
const blender=require('../electron/services/blenderService');
const hu=require('../electron/services/humanoit');
const {editorInventory,diagnose:editorDiagnostics}=require('../electron/services/agentEditorTools');
const {dispatch}=require('../electron/agent/operations.cjs').createOperations({editorInventory,editorDiagnostics,listTools:async()=>[]});
const diagnose=toolId=>dispatch('hub_diagnostics',{toolId});
async function main(){
 const installed=await blender.discover(paths);
 await blender.disconnect(paths);
 assert(!(await diagnose('blender')).installed);
 await fs.writeJson(path.join(root,'blender.json'),{bin:path.join(root,'invalid')});
 assert(!(await diagnose('blender')).installed);
 await fs.unlink(path.join(root,'blender.json'));
 const managed=path.join(root,'blender','app');
 await fs.outputFile(path.join(managed,'blender.exe'),'');
 await fs.ensureDir(path.join(managed,'5.2','scripts','startup'));
 const broken=await diagnose('blender');
 assert(broken.installed&&!broken.ready&&!JSON.stringify(broken).includes(root));
 await blender.link(paths,installed.bin);
 assert((await diagnose('blender')).ready);
 assert((await dispatch('hub_tools',{})).some(t=>t.id==='blender'&&t.installed));
 assert(!(await diagnose('humanoit')).installed);
 await fs.writeJson(path.join(root,'humanoit.json'),{bin:managed});
 assert(!(await diagnose('humanoit')).ready);
 const server=require('net').createServer();
 await new Promise((ok,fail)=>server.once('error',fail).listen(5848,'127.0.0.1',ok));
 try{await assert.rejects(hu.action('launch'),/occupied/);assert(!(await hu.action('status')).address);}
 finally{await new Promise(ok=>server.close(ok));}
 console.log('Editor inventory, linked Blender, invalid runtime, missing editor and port conflict passed');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.remove(root));
