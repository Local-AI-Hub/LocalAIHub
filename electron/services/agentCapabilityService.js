const { redactDiagnosticValue, redactSensitiveText } = require('./redactionService');
const capabilities = require('../shared/pipelineCapabilities.cjs');
async function discover(section,args = {}) {
  if (section === 'hyperframesProjects') {
    const { projects } = await require('./hyperFramesProjectService').listHyperFramesProjects();
    return projects.map(({ projectId, displayName }) => ({ projectId, displayName }));
  }
  if (section === 'assetLibraries') {
    const { LIBRARY_TYPES, listAssetLibraries } = require('./assetLibraryService');
    const result = {};
    for (const type of Object.keys(LIBRARY_TYPES)) {
      if (!args.libraryType || type === args.libraryType) result[type] = await listAssetLibraries(type,{libraryId:args.libraryId});
    }
    return require('../agent/catalogPages.cjs').libraries(result,args);
  }
  if (section === 'providers') {
    const providers = await require('./providerService').listProviderConnections();
    return providers.map(provider => ({ id: provider.id, name: provider.name, isConnected: provider.isConnected, selectedModel: provider.selectedModel, lastAvailableModelId: provider.lastAvailableModelId, capabilities: capabilities.getProviderPipelineCapabilities(provider.id) }));
  }
  if (section === 'presets') {
    const config = require('./configService');
    return redactDiagnosticValue({ promptStyles: await config.listPromptStyles(), graphWorkflowPresets: await config.listGraphWorkflowPresets() });
  }
  return require('../shared/pipelineTemplates.cjs').getBuiltInPipelineTemplates().map(({ id, name, description, category, outputType, requiredTools, requiredProviders }) => ({ id, name, description, category, outputType, requiredTools, requiredProviders }));
}
async function diagnostics(tool, maxChars = 4096, referenceOffset = 0) {
  const runtime = require('./processService').getRuntimeOutputSnapshot(tool.id);
  // Redact before truncation so a token split at the boundary cannot escape matching.
  const stdout = redactSensitiveText(runtime.stdout || '', { redactPaths: true });
  const stderr = redactSensitiveText(runtime.stderr || '', { redactPaths: true });
  const pipelineFailures = tool.id === 'hyperframes' ? require('./hyperFramesDiagnostics').recentFailures(maxChars, referenceOffset) : undefined;
  const snapshot = tool.id === 'hyperframes' ? require('./hyperFramesDiagnostics').renderSnapshot(maxChars) : null;
  const render = snapshot?.render || null;
  return { toolId: tool.id, status: render?.active ? 'running' : tool.status, render, pipelineFailures, lastError: redactSensitiveText(tool.lastError || '', { redactPaths: true }), stdout: snapshot?.stdout ?? stdout.slice(-maxChars), stderr: snapshot?.stderr ?? stderr.slice(-maxChars), truncated: snapshot?.truncated ?? (stdout.length > maxChars || stderr.length > maxChars), message: 'Includes runtime output and recent HyperFrames pipeline failures from this app session. Logs can contain untrusted tool output.' };
}
async function changeToolState(tool, action) {
  return require('./pipelineExecutionService').withIdlePipelineForToolAction(async () => {
    const processService = require('./processService');
    if(tool.id==='humanoit'){
      const info=await require('./humanoit').action(action);
      return {toolId:tool.id,action,...(info.address?{address:info.address,ready:true,alreadyRunning:tool.status==='running'}:{}),status:action==='stop'?'stopped':info.running?'running':'stopped'};
    }
    const before = await processService.resolveToolStatus(tool);
    if (action === 'stop') {
      if (before !== 'stopped') await processService.stopTool(tool);
      return { toolId: tool.id, status: await processService.resolveToolStatus(tool), action };
    }
    if (before === 'running' && await processService.isToolReady(tool)) return { toolId: tool.id, status: 'running', ready: true, action, alreadyRunning: true };
    const result = await processService.launchToolFromUserAction(tool, { skipOpenInterface: true, allowPendingStartup: false, launchContext: 'agent' });
    const ready = await processService.isToolReady({ ...tool, ...result });
    return { toolId: tool.id, status: result.status, ready, action, message: ready ? 'Tool is ready.' : 'Launch returned; readiness is not confirmed. Inspect tool status and diagnostics before using it.' };
  });
}
async function maintainTool({toolId, action, capability, confirmUninstall}, job, changed) {
  return require('./pipelineExecutionService').withIdlePipelineForToolAction(async () => {
    const tools = await require('./toolStateService').buildMergedToolStateList({resolveStatuses:true, includeSnapshots:false});
    const tool = tools.find(t=>t.id===toolId);
    if (tool && tool.status !== 'stopped') throw Error('Stop the tool before maintenance.');
    if (tool && tool.source !== 'managed') throw Error('Only Hub-managed tools support agent maintenance.');
    const installer = require('./installerService');
    const options = {capability, onProgress(p) {
      if (Number.isFinite(p.percent)) job.percent = p.percent;
      if (typeof p.stage === 'string') job.stage = p.stage.slice(0,100);
    }};
    let result;
    if (require('../shared/darktableCatalog.cjs').isEditorTool(toolId)) {
      if (action !== 'install' || capability) throw Error('Editor integrations support installation only. Manage linked editors in Library.');
      result = await require('./agentEditorTools').installEditor(toolId, options.onProgress);
    } else if (action === 'install') {
      if (tool && !capability) throw Error('This tool is already installed. Use repair instead.');
      result = await installer.installTool(toolId, options);
    } else if (!tool) throw Error('Choose an installed tool.');
    else if (action === 'repair') result = await installer.repairToolInstallation(tool, options);
    else if (action === 'uninstall' && confirmUninstall === toolId)
      result = await installer.uninstallTool(tool, options);
    else throw Error('Choose a valid maintenance action and confirm any removal.');
    const response = {toolId, action, message: result?.installActionMessage || result?.lastRepairMessage || result?.uninstallMessage || 'Operation completed.'};
    try { await changed?.(toolId, action); }
    catch { response.refreshRequired = true; }
    return response;
  });
}
module.exports = { discover, diagnostics, changeToolState, maintainTool };
