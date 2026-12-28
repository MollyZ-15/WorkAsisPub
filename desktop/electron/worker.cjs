'use strict';
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { requestInMemory } = require('./memory-http.cjs');
const { HOST, MAX_IN_FLIGHT } = require('./local-origin.cjs');
const { encodeBytes, decodeBytes } = require('./wire.cjs');
const { CALLBACK_HOOK, READY_HOOK, createCallback, isDshPath } = require('./dsh-callback.cjs');

// Core Next app never listens. The optional DSH callback has a single
// explicit authenticated loopback listener, created only after AI is enabled.
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function () { throw new Error('Desktop backend must not listen on a network port'); };
const active = new Map();
function send(message, callback = () => {}) {
  if (process.connected) process.send(message, callback);
}
function cancel(id) {
  const job = active.get(id);
  if (!job) return;
  active.delete(id);
  job.response?.destroy();
  job.request.destroy();
}
async function start() {
  const appDir = path.resolve(process.argv[2]);
  process.chdir(appDir);
  const next = require(path.join(appDir, 'node_modules/next'));
  const app = next({ dev: false, dir: appDir, hostname: HOST, port: 443, customServer: true });
  const handler = app.getRequestHandler();
  const callbacks = createCallback({handler,secret:process.env.DSH_INTERNAL_SECRET,listen});
  globalThis[CALLBACK_HOOK] = () => callbacks.start();
  let dshReady = false;
  globalThis[READY_HOOK] = value => { dshReady = value === true; };
  process.on('exit',()=>callbacks.close());
  await app.prepare();
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch(error => {
      console.error('Local handler:', error);
      if (!res.headersSent) { res.statusCode = 500; res.end('Local request failed'); }
      else res.destroy(error);
    });
  });
  process.on('message', message => {
    if (message.type === 'cancel') return cancel(message.id);
    if (message.type === 'resume') return active.get(message.id)?.response?.resume();
    if (message.type !== 'request') return;
    const { id, envelope } = message;
    if (active.size >= MAX_IN_FLIGHT) { send({ type: 'error', id, error: 'Too many active requests' }); return; }
    let request;
    try {
      const body=decodeBytes(envelope.body);
      if (isDshPath(envelope.path)) {
        if (!dshReady) { send({ type: 'error', id, error: 'DSH is not ready' }); return; }
        // Renderer stays on its virtual origin. Only the worker forwards the
        // selected DSH namespace to its own private loopback proxy.
        request=http.request({ hostname:'127.0.0.1', port:Number(process.env.DSH_PROXY_PORT), method:envelope.method, path:envelope.path, headers:{...envelope.headers,'x-dsh-internal':process.env.DSH_INTERNAL_SECRET}, agent:false });
        request.end(body);
      } else request = requestInMemory(server, { ...envelope, body });
    }
    catch (error) { send({ type: 'error', id, error: String(error) }); return; }
    const job = { request };
    active.set(id, job);
    const failed = error => {
      if (active.delete(id)) send({ type: 'error', id, error: String(error) });
    };
    request.on('error', failed);
    request.on('response', response => {
      job.response = response;
      // Stop at headers; consumer explicitly asks for each next chunk.
      response.pause();
      send({ type: 'head', id, status: response.statusCode, headers: response.rawHeaders });
      response.on('data', chunk => {
        response.pause();
        send({ type: 'chunk', id, chunk: encodeBytes(chunk) });
      });
      response.on('error', failed);
      response.on('aborted', () => failed(new Error('Local response aborted')));
      response.on('end', () => { if (active.delete(id)) send({ type: 'end', id }); });
    });
  });
  send({ type: 'ready' });
}
process.on('disconnect', () => process.exit(0));
start().catch(error => { console.error(error); send({ type: 'fatal', error: String(error) }, () => process.exit(1)); });
