const fs = require('node:fs');
const path = require('node:path');
const {verifyManifestSignature} = require('../electron/services/manifestSignatureService');

module.exports = async function checkBundledManifest() {
  const file = path.join(__dirname, '..', 'electron', 'config', 'tools-manifest.json');
  if (!verifyManifestSignature(fs.readFileSync(file, 'utf8'), fs.readFileSync(file + '.sig', 'utf8'))) {
    throw Error('Packaging stopped. Check the Store catalog and run npm run sign:manifest after approved changes.');
  }
};
