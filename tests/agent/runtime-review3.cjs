const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

(async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'workasis-runtime-review3-'));
  console.log('Isolated DSH_HOME:', home);
  const allocate = async () => {
    const server = http.createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port; await new Promise(r => server.close(r)); return port;
  };
  const [internal, proxy, control, drain] = await Promise.all([allocate(), allocate(), allocate(), allocate()]);
  const callback = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.includes('ai-policy')) return res.end(JSON.stringify({ enabled: false, epoch: 0 }));
    res.end(JSON.stringify(req.method === 'POST' ? { ok: true } : { tools: [] }));
  });
  await new Promise(r => callback.listen(0, '127.0.0.1', r));
  const app = `http://127.0.0.1:${callback.address().port}/api/internal/`;
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR, DSH_HOME: home,
    AUTH_SECRET: 'isolated-review3', DSH_INTERNAL_SECRET: 'isolated-review3',
    DSH_INTERNAL_PORT: String(internal), DSH_PROXY_PORT: String(proxy), DSH_CONTROL_PORT: String(control), DSH_DRAIN_PORT: String(drain),
    AGENT_TOOLS_URL: app + 'agent-tools', AI_POLICY_URL: app + 'ai-policy',
    WORKASIS_PLUGIN_DIR: path.resolve('server/dsh-plugin'), DSH_BIN: path.resolve('node_modules/@deepseek-ai/dsh/lib/bin.js'),
  };
  const child = spawn(process.execPath, ['server/dsh-runtime.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', b => { log += b; process.stdout.write(b); }); child.stderr.on('data', b => { log += b; process.stderr.write(b); });
  try {
    const deadline = Date.now() + 90000;
    let ready = false;
    while (Date.now() < deadline && child.exitCode === null) {
      try {
        const response = await fetch(`http://127.0.0.1:${drain}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dsh-internal': 'isolated-review3' }, body: JSON.stringify({ sessions: [], all: true }), signal: AbortSignal.timeout(1000) });
        assert.equal(response.status, 200); assert.equal((await response.json()).ok, true); ready = true; break;
      } catch {}
      await new Promise(r => setTimeout(r, 500));
    }
    assert.equal(ready, true, 'real dsh plugin drain did not activate');
    console.log('PASS real temporary dsh profile loaded plugin and authenticated drain');
  } finally {
    child.kill('SIGTERM');
    await Promise.race([new Promise(r => child.once('exit', r)), new Promise(r => setTimeout(r, 12000))]);
    await fs.writeFile(path.join(home, 'verification.log'), log);
    await new Promise(r => callback.close(r));
    console.log('Isolated runtime exit:', child.exitCode, child.signalCode);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
