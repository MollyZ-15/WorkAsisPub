const http = require('node:http');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const result = await esbuild.build({ entryPoints: ['tests/agent/browser-review3.tsx'], bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"' } });
  const client = await fs.readFile('server/dsh-plugin/client.js', 'utf8');
  let current = null, cancels = [], failSave = false, phase = 'complete';
  const server = http.createServer(async (req, res) => {
    const json = (body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url === '/bundle.js') return res.end(result.outputFiles[0].text);
    if (req.url === '/api/ai/config') return json({ enabled: true, aiSetup: { ready: true, root: '/temporary' }, proxyOrigin: `http://127.0.0.1:${server.address().port}/frame` });
    if (req.url === '/api/ai/sessions/cancel') {
      let raw = ''; for await (const chunk of req) raw += chunk;
      cancels.push(JSON.parse(raw)); return json({ ok: true });
    }
    if (req.url === '/api/settings/vault') {
      if (req.method === 'PUT') {
        phase = 'stopping'; await new Promise(r => setTimeout(r, 500));
        phase = 'initializing'; await new Promise(r => setTimeout(r, 500));
        phase = failSave ? 'error' : 'complete';
        return json(failSave ? { error: 'Test drain failed; old directory retained' } : { ok: true }, failSave ? 409 : 200);
      }
      return json({ path: '/old', absolutePath: '/old', source: 'db', override: '/old', valid: true, aiSetup: { ready: true, switching: false, phase } });
    }
    if (req.url.startsWith('/frame')) {
      res.setHeader('content-type', 'text/html');
      return res.end(`<script>const state={phase:'ready',current:${JSON.stringify(current)}};window.__ModuleLoader__={load:entry=>entry.factory().apply({effect:fn=>fn(),sessions:{list:{getSnapshot:()=>state,subscribe:()=>()=>{}},create:async()=>state.current,open:()=>{}},workspaces:{list:{getSnapshot:()=>({phase:'ready'}),subscribe:()=>()=>{}},create:async()=>({workspaceId:'temp'})}})};</script><script>${client}</script>`);
    }
    res.setHeader('content-type', 'text/html'); res.end('<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(origin); await page.waitForSelector('iframe'); await page.waitForTimeout(200);
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByText('Window closed').waitFor({ timeout: 2000 });
    assert.equal(cancels.length, 0); console.log('PASS empty iframe bridge null closes without cancellation');
    current = 'current-session'; await page.goto(origin); await page.waitForSelector('iframe'); await page.waitForTimeout(200);
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByText('Window closed').waitFor();
    assert.deepEqual(cancels, []); console.log('PASS closing window does not cancel the current session');
    await page.goto(origin + '/settings'); await page.getByPlaceholder('~/Library/Mobile Documents/com~apple~CloudDocs/WorkAsis').fill('/new');
    failSave = true; await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByRole('status').waitFor(); await page.getByRole('alert').filter({ hasText: 'Test drain failed' }).waitFor();
    assert.equal(await page.getByRole('status').count(), 0); assert.equal(await page.getByRole('button', { name: '保存', exact: true }).isEnabled(), true);
    console.log('PASS failed save leaves visible error, exits busy and permits retry');
    failSave = false; await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByRole('status').waitFor(); await page.waitForEvent('load');
    assert.equal(await page.getByRole('status').count(), 0); console.log('PASS successful save shows progress and reloads');
  } finally { await browser.close(); await new Promise(r => server.close(r)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
