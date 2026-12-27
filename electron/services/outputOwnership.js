const path = require('path');
// A sidecar can restore provenance only, never the primary file's identity.
const fields = {
  '.audio.json': ['audio','audioGeneration','audioTransformation','audioStitch','audioExtraction','audioNormalization','mediaTrim'],
  '.image.json': ['mediaEdit','imageGeneration','imageTransformation','imageNormalization','videoFrameExtraction'],
  '.composition-export.json': ['compositionExport'],
  '.video.json': ['compositionExport','mediaEdit','videoGeneration','videoStitch','videoNormalization','mediaTrim','subtitleBurn','hyperFramesRender'],
  '.subtitle.json': ['subtitleExport'],
};
const METADATA_SUFFIXES = [...Object.keys(fields), '.transcription.json', '.image-analysis.json'];
const allFields = new Set(Object.values(fields).flat());
function provenance(record, suffix) {
  const result = {};
  for (const key of suffix ? fields[suffix] : allFields) {
    const value = record?.[key];
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length) result[key] = value;
  }
  return result;
}

function isMetadataSidecar(name) {
  return METADATA_SUFFIXES.some(suffix => name.toLowerCase().endsWith(suffix));
}

function companions(file) {
  const {dir, name} = path.parse(file);
  return METADATA_SUFFIXES.map(suffix => path.join(dir, name + suffix));
}

// Hide an in-flight output until its node has committed or recovered it.
const pending = new Map();
const key = file => path.resolve(file).toLowerCase();
function begin(run, file) { pending.set(run, file); }
function finish(run) { pending.delete(run); }
function publishing(file) {
  return [...pending.values()].some(target => key(target) === key(file));
}

module.exports = { provenance, companions, isMetadataSidecar, begin, finish, publishing, target: run => pending.get(run) };
