const assert = require('node:assert/strict');
const { updateExecutableInstallerTool } = require('../electron/services/installerService')._test;
const paths = { archivePath: 'mock-setup.exe', installDir: 'mock', appDir: 'mock' };
const { getManifestInstallContract } = require('../electron/services/toolLifecycleService');
const tools = require('../electron/config/tools-manifest.json');
const guided = tools.map(tool => ({ ...tool, installContract: getManifestInstallContract(tool) }))
  .filter(require('../electron/services/installerService')._test.isGuidedOfficialInstallerManifest);
const manifest = guided.find(tool => tool.id === 'opencode');
assert(manifest);
assert(guided.some(tool => tool.id === 'gpt4all'));
assert(!guided.some(tool => tool.id === 'upscayl'));
const never = new Promise(() => {});
async function scenario(overrides = {}, complete = () => Promise.resolve({ code: 0 })) {
  return updateExecutableInstallerTool(overrides.manifest || manifest, paths, {
    expectManagedInstall: false, previousVersion: '1.18.30', expectedVersion: '2.6.7',
    logger: { async info() {} }, pollMs: 3, timeoutMs: 75,
    launch: async (exe, args, logger, message, options) => {
      assert.equal(exe, paths.archivePath);
      assert.deepEqual(args, []);
      assert.equal(options.windowsHide, false);
      return { completion: complete() };
    },
    probe: async () => ({ installedVersion: '2.6.7', executablePath: 'app.exe' }),
    readVersion: async file => { assert.equal(file, 'app.exe'); return '2.6.7'; },
    ...overrides,
  });
}
(async () => {
  await scenario({ manifest: guided.find(tool => tool.id === 'gpt4all') });
  const events = [];
  assert.equal((await scenario({ onProgress: e => events.push(e) })).detectedVersion, '2.6.7');
  assert.deepEqual(events.map(e => [e.stage, e.cancelable]), [
    ['awaiting-installer', true], ['verifying', true], ['verified', false],
  ]);
  let probes = 0;
  const handoff = await scenario({ readVersion: async () => ++probes < 3 ? '1.18.30' : '2.6.8' });
  assert.equal(handoff.toolState.installedVersion, '2.6.8');
  assert.equal(probes, 3);
  await assert.rejects(scenario({ readVersion: async () => '1.18.30' }), /Detected 1.18.30, expected 2.6.7/);
  await assert.rejects(scenario({ readVersion: async () => '' }), /no confirmed version/);
  assert.equal((await scenario({ probe: async () => ({ windowsUninstallDetected: true, windowsUninstallDisplayVersion: '2.6.7' }), readVersion: async () => '' })).detectedVersion, '2.6.7');
  await assert.rejects(scenario({ probe: async () => ({ windowsUninstallDetected: true, windowsUninstallDisplayVersion: '2.6.7' }), readVersion: async () => '1.18.30' }), /Detected 1.18.30/);
  await assert.rejects(scenario({ probe: () => never }), /Timed out/);
  await assert.rejects(scenario({}, () => never), /Timed out/);
  await assert.rejects(scenario({}, () => Promise.reject(Object.assign(Error('exit'), { code: 1602 }))), /canceled/);
  await assert.rejects(scenario({}, () => Promise.reject(Error('setup failed'))), /setup failed/);
  for (const stage of ['awaiting-installer', 'verifying']) {
    const controller = new AbortController();
    await assert.rejects(scenario({
      signal: controller.signal, probe: () => never,
      onProgress: e => { if (e.stage === stage) controller.abort(); },
    }, () => stage === 'verifying' ? Promise.resolve({code: 0}) : never), /Stopped waiting/);
  }
  assert.equal((await scenario({ expectedVersion: '', readVersion: async () => '2.0.0' })).detectedVersion, '2.0.0');
  await assert.rejects(scenario({ expectedVersion: '', previousVersion: '' }), /Timed out/);
  console.log('Guided launch, handoff, version evidence, cancellation, failure and deadlines passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
