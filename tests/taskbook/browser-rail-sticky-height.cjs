// Goal lists grow with the page; the independently scrolling adventure pool stays sticky.
const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const result = await esbuild.build({
    entryPoints: ['tests/taskbook/browser-rail.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router-boundary', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() { window.refreshes = (window.refreshes || 0) + 1; }, replace(href) { history.replaceState(null, '', href); window.destination = href; } }); export const useSearchParams = () => new URLSearchParams(location.search);` }));
    } }],
  });
  const css = await require('postcss')([require('@tailwindcss/postcss')()]).process('@import "tailwindcss" source(none); @source "../../components";', { from: 'tests/taskbook/browser.css' });
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(result.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    // 必须带 doctype:quirks 模式下 documentElement.clientHeight 是文档高度而非视口,
    // useViewportFitHeight 的 `视口 − 页头` 公式会整个失真, 测不到真实行为。
    res.end('<!DOCTYPE html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>:root{--card:white;--foreground:#222;--border:#ddd;--muted:#eee;--primary:#7658ba;--muted-foreground:#666}body{margin:0;padding:16px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));

    const goals = Array.from({ length: 36 }, (_, i) => ({
      rel: `Personal/Goals/2026/G${i}.md`, title: `目标${i}`, year: 2026, status: 'active',
      category: `分类${i % 3}`, priority: 0,
      metric: { source: 'manual', target: 100 }, manualProgress: i * 5,
      progress: { value: i / 20, current: i * 5, target: 100 },
    }));
    const pool = Array.from({ length: 24 }, (_, i) => ({ id: `p${i}`, title: `冒险${i}`, notes: '', goal: null, parentId: null, state: 'todo', schedule: { precision: 'none' }, inPool: true }));
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/taskbook') {
        return route.fulfill({ json: { document: { version: 1, plans: pool, order: { categories: [], goals: {} }, receipts: {} }, etag: 'v0', appleSynced: [], appleEvents: [] } });
      }
      if (path === '/api/goals') return route.fulfill({ json: { goals } });
      return route.fulfill({ json: { habits: [], rows: [], events: [], collections: [] } });
    });
    await page.goto(origin + '/?rail=goals');

    const rail = page.getByRole('complementary');
    const goalList = rail.getByRole('region', { name: '目标列表' });
    await goalList.locator('details').last().waitFor();
    const dimensions = await goalList.evaluate(el => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, overflow: getComputedStyle(el).overflowY }));
    assert.ok(dimensions.clientHeight > 900, 'the full goals list can exceed the viewport');
    assert.equal(dimensions.scrollHeight, dimensions.clientHeight);
    assert.equal(dimensions.overflow, 'visible');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    assert.ok(await page.evaluate(() => window.scrollY > 0));
    assert.ok(await goalList.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    await page.goto(origin + '/?rail=pool');
    const poolList = rail.getByRole('region', { name: '冒险池列表' });
    await poolList.waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector('aside[aria-label="目标与冒险池"]');
      return el && el.style.getPropertyValue('--rail-h') !== '';
    });
    const twoFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await twoFrames();

    const baseline = await rail.evaluate(el => el.offsetHeight);
    assert.ok(baseline > 400, `基线 rail 高度应远超 240px 下限, 实测 ${baseline}`);
    assert.ok(await poolList.evaluate(el => el.scrollHeight > el.clientHeight), 'the adventure pool still scrolls independently');

    // 右侧主栏内容把网格行撑长(用占位块模拟目标详情渲染出的长「全部任务」),
    // 吸顶包裹才有滑动空间, 页面也变得可滚。占位块必须进主栏——塞进 body 尾部
    // 只是拉长了网格之外的空间, 包裹没有滑动房间, 复现不了吸顶。
    const growMain = px => page.evaluate(height => {
      const spacer = document.createElement('div');
      spacer.style.height = height + 'px';
      document.querySelector('#root [aria-label="任务安排"]').appendChild(spacer);
    }, px);
    await growMain(3000);
    await twoFrames();

    // Scroll beyond the sticky threshold without reaching the end of the grid.
    await page.evaluate(() => window.scrollTo(0, 400));
    await twoFrames();
    const railTop = await rail.evaluate(el => el.getBoundingClientRect().top);
    assert.equal(railTop, 24, 'rail 应当吸顶在 top-6');

    // 吸顶状态下再有内容变化(加载完成的详情/提示条收起等), 触发 ResizeObserver 重算。
    await growMain(1000);
    await twoFrames();

    const stuck = await rail.evaluate(el => el.offsetHeight);
    assert.equal(stuck, baseline, `吸顶状态下的重算不应改变 rail 高度(基线 ${baseline}, 实测 ${stuck})`);

    // 滚回顶部后也不应保持塌陷。
    await page.evaluate(() => window.scrollTo(0, 0));
    await twoFrames();
    const backAtTop = await rail.evaluate(el => el.offsetHeight);
    assert.equal(backAtTop, baseline, `滚回顶部后 rail 高度应恢复/保持基线(基线 ${baseline}, 实测 ${backAtTop})`);

    assert.deepEqual(errors, []);
    console.log('browser-rail-sticky-height: ok');
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
