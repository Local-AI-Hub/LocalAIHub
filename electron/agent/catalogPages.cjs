const { createHash } = require('node:crypto');
const { MAX_BYTES, fault } = require('./bridge.cjs');

// The stdio adapter repeats the JSON as escaped text and structured content.
// Leave space for both copies, escaping, the protocol envelope and newline.
const budget = MAX_BYTES / 4;
const size = value => Buffer.byteLength(JSON.stringify(value));
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;

function page(rows, offset, limit, project, bytes = budget) {
  const entries = [];
  let remaining = bytes - 1024;
  for (let i = offset; i < rows.length && entries.length < limit; i++) {
    const entry = project(rows[i]);
    const cost = size(entry) + 1;
    if (cost > remaining) {
      if (!entries.length) throw fault('INVALID_RECORD','This entry has an unusually long identifier. Check its original manifest.');
      break;
    }
    entries.push(entry);
    remaining -= cost;
  }
  const end = offset + entries.length;
  return {entries, offset, total:rows.length, nextOffset:end < rows.length ? end : null};
}

function boundedOutput(output) {
  if (size(output) <= budget / 2) return output;
  const {id,runId,savedAt,savedTimestamp,kind,outputPath,fileName,isDirectory} = output;
  return {id,runId,savedAt,savedTimestamp,kind,outputPath,fileName,isDirectory,metadataChunked:true,
    message:'Use hub_outputs with this outputId and metadataOffset 0 for the full JSON.'};
}

function outputs(records, args) {
  const rows = records.filter(o => (!args.runId || o.runId === args.runId) &&
    (!args.outputId || o.id === args.outputId));
  if (args.metadataOffset !== undefined) {
    if (!rows.length) throw fault('OUTPUT_NOT_FOUND','That saved output could not be found.');
    const data = Buffer.from(JSON.stringify(rows[0]));
    const offset = args.metadataOffset;
    if (offset > data.length) throw fault('INVALID_ARGUMENT','Metadata offset exceeds record length.');
    const end = Math.min(data.length, offset + 49152);
    return {outputId:args.outputId, encoding:'base64', offset, totalBytes:data.length,
      nextMetadataOffset:end < data.length ? end : null,
      sha256:createHash('sha256').update(data).digest('hex'), data:data.subarray(offset,end).toString('base64')};
  }
  rows.sort((a,b) => (b.savedTimestamp || 0) - (a.savedTimestamp || 0) ||
    compare(b.outputLabel,a.outputLabel) || compare(a.id,b.id));
  const {entries,...info} = page(rows,args.offset ?? 0,args.limit ?? 100,boundedOutput);
  if (args.offset === undefined && args.limit === undefined && info.nextOffset === null) return entries;
  return {...info,outputs:entries};
}

const positive = n => Number.isFinite(n) && n > 0 ? n : null;
function itemDetails(item, type) {
  const name = item.displayName || item.name || item.id;
  const result = {id:item.id,name};
  if (type === 'soundEffects') Object.assign(result,{
    durationSeconds:positive(item.durationSeconds),channels:positive(item.channels),sampleRate:positive(item.sampleRate),
  });
  return result;
}

function libraryDetails({type,library}, args) {
  const {id,name,manifestStatus='ok'} = library;
  const message = require('../services/assetLibraryService').manifestDiagnostic(manifestStatus);
  const items = library.items.filter(i => !args.itemId || i.id === args.itemId);
  items.sort((a,b)=>compare(a.id,b.id));
  const result = page(items,args.itemOffset ?? 0,args.itemLimit ?? 250,i=>itemDetails(i,type),budget / 2);
  return {type,id,name,manifestStatus,manifestMessage:message,items:result.entries,
    itemOffset:result.offset,itemTotal:result.total,nextItemOffset:result.nextOffset};
}

function libraries(groups,args) {
  const rows = [];
  for (const [type,list] of Object.entries(groups)) {
    for (const library of list) {
      if (args.libraryId && args.libraryId !== library.id) continue;
      if (args.itemId && !library.items.some(i=>i.id===args.itemId)) continue;
      rows.push({type,library});
    }
  }
  rows.sort((a,b)=>compare(a.type,b.type) || compare(a.library.name,b.library.name) || compare(a.library.id,b.library.id));
  const legacy = Object.keys(args).every(k=>k==='section');
  const {entries,...info} = page(rows,args.offset ?? 0,args.limit ?? (legacy ? 500 : 100),row=>libraryDetails(row,args));
  if (legacy && info.nextOffset === null && entries.every(l=>l.nextItemOffset===null)) {
    return Object.fromEntries(Object.keys(groups).map(type=>[type,entries.filter(l=>l.type===type)]));
  }
  return {...info,libraries:entries};
}
module.exports = {outputs,boundedOutput,libraries};
