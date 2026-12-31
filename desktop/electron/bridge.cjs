'use strict';
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { MAX_BODY, MAX_IN_FLIGHT, requestEnvelope } = require('./local-origin.cjs');
const { encodeBytes, decodeBytes } = require('./wire.cjs');

function startBridge({ nodePath, workerPath, appDir, env, credentialStorage, log = console.error, startupTimeout = 120000 }) {
  const child = fork(workerPath, [appDir], {
    execPath: nodePath, cwd: appDir, env,
    windowsHide: true, serialization: 'json', stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  child.stdout.on('data', log);
  child.stderr.on('data', log);
  const active = new Map();
  let resolveReady, rejectReady, closed = false;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const startTimer = setTimeout(() => { failAll(new Error('Local backend startup timed out')); child.kill(); }, startupTimeout);
  function transmit(message) {
    if (!child.connected) throw new Error('Local backend stopped');
    child.send(message, error => { if (error) failAll(error); });
  }
  function finish(id, error) {
    const job = active.get(id);
    if (!job) return;
    active.delete(id);
    clearTimeout(job.timer);
    job.signal?.removeEventListener('abort', job.abort);
    if (error) {
      if (job.controller) { try { job.controller.error(error); } catch {} }
      else job.reject(error);
    } else if (job.controller) { try { job.controller.close(); } catch {} }
  }
  function failAll(error) {
    closed = true;
    clearTimeout(startTimer);
    rejectReady(error);
    for (const id of active.keys()) finish(id, error);
  }
  function cancel(id, error) {
    if (!active.has(id)) return;
    try { transmit({ type: 'cancel', id }); } catch {}
    finish(id, error);
  }
  child.on('error', failAll);
  child.on('exit', code => failAll(new Error('Local backend exited: ' + code)));
  child.on('message', msg => {
    if (msg.type === 'sdk-credential-request') {
      if (typeof msg.id !== 'string') return;
      try {
        const method = ['load','save','clear'].includes(msg.action) ? msg.action : null;
        if (!method) throw new Error('Invalid credential action');
        if (!credentialStorage && msg.action === 'save') throw new Error('OS credential storage unavailable');
        const result = credentialStorage ? credentialStorage[method](msg.value) : {supported:false,remembered:false};
        transmit({type:'sdk-credential-response',id:msg.id,ok:true,result});
      } catch {
        try {transmit({type:'sdk-credential-response',id:msg.id,ok:false});} catch {}
      }
      return;
    }
    if (msg.type === 'ready') { clearTimeout(startTimer); resolveReady(); return; }
    if (msg.type === 'fatal') { failAll(new Error(msg.error)); return; }
    const job = active.get(msg.id);
    if (!job) return;
    if (msg.type === 'error') { finish(msg.id, new Error(msg.error)); return; }
    if (msg.type === 'end') { finish(msg.id); return; }
    if (msg.type === 'chunk') {
      try {
        const bytes = decodeBytes(msg.chunk);
        if (!bytes) throw new Error('Missing IPC response bytes');
        job.controller?.enqueue(new Uint8Array(bytes));
      } catch (error) { cancel(msg.id, error); }
      return;
    }
    if (msg.type !== 'head') return;
    clearTimeout(job.timer);
    const headers = new Headers();
    for (let i = 0; i < msg.headers.length; i += 2) {
      const key = msg.headers[i];
      if (!/^(connection|transfer-encoding|keep-alive|upgrade|proxy-)/i.test(key)) headers.append(key, msg.headers[i + 1]);
    }
    const noBody = job.method === 'HEAD' || [204, 205, 304].includes(msg.status);
    if (noBody) {
      job.resolve(new Response(null, { status: msg.status, headers }));
      try { transmit({ type: 'resume', id: msg.id }); } catch {}
      return;
    }
    const stream = new ReadableStream({
      start(controller) { job.controller = controller; },
      pull() { if (active.has(msg.id)) transmit({ type: 'resume', id: msg.id }); },
      cancel() { cancel(msg.id); },
    }, { highWaterMark: 0 });
    job.resolve(new Response(stream, { status: msg.status, headers }));
  });
  async function request(req, nativeContext) {
    await ready;
    if (closed || active.size >= MAX_IN_FLIGHT) throw new Error('Local backend unavailable or busy');
    const length = Number(req.headers.get('content-length') || 0);
    if (length > MAX_BODY) throw new Error('Request is too large');
    // Bounded even when no content-length is provided.
    let body;
    if (req.body) {
      const reader = req.body.getReader();
      const chunks = [];
      let bytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX_BODY) { await reader.cancel(); throw new Error('Request is too large'); }
          chunks.push(Buffer.from(value));
        }
        body = Buffer.concat(chunks, bytes);
      } finally { reader.releaseLock(); }
    }
    const envelope = requestEnvelope(req, body, nativeContext);
    envelope.body = encodeBytes(envelope.body);
    if (req.signal.aborted) throw new Error('Request cancelled');
    if (active.size >= MAX_IN_FLIGHT) throw new Error('Local backend busy');
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const abort = () => cancel(id, new Error('Request cancelled'));
      const timer = setTimeout(() => cancel(id, new Error('Local request timed out')), 120000);
      active.set(id, { resolve, reject, method: req.method, timer, signal: req.signal, abort });
      req.signal.addEventListener('abort', abort, { once: true });
      try { transmit({ type: 'request', id, envelope }); }
      catch (error) { finish(id,error); }
    });
  }
  function stop() {
    failAll(new Error('Local backend stopped'));
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(() => child.kill(), 3000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      if (child.connected) child.disconnect();
      else child.kill();
    });
  }
  return { request, ready, stop, pid: child.pid };
}
module.exports = { startBridge };
