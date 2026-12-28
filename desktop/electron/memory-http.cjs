'use strict';
// HTTP semantics without a transport socket: keep Next's routing, RSC, streaming,
// cookies and binary uploads on its existing Node request/response contract.
const http = require('node:http');
const { Duplex } = require('node:stream');

function memoryPair() {
  class MemorySocket extends Duplex {
    constructor() {
      super({ allowHalfOpen: true });
      this.remoteAddress = '127.0.0.1';
      this.remotePort = 0;
      this.localAddress = '127.0.0.1';
      this.localPort = 0;
      this.connecting = false;
    }
    _read() { if (this.writerReady) { const cb = this.writerReady; this.writerReady = null; cb(); } }
    _write(chunk, encoding, cb) {
      if (this.peer.destroyed) return cb(new Error('IPC stream closed'));
      if (this.peer.push(Buffer.from(chunk))) cb();
      else this.peer.writerReady = cb;
    }
    _final(cb) { if (!this.peer.destroyed) this.peer.push(null); cb(); }
    _destroy(err, cb) {
      if (this.writerReady) { const ready = this.writerReady; this.writerReady = null; ready(err || new Error('IPC stream closed')); }
      if (this.peer && !this.peer.destroyed) this.peer.destroy();
      cb(err);
    }
    setTimeout() { return this; }
    setNoDelay() { return this; }
    setKeepAlive() { return this; }
    ref() { return this; }
    unref() { return this; }
    destroySoon() { this.end(); return this; }
    address() { return { address: this.localAddress, family: 'IPv4', port: this.localPort }; }
  }
  const client = new MemorySocket(), server = new MemorySocket();
  client.peer = server; server.peer = client;
  return [client, server];
}

function requestInMemory(server, { method, path, headers, body }) {
  const agent = new http.Agent({ keepAlive: false });
  agent.createConnection = () => {
    const [client, accepted] = memoryPair();
    server.emit('connection', accepted);
    return client;
  };
  const req = http.request({ method, path, headers, host: 'workasis.invalid', agent });
  req.once('close', () => agent.destroy());
  req.end(body);
  return req;
}
module.exports = { memoryPair, requestInMemory };
