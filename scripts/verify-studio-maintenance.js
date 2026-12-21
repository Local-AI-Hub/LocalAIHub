const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('fs-extra');
const {createOperations} = require('../electron/agent/operations.cjs');
const {createStudio} = require('../electron/services/studioService');
const {explain,installDependencies,diagnostics} = require('../electron/services/captureDependencies');

async function test(root) {
  const calls = [];
  await installDependencies(async (_,args)=>calls.push(args),'python',{});
  assert(calls[0].includes('mediapipe==0.10.33'));
  assert(calls[0].includes('--only-binary=:all:'));
  assert.equal(calls[1].at(-1),'check');
  for (const [stderr,pattern] of [
    ['WinError 10013','blocked'],['CERTIFICATE_VERIFY_FAILED','certificate'],
    ['ResolutionImpossible','conflict'],['No matching distribution found for mediapipe','mediapipe'],
    ['ENOSPC','drive'],['WinError 206','too long']
  ]) {
    const reason = explain({stderr:stderr+' https://secret@example.invalid',code:1});
    assert.match(reason,new RegExp(pattern,'i'));
    assert(!reason.includes('secret'));
  }
  const safe = diagnostics({stderr:'ERROR: failed at https://user:secret@example.invalid/password',code:1});
  assert.equal(safe.exitCode,1);
  assert.deepEqual(safe.lines,['ERROR: failed at [server]']);
  const tripo = require('../electron/config/tools-manifest.json').find(t=>t.id==='triposr');
  assert(tripo.startupTimeoutMs>=180000);
  const studio = createStudio(root);
  const tool = {id:'fixture',name:'Sample',source:'managed',status:'stopped'};
  let current = [], count = 0;
  // Replace only the system boundaries in this standalone test process.
  function stub(name,exports) {
    const filename = require.resolve('../electron/services/'+name);
    require.cache[filename]={filename,loaded:true,exports};
  }
  stub('pipelineExecutionService',{withIdlePipelineForToolAction: fn=>fn()});
  stub('toolStateService',{buildMergedToolStateList:async()=>current});
  stub('installerService',{
    installTool(id,options){assert.equal(id,tool.id);options.onProgress({percent:90});count++;current=[tool];},
    repairToolInstallation(t){assert.equal(t,tool);count++;},
    uninstallTool(t){assert.equal(t,tool);count++;current=[];}
  });
  const {maintainTool} = require('../electron/services/agentCapabilityService');
  const {dispatch} = createOperations({studio,catalog:async()=>[tool],listTools:async()=>current,maintainTool});
  assert.equal((await dispatch('hub_tools',{catalog:true}))[0].installed,false);
  const run = async(action,extra={})=>{
    const args={toolId:tool.id,action,requestId:action,...extra};
    const job=await dispatch('hub_tool_action',args);
    assert.equal((await dispatch('hub_tool_action',args)).jobId,job.jobId);
    await new Promise(resolve=>setImmediate(resolve));
    return dispatch('hub_job_status',{jobId:job.jobId});
  };
  const installed=await run('install');
  assert.equal(installed.status,'completed');
  assert.equal(installed.percent,90);
  await assert.rejects(dispatch('hub_model_cancel_download',{jobId:installed.jobId}),/model install/);
  assert.equal((await run('repair')).status,'completed');
  await assert.rejects(run('uninstall'),/Confirm removal/);
  await assert.rejects(maintainTool({action:'uninstall',toolId:tool.id},{}),/confirm/);
  assert.equal((await run('uninstall',{confirmUninstall:tool.id})).status,'completed');
  assert.equal(count,3);
  const scene = await studio({action:'create',name:'Portable test'});
  const {folderPath}=await require('../electron/services/studioMedia').portable(root,{projectId:scene.id,revision:1},studio);
  const opened=await dispatch('hub_studio_action',{action:'openPortable',folderPath});
  assert.notEqual(opened.id,scene.id);
  assert.equal(opened.name,scene.name);
  const reopen = () => dispatch('hub_studio_action',{action:'openPortable',folderPath});
  await assert.rejects(dispatch('hub_studio_action',{action:'openPortable',folderPath:path.join(root,'absent')}),/existing, readable/);
  const manifest = path.join(folderPath,'manifest.json');
  const data = await fs.readJson(manifest);
  await fs.writeFile(manifest,'{');
  await assert.rejects(reopen(),/could not read manifest/);
  const {humanizeError} = require('../electron/services/configService');
  const {redactSensitiveText,redactDiagnosticValue} = require('../electron/services/redactionService');
  const id = require('node:crypto').randomUUID();
  for (const ext of ['gltf','png','jpg','jpeg','webp']) {
    const filename = id + '.' + ext;
    await fs.writeJson(manifest,{...data,objects:[{source:filename}]});
    await assert.rejects(reopen(), error => {
      assert.equal(humanizeError(error), 'A portable scene asset is missing. Restore ' + filename + ' and its resources from the handoff.');
      return true;
    });
    assert.equal(humanizeError('Studio could not read '+filename+'. Check access.'), 'Studio could not read '+filename+'. Check access.');
    assert.equal(redactSensitiveText(filename,{additionalSecrets:[filename]}),'[redacted]');
    assert.equal(redactSensitiveText('token='+filename),'token=[redacted]');
    assert.equal(redactSensitiveText('Bearer '+filename),'[redacted]');
    assert.equal(redactDiagnosticValue({password:filename}).password,'[redacted]');
  }
  for (const secret of [id+'.secret', 'prefix'+id+'.png', id+'.webp.extra', 'a1'.repeat(20)+'.gltf']) {
    assert.equal(redactSensitiveText(secret),'[redacted]');
  }
  await fs.remove(manifest);
  await assert.rejects(reopen(),/folder containing manifest/);

  const {catalog,editorIds} = require('../electron/shared/darktableCatalog.cjs');
  const {editorInventory} = require('../electron/services/agentEditorTools');
  const editors = new Set(['darktable']);
  const discover = id => async () => editors.has(id) ? {bin:root} : null;
  stub('configService',{getAppPaths:()=>({configRoot:root})});
  stub('cameraPhoto',{discover:discover('darktable')});
  stub('audacity',{discover:discover('audacity')});
  stub('studioActions',{blenderTool:async()=>editors.has('blender') ?
    {id:'blender',name:'Blender',installed:true,status:'ready',capabilities:{headless:true}} : null});
  const install = id => async () => { editors.add(id); return {bin:root}; };
  stub('installerService',{installAudacity:install('audacity'),installBlender:install('blender'),installDarktable:install('darktable')});
  const call = createOperations({editorInventory,maintainTool,humanizeError:e=>e.message,
    catalog:async()=>catalog([],[]).store,listTools:async()=>[]}).dispatch;
  const list = () => call('hub_tools',{catalog:true});
  assert.deepEqual((await call('hub_tools',{})).map(t=>t.id),['darktable']);
  assert.equal((await list()).length,editorIds.length);
  for(const id of ['blender','audacity']) {
    assert.deepEqual((await list()).find(t=>t.id===id).lifecycleActions,['install']);
    const job = await call('hub_tool_action',{action:'install',toolId:id,requestId:'install-'+id});
    await new Promise(resolve=>setImmediate(resolve));
    const done = await call('hub_job_status',{jobId:job.jobId});
    assert.equal(done.status,'completed');
    assert.equal(done.percent,100);
  }
  assert((await list()).every(t=>t.installed && !t.lifecycleActions.length));
  assert((await list()).find(t=>t.id==='blender').capabilities.headless);
  await assert.rejects(call('hub_tool_action',{action:'uninstall',toolId:'darktable',confirmUninstall:'darktable',requestId:'remove-editor'}),/install only/);
  await assert.rejects(maintainTool({action:'install',toolId:'darktable'},{}),/already available/);
  console.log('Capture diagnostics, Store maintenance jobs, removal guards and portable reopening passed.');
}
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-maintenance-'));
  try{await test(root);}finally{await fs.remove(root);}
})().catch(error=>{console.error(error);process.exitCode=1;});
