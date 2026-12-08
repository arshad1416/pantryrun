/**
 * The voice logic shared with the Google/Home Assistant webhook.
 *
 * In the repo it lives in google-assistant-webhook/index.js. The Lambda zip
 * has no access to that folder, so scripts/package.sh copies it next to this
 * file as voice-core.js, where its yjs/libsodium requires resolve from this
 * package's node_modules.
 */
const fs = require('fs');
const path = require('path');

module.exports = fs.existsSync(path.join(__dirname, 'voice-core.js'))
  ? require('./voice-core')
  : require('../../google-assistant-webhook');
