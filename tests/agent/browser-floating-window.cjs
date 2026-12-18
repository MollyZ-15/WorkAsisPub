const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  // 夹具跑在纯页面里,没有 App Router 上下文;ChatFab 靠 usePathname 判模式,得给个桩。
  const bundle = await esbuild.build({ entryPoints: ['tests/agent/browser-floating-window.tsx'], bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'router-boundary', setup(build) {
    build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
    build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} }); export const useSearchParams = () => new URLSearchParams(location.search);' }));
  } }] });
  const css = await require('postcss')([require('@tailwindcss/postcss')()]).process('@import "tailwindcss" source(none); @source "../../components";', { from: 'tests/agent/browser.css' });
  let frames = 0, cancels = 0, generation = 'first';
  const server = http.createServer((req, res) => {
    const json = body => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    if (req.url === '/api/ai/config') return json({ enabled: true, ready: true, aiSetup: { ready: true, root: '/test', generation }, proxyOrigin: `http://127.0.0.1:${server.address().port}/frame` });
    if (req.url === '/api/ai/start') return json({ ok: true });
    if (req.url === '/api/ai/sessions/cancel') { cancels++; return json({ ok: true }); }
    res.setHeader('content-type', 'text/html');
    if (req.url === '/frame') {
      frames++;
      return res.end('<textarea aria-label="Draft"></textarea><script>parent.postMessage({type:"workasis-session",sessionId:"current"},location.origin);</script>');
    }
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const open = () => page.getByRole('button', { name: '打开 AI', exact: true }).click();
    await page.getByRole('button', { name: '打开 AI', exact: true }).waitFor();
    assert.equal(frames, 0, 'iframe loads lazily');
    await open();
    const dialog = page.getByRole('dialog');
    const draft = page.frameLocator('iframe').getByRole('textbox', { name: 'Draft' });
    await draft.fill('unfinished conversation');
    if (process.argv.includes('--resize-only')) {
      await page.getByRole('separator', { name: '调整 AI 窗口宽度' }).waitFor();
    } else {
      await page.getByRole('button', { name: '关闭', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await open();
      assert.equal(await draft.inputValue(), 'unfinished conversation', 'reopening preserves the iframe conversation and draft');
      assert.equal(frames, 1);
      assert.equal(cancels, 0, 'dismissal must not cancel or block the active session');
      console.log('PASS close/reopen retains the conversation without cancellation');
    }
    const resize = page.getByRole('separator', { name: '调整 AI 窗口宽度' });
    const drag = async x => {
      const box = await resize.boundingBox();
      await page.mouse.move(box.x + box.width / 2, 400);
      await page.mouse.down(); await page.mouse.move(x, 400, { steps: 10 }); await page.mouse.up();
    };
    await drag(580);
    assert.ok((await dialog.boundingBox()).width >= 695, 'leftward drag widens panel');
    const width = (await dialog.boundingBox()).width;
    await page.getByRole('button', { name: '关闭', exact: true }).click(); await open();
    assert.equal((await dialog.boundingBox()).width, width);
    await page.getByRole('button', { name: '全屏', exact: true }).click();
    assert.equal((await dialog.boundingBox()).width, 1280);
    assert.equal(await resize.count(), 0);
    await page.getByRole('button', { name: '退出全屏', exact: true }).click();
    assert.equal((await dialog.boundingBox()).width, width);
    await drag(1275);
    assert.ok((await dialog.boundingBox()).width >= 320, 'minimum width');
    await resize.focus(); await page.keyboard.press('ArrowLeft');
    assert.ok((await dialog.boundingBox()).width > 320, 'keyboard resize');
    await drag(-100);
    assert.ok((await dialog.boundingBox()).x >= 0, 'cannot extend beyond viewport');
    await page.setViewportSize({ width: 800, height: 700 });
    assert.ok((await dialog.boundingBox()).width <= 800);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal((await dialog.boundingBox()).width, 390);
    assert.equal(await resize.isVisible(), false);
    assert.equal(await draft.inputValue(), 'unfinished conversation');
    console.log('PASS drag, keyboard, retained size, fullscreen, viewport bounds and mobile');
    generation = 'second';
    await page.getByRole('button', { name: '关闭', exact: true }).click(); await open();
    await page.waitForFunction(() => document.querySelector('iframe')?.contentDocument?.querySelector('textarea')?.value === '');
    assert.equal(frames, 2, 'changed vault generation creates a fresh iframe');
    assert.deepEqual(errors, []);
    console.log('PASS vault generation invalidates the retained conversation; no browser errors');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
