'use strict';
// Node/Electron can embed different V8 wire versions even when their Node
// major versions agree. The IPC contract is JSON + explicit base64 bytes,
// not a binary V8 structured clone.
const { MAX_BODY } = require('./local-origin.cjs');
function encodeBytes(bytes) {
  if (bytes === undefined) return undefined;
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) throw new TypeError('IPC bytes required');
  return Buffer.from(bytes).toString('base64');
}
function decodeBytes(encoded, max = MAX_BODY) {
  if (encoded === undefined) return undefined;
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(max / 3) * 4 ||
      encoded.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(encoded)) {
    throw new TypeError('Invalid IPC byte encoding');
  }
  const value = Buffer.from(encoded, 'base64');
  if (value.length > max || value.toString('base64') !== encoded) throw new TypeError('Invalid IPC byte encoding');
  return value;
}
module.exports = { encodeBytes, decodeBytes };
