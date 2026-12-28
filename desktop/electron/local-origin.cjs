'use strict';
const HOST = 'workasis.invalid';
const ORIGIN = 'https://' + HOST;
const MAX_BODY = 128 * 1024 * 1024;
const MAX_IN_FLIGHT = 64;
function localUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  return url.origin === ORIGIN && !url.username && !url.password ? url : null;
}
function requestEnvelope(request, body) {
  const url = localUrl(request.url);
  if (!url) throw new Error('Not a WorkAsis origin');
  if (body && body.length > MAX_BODY) throw new Error('Request is too large');
  const headers = Object.fromEntries(request.headers);
  for (const k of Object.keys(headers)) {
    if (/^(host|connection|proxy-|transfer-encoding|upgrade|content-length|x-forwarded-|x-dsh-internal|accept-encoding)/i.test(k)) delete headers[k];
  }
  if (headers.origin && headers.origin !== ORIGIN) throw new Error('Cross-origin request');
  Object.assign(headers, { host: HOST, 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https', 'x-forwarded-port': '443', 'accept-encoding': 'identity' });
  if (body && body.length) headers['content-length'] = String(body.length);
  return { method: request.method, path: url.pathname + url.search, headers, body };
}
function isObsidianOpen(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'obsidian:' || u.username || u.password || u.port) return false;
    if (u.hostname === 'open') return true;
    // Only the documented, argument-free Obsidian vault manager action.
    return u.hostname === 'choose-vault' && (u.pathname === '' || u.pathname === '/') && !u.search && !u.hash;
  }
  catch { return false; }
}
module.exports = { HOST, ORIGIN, MAX_BODY, MAX_IN_FLIGHT, localUrl, requestEnvelope, isObsidianOpen };
