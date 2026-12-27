const { assertLoopbackUrl } = require('./pathSafetyService');

async function probeUrl(url, deadline = Date.now() + 3000, stopped = () => false) {
  const until = Math.min(deadline, Date.now() + 3000);
  if (!url || stopped() || until <= Date.now()) return false;
  const controller = new AbortController();
  let timer, monitor;
  try {
    const safe = assertLoopbackUrl(url, 'tool URL');
    const cancelled = new Promise(resolve => {
      const cancel = () => { controller.abort(); resolve(false); };
      timer = setTimeout(cancel, Math.max(0, until - Date.now()));
      monitor = setInterval(() => { if (stopped()) cancel(); }, 100);
    });
    const request = fetch(safe, {method:'GET', signal:controller.signal}).then(response => {
      response.body?.cancel?.()?.catch(() => {});
      return response.ok === true && !stopped() && Date.now() < until;
    });
    return await Promise.race([request, cancelled]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    clearInterval(monitor);
  }
}

async function waitForReady(url, deadline, stopped) {
  while (!stopped() && Date.now() < deadline()) {
    if (await probeUrl(url, deadline(), stopped)) return !stopped() && Date.now() < deadline();
    const retry = Math.min(deadline(), Date.now() + 1000);
    while (!stopped() && Date.now() < retry) {
      await new Promise(resolve => setTimeout(resolve, Math.min(100, retry - Date.now())));
    }
  }
  return false;
}
module.exports = {probeUrl, waitForReady};
