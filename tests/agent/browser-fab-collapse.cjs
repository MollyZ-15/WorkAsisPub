const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  // 同 browser-floating-window:纯页面夹具,给 ChatFab 桩掉 next/navigation。
  const bundle = await esbuild.build({ entryPoints: ['tests/agent/browser-fab-collapse.tsx'], bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'router-boundary', setup(build) {
    build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
    build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} }); export const useSearchParams = () => new URLSearchParams(location.search);' }));
  } }] });
  const css = await require('postcss')([require('@tailwindcss/postcss')()]).process('@import "tailwindcss" source(none); @source "../../components";', { from: 'tests/agent/browser.css' });
  let starts = 0;
  const server = http.createServer((req, res) => {
    const json = body => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    if (req.url === '/api/ai/config') return json({ enabled: true, ready: true, aiSetup: { ready: true, root: '/test', generation: 'g1' }, proxyOrigin: `http://127.0.0.1:${server.address().port}/frame` });
    if (req.url === '/api/ai/start') { starts++; return json({ ok: true }); }
    res.setHeader('content-type', 'text/html');
    if (req.url === '/frame') return res.end('<p>frame</p>');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const fab = page.getByRole('button', { name: '打开 AI', exact: true });
    await fab.waitFor();

    // 常驻小圆点:渲染即小,不会遮挡内容。
    const dot = await fab.boundingBox();
    assert.ok(dot.width <= 32 && dot.height <= 32, `fab is always a small dot, got ${dot.width}x${dot.height}`);

    // 空闲后也不会变大。
    await page.waitForTimeout(5000);
    const afterIdle = await fab.boundingBox();
    assert.ok(afterIdle.width <= 32 && afterIdle.height <= 32, `fab stays small when idle, got ${afterIdle.width}x${afterIdle.height}`);
    console.log('PASS fab is a permanent small dot');

    // hover 不展开,尺寸不变。
    await fab.hover();
    await page.waitForTimeout(500);
    const hovered = await fab.boundingBox();
    assert.ok(hovered.width <= 32 && hovered.height <= 32, `hover does not expand the fab, got ${hovered.width}x${hovered.height}`);
    console.log('PASS hover keeps the dot small');

    // 点击小圆点直接开面板。
    await fab.click();
    assert.equal(starts, 1, 'clicking the dot starts AI');
    await page.getByRole('dialog').waitFor();
    console.log('PASS dot opens the panel in one tap');

    assert.deepEqual(errors, []);
    console.log('PASS no page errors');
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
