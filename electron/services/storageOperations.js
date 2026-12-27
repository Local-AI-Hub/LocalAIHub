// All UI and agent writers share the main process. Acquire synchronously before
// the first await. A cancelled writer stays registered through its finally block.
let writers = 0;
let maintenance = false;
const probes = new Set();

function busy() {
  return maintenance || writers > 0 || [...probes].some(probe => probe());
}

function assertWritable() {
  if (maintenance) throw Error('Storage maintenance is in progress. Wait for it to finish and try again.');
}

function writer(operation) {
  return async function (...args) {
    assertWritable();
    writers++;
    try { return await operation.apply(this, args); }
    finally { writers--; }
  };
}

async function exclusive(operation, deferred) {
  if (busy()) {
    if (deferred) return deferred();
    throw Error('Wait for active tools, downloads, recordings and projects to finish before changing storage.');
  }
  maintenance = true;
  try { return await operation(); }
  finally { maintenance = false; }
}

function protect(api, names) {
  for (const name of names) {
    if (typeof api[name] !== 'function') throw Error('Missing storage operation: ' + name);
    api[name] = writer(api[name]);
  }
}

module.exports = { protect, busy, assertWritable, writer, exclusive, watch: probe => probes.add(probe) };
