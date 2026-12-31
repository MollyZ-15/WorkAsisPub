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
function requestEnvelope(request, body, { initiatorOrigin } = {}) {
  const url = localUrl(request.url);
  if (!url) throw new Error('Not a WorkAsis origin');
  if (body && body.length > MAX_BODY) throw new Error('Request is too large');
  const headers = Object.fromEntries(request.headers);
  for (const k of Object.keys(headers)) {
    if (/^(host|connection|proxy-|transfer-encoding|upgrade|content-length|x-forwarded-|accept-encoding)/i.test(k)) delete headers[k];
  }
  // Electron's native protocol handler may omit the HTTP Origin even for a
  // same-origin renderer POST. Carry only Chromium's trusted initiator metadata
  // from the main process; never infer trust from URL, Referer or custom headers.
  if ((initiatorOrigin && initiatorOrigin !== ORIGIN) ||
      headers['sec-fetch-site'] === 'cross-site' ||
      (Object.hasOwn(headers, 'origin') && headers.origin !== ORIGIN))
    throw new Error('Cross-origin request');
  if (!Object.hasOwn(headers, 'origin') && initiatorOrigin === ORIGIN &&
      ['POST','PUT','PATCH','DELETE'].includes(request.method))
    headers.origin = ORIGIN;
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
// No arbitrary outbound navigation, redirects, URL prefixes, queries,
// account/session tokens or renderer network access. Only this public
// authorization instructions page is eligible for an OS browser handoff.
const OFFICIAL_BROWSER_URLS = new Set(['https://weread.qq.com/r/weread-skills']);
function officialBrowserUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) return null;
    return OFFICIAL_BROWSER_URLS.has(url.href) ? url.href : null;
  } catch { return null; }
}
module.exports = { HOST, ORIGIN, MAX_BODY, MAX_IN_FLIGHT, localUrl, requestEnvelope, isObsidianOpen, officialBrowserUrl };
