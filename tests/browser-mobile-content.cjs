const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('./playwright.cjs');

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ['tests/mobile-content.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router-boundary', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ resolveDir: process.cwd(), contents: `
        import { useSyncExternalStore } from 'react';
        const subscribe = cb => { window.addEventListener('popstate', cb); return () => window.removeEventListener('popstate', cb); };
        const router = { refresh() {}, replace(href) { history.replaceState(null, '', href); window.dispatchEvent(new PopStateEvent('popstate')); } };
        export const usePathname = () => location.pathname; export const useRouter = () => router;
        export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));
      ` }));
    } }],
  });
  const css = await require('./taskbook/browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;padding:16px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [320, 390, 768, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const goals = Array.from({ length: 20 }, (_, i) => ({ rel: `g${i}`, title: `Goal ${i}`, year: 2026, status: 'active', mode: 'direction', progress: { value: 0, current: 0, target: 0 } }));
      await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/api/goals') return route.fulfill({ json: { goals } });
        if (url.pathname.startsWith('/api/goals/Goal')) return route.fulfill({ json: { goal: { ...goals[0], body: '' }, monthly: [], contributions: [], planItems: [] } });
        if (url.pathname === '/api/taskbook') return route.fulfill({ json: { document: { version: 1, plans: [], order: { categories: [], goals: {} }, receipts: {} }, etag: 'v1', appleSynced: [], appleEvents: [] } });
        if (url.pathname === '/api/diary') return route.fulfill({ json: { items: Array.from({ length: 17 }, (_, i) => ({ date: `2026-09-${String(17 - i).padStart(2, '0')}`, excerpt: 'Saved diary' })) } });
        if (url.pathname === '/api/review/history') return route.fulfill({ json: { items: [] } });
        if (url.pathname === '/api/notes') return route.fulfill({ json: { date: url.searchParams.get('date'), notes: 'Visible diary content' } });
        if (url.pathname === '/api/diary/template') return route.fulfill({ json: { content: '' } });
        return route.fulfill({ json: { habits: [], rows: [], events: [], quantities: [], entries: [], series: [], nextOffset: null } });
      });
      const origin = `http://127.0.0.1:${server.address().port}`;
      await page.goto(`${origin}/taskbook?date=2026-09-17`);
      await page.getByTitle('Goal 0', { exact: true }).waitFor({ state: 'attached' });
      const rail = page.getByRole('complementary', { name: '目标与冒险池' });
      assert.equal(await rail.isVisible(), width >= 768, 'goal navigation must start collapsed on mobile');
      assert.ok((await page.getByRole('navigation', { name: '执行范围' }).boundingBox()).y < 260, 'execution controls belong in the first viewport');
      if (width < 768) {
        const toggle = page.getByRole('button', { name: /目标与冒险池/ });
        await toggle.click();
        assert.equal(await rail.isVisible(), true);
        assert.ok((await rail.boundingBox()).height <= 480, 'expanded navigation has bounded height');
        await rail.getByTitle('Goal 0', { exact: true }).click();
        await page.getByRole('heading', { name: /Goal 0/ }).waitFor();
        assert.equal(await rail.isVisible(), false);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
        await page.getByRole('button', { name: '去冒险池看看', exact: true }).click();
        assert.equal(await rail.isVisible(), true, 'pool shortcut opens the mobile navigation');
        assert.equal(await rail.getByLabel('丢个想法进池').isVisible(), true);
      }
      await page.goto(`${origin}/timeline`);
      await page.getByText('Visible diary content', { exact: true }).waitFor();
      const archive = page.getByRole('complementary', { name: '历史存档' });
      assert.equal(await archive.isVisible(), width >= 768, 'history must not push the diary below the first viewport');
      assert.ok((await page.getByText('Visible diary content', { exact: true }).boundingBox()).y < 500);
      if (width < 768) {
        const toggle = page.getByRole('button', { name: /历史存档/ });
        await toggle.click();
        assert.ok((await archive.boundingBox()).height <= 480, 'long history scrolls within the expanded panel');
        await archive.getByRole('button', { name: /2026-09-16/ }).click();
        assert.equal(await archive.isVisible(), false);
        assert.match(await toggle.innerText(), /2026.09.16/);
        await page.getByRole('button', { name: '编辑', exact: true }).click();
        await page.locator('.cm-content').fill('Unsaved diary');
        await toggle.click();
        page.once('dialog', dialog => dialog.dismiss());
        await archive.getByRole('button', { name: /2026-09-15/ }).click();
        assert.equal(await archive.isVisible(), true, 'cancelled navigation keeps the archive open');
        assert.match(await page.locator('.cm-content').innerText(), /Unsaved diary/);
        await toggle.click();
        assert.match(await page.locator('.cm-content').innerText(), /Unsaved diary/, 'folding navigation preserves editor state');
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal overflow');
      assert.deepEqual(errors, []);
      console.log(`content-first navigation passed at ${width}px`);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
