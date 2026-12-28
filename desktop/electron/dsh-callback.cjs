'use strict';
const http = require('node:http');
const { timingSafeEqual } = require('node:crypto');
const { HOST } = require('./local-origin.cjs');
const CALLBACK_PATHS = new Set(['/api/internal/ai-policy','/api/internal/ai-context','/api/internal/agent-tools']);
const CALLBACK_HOOK = Symbol.for('workasis.desktop.prepareDshCallback');
const READY_HOOK = Symbol.for('workasis.desktop.dshReady');
function authorized(req, secret) {
  let parsed;
  try { parsed = new URL(req.url,'http://127.0.0.1'); } catch { return false; }
  if (!CALLBACK_PATHS.has(parsed.pathname) || !['GET','POST'].includes(req.method) || req.headers.origin || req.headers['sec-fetch-site']) return false;
  const a = Buffer.from(String(req.headers['x-dsh-internal'] || '')), b = Buffer.from(secret || '');
  return b.length > 0 && a.length === b.length && timingSafeEqual(a,b);
}
function createCallback({handler, secret, listen}) {
  let pending;
  const server = http.createServer((req,res)=>{
    if (!authorized(req,secret)) { res.writeHead(401).end('Unauthorized'); return; }
    // Only authenticated DSH backend callbacks reach the existing internal APIs.
    req.headers.host=HOST;
    req.headers['x-forwarded-proto']='https';
    req.headers['x-forwarded-host']=HOST;
    delete req.headers['x-forwarded-port'];
    Promise.resolve(handler(req,res)).catch(error=>{
      console.error('DSH callback:',error);
      if (!res.headersSent) res.writeHead(500).end('Local callback failed'); else res.destroy(error);
    });
  });
  return {
    start() {
      if (!pending) pending = new Promise((resolve,reject)=>{
        const fail = error => { pending=undefined; reject(error); };
        server.once('error',fail);
        // The single exception to the no-listen guard. OS-selected loopback
        // port, only after explicit AI enable, no general HTTP app route.
        listen.call(server, 0, '127.0.0.1', ()=>{
          server.off('error',fail);
          resolve('http://127.0.0.1:'+server.address().port);
        });
      });
      return pending;
    },
    close() { if(server.listening) { server.closeAllConnections(); server.close(); } },
  };
}
function isDshPath(value) { return value==='/dsh' || value.startsWith('/dsh/') || value.startsWith('/dsh?'); }
module.exports={CALLBACK_HOOK,READY_HOOK,authorized,createCallback,isDshPath};
