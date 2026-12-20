// Use the Tasks API build without the legacy JAX and jaxlib dependency chain.
const packages = ['mediapipe==0.10.33','numpy>=1.26,<2','opencv-contrib-python>=4.9,<4.12'];

function explain(error) {
  // Never return arbitrary subprocess output, paths, proxy URLs or credentials.
  const detail = [error.stderr,error.stdout,error.cause?.code,error.code,error.message].join('\n');
  const reason = [
    [/CERTIFICATE_VERIFY_FAILED|SSLError|SELF_SIGNED|UNABLE_TO_VERIFY/i,'The secure connection failed certificate verification. Check the system clock and trusted certificates.'],
    [/10013|EACCES.*connect/i,'Windows blocked the network connection. Check network permissions.'],
    [/ProxyError|407 Proxy/i,'The network proxy rejected the connection. Check proxy settings.'],
    [/ENOSPC|no space left|WinError 112/i,'The drive has insufficient free space.'],
    [/WinError 206|filename or extension is too long/i,'The installation path is too long. Choose a shorter Hub storage folder.'],
    [/permission denied|access is denied|EACCES|EPERM/i,'Windows denied file access. Check folder permissions and file locks.'],
    [/ENOTFOUND|EAI_AGAIN|getaddrinfo|name resolution/i,'The download server name could not be resolved. Check DNS and network connectivity.'],
    [/timed?\s*out|ETIMEDOUT|TimeoutError/i,'The operation timed out. Check the connection and retry.'],
    [/ECONN|NewConnectionError|connection (?:failed|refused|reset)|fetch failed/i,'The download server could not be reached. Check the connection and retry.'],
    [/ResolutionImpossible|conflicting dependencies/i,'The Python package versions conflict.'],
    [/No matching distribution|Could not find a version/i,'A compatible Python package was unavailable. Check access to the Python package index.'],
    [/No module named pip/i,'The managed Python environment is missing pip.'],
    [/ENOENT/i,'A required file was missing.'],
  ].find(([pattern])=>pattern.test(detail));
  const pkg = detail.match(/(?:No matching distribution found for |satisfies the requirement |No module named ['"])([A-Za-z0-9_.-]{1,60})/i)?.[1];
  const exit = Number.isInteger(error.code) ? ' Python exited with code '+error.code+'.' : '';
  const http = Number.isInteger(error.httpStatus) ? ' The model server returned HTTP '+error.httpStatus+'.' : '';
  return (reason?.[1] || (http ? '' : 'Check the Python installation and available disk space.'))+
    (pkg ? ' Package '+pkg+'.' : '')+exit+http;
}

async function installDependencies(exec, python, options) {
  const pip = ['-I','-m','pip','--isolated','install','--disable-pip-version-check','--no-input',
    '--only-binary=:all:','--timeout','60','--retries','3','--progress-bar','off','--quiet',
    '--use-feature=truststore'];
  await exec(python,[...pip,...packages],options);
  await exec(python,['-I','-m','pip','--isolated','check'],options);
}
function diagnostics(error) {
  const {redactSensitiveText} = require('./redactionService');
  const lines = [error.stderr,error.stdout].filter(Boolean).join('\n').split(/\r?\n/)
    .filter(line=>/^(?:ERROR:|WARNING: Retrying|[a-zA-Z]+(?:Error|Exception):|\S+ \S+ (?:requires|has requirement))/i.test(line.trim()))
    .slice(-4).map(line=>redactSensitiveText(line.replace(/https?:\/\/\S+/gi,'[server]'),{redactPaths:true}).slice(0,320));
  return {exitCode:Number.isInteger(error.code)?error.code:null,lines};
}
module.exports = {explain, installDependencies, diagnostics};
