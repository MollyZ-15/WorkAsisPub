// Real Next HTTP + real dsh profile; never loads the developer's env or data.
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { tmpdir } = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

(async () => {
  const root = path.resolve(__dirname, '../..');
  const base = tmpdir();
  const home = await fs.mkdtemp(path.join(base, 'vault-real-e2e-'));
  const app = await fs.mkdtemp(path.join(root, '.vault-e2e-app-'));
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  for (const file of new Set(files)) {
    if (!/^(app\/|lib\/|components\/|server\/|public\/|types\/|[^/]+\.(ts|js|json|mjs))/.test(file)) continue;
    await fs.mkdir(path.dirname(path.join(app, file)), { recursive: true });
    await fs.copyFile(path.join(root, file), path.join(app, file));
  }
  await fs.symlink(path.join(root, 'node_modules'), path.join(app, 'node_modules'));
  await fs.writeFile(path.join(app, 'next.config.ts'), `export default { allowedDevOrigins: ['127.0.0.1'], turbopack: { root: ${JSON.stringify(root)} } };\n`);
  const allocate = async () => {
    const server = http.createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port; await new Promise(r => server.close(r)); return port;
  };
  const [nextPort, internal, proxy, control, drain, providerPort] = await Promise.all(Array.from({ length: 6 }, allocate));
  const vaultA = path.join(home, 'vaultA'), vaultB = path.join(home, 'vaultB');
  await fs.mkdir(vaultA); await fs.mkdir(vaultB);
  const habitId = vault => vault === vaultA ? 'h_vault001' : 'h_vault002';
  for (const vault of [vaultA, vaultB]) {
    await fs.mkdir(path.join(vault, 'Personal'), { recursive: true });
    await fs.writeFile(path.join(vault, 'Personal/habits.json'), JSON.stringify({ habits: [{ id: habitId(vault), name: path.basename(vault) }] }));
    await fs.mkdir(path.join(vault, 'Daily/2026/09'), { recursive: true });
    await fs.writeFile(path.join(vault, 'Daily/2026/09/2026-09-12.md'), `---\nhabits:\n  ${habitId(vault)}: true\n---\n`);
  }
  const secret = 'isolated-e2e-not-a-provider-credential';
  const url = `http://127.0.0.1:${nextPort}`;
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: home, NODE_ENV: 'development',
    AUTH_SECRET: secret, AUTH_PASSWORD_HASH: '', AUTH_TRUST_HOST: 'true',
    APP_DB_PATH: path.join(home, 'app.db'), DATABASE_PATH: path.join(home, 'index.db'), VAULT_PATH: vaultA,
    BBDC_SCHEDULER_DISABLED: '1', CALDAV_SCHEDULER_DISABLED: '1', WEREAD_SCHEDULER_DISABLED: '1',
    AGENT_BACKEND: 'dsh', DSH_HOME: path.join(home, 'dsh'), DSH_INTERNAL_SECRET: secret,
    DSH_CONTROL_URL: `http://127.0.0.1:${control}`, DSH_URL: `http://127.0.0.1:${proxy}`,
    DSH_INTERNAL_PORT: String(internal), DSH_PROXY_PORT: String(proxy), DSH_CONTROL_PORT: String(control), DSH_DRAIN_PORT: String(drain),
    AGENT_TOOLS_URL: url + '/api/internal/agent-tools', AI_POLICY_URL: url + '/api/internal/ai-policy',
    WORKASIS_LOCAL_VAULT_WORKSPACE: '1', WORKASIS_PLUGIN_DIR: path.join(root, 'server/dsh-plugin'),
    DSH_BIN: path.join(root, 'node_modules/@deepseek-ai/dsh/lib/bin.js'),
    E2E_PROVIDER_PORT: String(providerPort), NEXT_TELEMETRY_DISABLED: '1',
  };
  console.log(JSON.stringify({ home, ports: { nextPort, internal, proxy, control, drain } }));
  const children = [];
  const start = (args, cwd) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let log = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', b => { const text = b.toString().replace(/([?&]token=)[^\s]+/g, '$1[redacted]'); log += text; process.stdout.write(text); });
    child.diagnostics = () => log;
    return child;
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const request = (uri, options = {}) => fetch(uri, { ...options, redirect: 'manual', signal: AbortSignal.timeout(40000) });
  const wait = async (probe, label) => {
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) { try { if (await probe()) return; } catch {} await sleep(500); }
    throw new Error('Timed out: ' + label);
  };
  const { encode } = await import('next-auth/jwt');
  const cookie = 'authjs.session-token=' + await encode({ secret, salt: 'authjs.session-token', token: { sub: 'owner', aiEpoch: 0 } });
  const headers = { cookie, 'content-type': 'application/json' };
  const internalHeaders = { 'x-dsh-internal': secret, 'content-type': 'application/json' };
  const leases = () => { const db = new Database(env.APP_DB_PATH, { readonly: true }); try { return db.prepare('SELECT e.id,o.owner,s.session FROM ai_vault_executions e LEFT JOIN ai_vault_execution_owners o ON e.id=o.id LEFT JOIN ai_vault_execution_sessions s ON e.id=s.id').all(); } finally { db.close(); } };
  const rpc = async (method, body = {}, extraHeaders = {}) => {
    if (method === 'session/create') await sleep(3200); // Allow the native policy poll to observe restored admission.
    const r = await request(`http://127.0.0.1:${proxy}/api/${method}`, { method: 'POST', headers: { ...internalHeaders, ...extraHeaders }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args: { [method === 'session/list' ? '_request' : 'request']: body } } }) });
    const text = await r.text();
    console.log(JSON.stringify({ rpc: method, status: r.status, encoding: r.headers.get('content-encoding'), bytes: text.length, leases: leases().length }));
    assert.equal(r.status, 200, text);
    const result = JSON.parse(text).result; assert.equal(result.ok, true, JSON.stringify(result.error)); return result.value;
  };
  const save = async target => {
    const r = await request(url + '/api/settings/vault', { method: 'PUT', headers, body: JSON.stringify({ path: target }) });
    const body = await r.json();
    console.log(JSON.stringify({ save: path.basename(target), status: r.status, body, leases: leases() }));
    assert.equal(r.status, 200); assert.equal(body.ok, true); assert.equal(body.path, target); assert.equal(body.aiSetup.ready, true);
    assert.equal(leases().length, 0);
    for (const file of ['AGENTS.md', 'CLAUDE.md', '.workasis/data-guide.md', '.workasis/ai-setup.json']) assert.ok((await fs.stat(path.join(target, file))).size > 0);
    const index = new Database(env.DATABASE_PATH, { readonly: true });
    try { assert.deepEqual(index.prepare('SELECT habit,done FROM habit_checks').all(), [{ habit: habitId(target), done: 1 }]); } finally { index.close(); }
    const policy = await (await request(url + '/api/internal/ai-policy', { headers: internalHeaders })).json();
    assert.equal(policy.enabled, true); assert.equal(policy.epoch, 0);
  };
  try {
    start([path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '--port', String(nextPort)], app);
    await wait(async () => (await request(url + '/api/internal/ai-policy', { headers: internalHeaders })).ok, 'Next');
    const enabled = await request(url + '/api/settings/ai', { method: 'POST', headers, body: JSON.stringify({ enabled: true }) }); assert.equal(enabled.status, 200);
    const { ensureWorkasisPlugin } = await import(path.join(root, 'server/dsh-plugin-install.mjs'));
    const profileDir = path.join(env.DSH_HOME, 'profiles/web');
    ensureWorkasisPlugin({ profileDir, pluginDir: env.WORKASIS_PLUGIN_DIR });
    const installedPlugin = path.join(profileDir, 'node_modules/@workasis/dsh-tools');
    // Reproduce an existing profile whose file: snapshot predates drain support.
    await fs.rm(path.join(installedPlugin, 'drain.mjs'));
    ensureWorkasisPlugin({ profileDir, pluginDir: env.WORKASIS_PLUGIN_DIR });
    assert.deepEqual(await fs.readFile(path.join(installedPlugin, 'drain.mjs')), await fs.readFile(path.join(env.WORKASIS_PLUGIN_DIR, 'drain.mjs')));
    const patchPath = path.join(profileDir, 'cordis.patch.yml');
    const patch = (await fs.readFile(patchPath, 'utf8')).replace(/^\s*\[\]\s*$/m, '').trimEnd();
    await fs.writeFile(patchPath, patch + '\n' + `- insert:\n  - id: workasis-e2e-provider\n    name: ${JSON.stringify(path.join(root, 'tests/agent/controlled-provider.mjs'))}\n`);
    start([path.join(root, 'server/dsh-runtime.mjs')], root);
    await wait(async () => (await request(`http://127.0.0.1:${drain}`)).status === 401, 'dsh plugin');
    await sleep(3500);
    await save(vaultB); await save(vaultA); await save(vaultA);
    const created = await rpc('session/create', {}, { 'accept-encoding': 'gzip, deflate, br, zstd' });
    assert.equal(typeof created.sessionId, 'string');
    assert.equal(leases().length, 0);
    await save(vaultB); await save(vaultA);
    for (const mode of ['switch', 'close']) {
      const session = await rpc('session/create');
      await rpc('session/selectModel', { sessionId: session.sessionId, provider: 'workasis-e2e', model: 'controlled' });
      await rpc('session/prompt', { requestId: crypto.randomUUID(), sessionId: session.sessionId, mode: 'queue', content: [{ type: 'text', text: 'isolated cancellation probe' }], clientTimeZone: 'UTC' });
      await wait(async () => (await (await request(`http://127.0.0.1:${providerPort}`)).json()).active > 0, 'active provider');
      assert.ok(leases().length > 0);
      if (mode === 'switch') { await save(vaultB); await save(vaultA); }
      else {
        const response = await request(url + '/api/ai/sessions/cancel', { method: 'POST', headers, body: JSON.stringify({ sessionId: session.sessionId }) });
        assert.equal(response.status, 200, await response.text());
      }
      await wait(async () => leases().length === 0, 'leases drained');
      const provider = await (await request(`http://127.0.0.1:${providerPort}`)).json();
      assert.equal(provider.active, 0); assert.ok(provider.aborted > 0);
      console.log(JSON.stringify({ activeCancellation: mode, provider, leases: leases().length }));
    }
    console.log('PASS real HTTP Next+dsh A->B->A, four setup files, rebuilt index, enabled=true, epoch=0, leases=0');
    if (process.argv.includes('--http-only')) return;
    const { chromium } = require('../playwright.cjs');
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext();
      await context.addCookies([{ name: 'authjs.session-token', value: cookie.split('=')[1], url }]);
      const page = await context.newPage();
      page.on('pageerror', error => console.log('BROWSER ERROR ' + error.message));
      page.on('requestfailed', request => console.log('BROWSER REQUEST FAILED ' + request.url() + ' ' + request.failure()?.errorText));
      await page.goto(url + '/settings', { timeout: 120000 });
      const input = page.getByPlaceholder('~/Library/Mobile Documents/com~apple~CloudDocs/WorkAsis');
      for (const target of [vaultB, vaultA]) {
        await input.fill(target);
        const response = page.waitForResponse(r => r.url().endsWith('/api/settings/vault') && r.request().method() === 'PUT');
        await input.locator('..').getByRole('button', { name: '保存', exact: true }).click();
        assert.equal((await response).status(), 200);
        await page.waitForLoadState('load');
        await page.waitForFunction(target => document.body.innerText.includes('当前:' + target), target);
        assert.equal(leases().length, 0);
        console.log('PASS real browser settings save ' + path.basename(target));
      }
      await page.screenshot({ path: path.join(home, 'settings.png'), fullPage: true });
    } finally { await browser.close(); }
    console.log('PASS real Next+dsh empty, idle, repeated save and A->B->A with browser compression');
  } finally {
    for (const child of children.reverse()) {
      child.kill('SIGTERM');
      await Promise.race([new Promise(r => child.once('exit', r)), sleep(12000)]);
      await fs.writeFile(path.join(home, `process-${child.pid}.log`), child.diagnostics());
      console.log(JSON.stringify({ stopped: child.pid, code: child.exitCode, signal: child.signalCode }));
    }
    await fs.rm(app, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
