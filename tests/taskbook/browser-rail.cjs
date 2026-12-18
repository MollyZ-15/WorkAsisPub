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
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>:root{--card:white;--foreground:#222;--border:#ddd;--muted:#eee;--primary:#7658ba;--muted-foreground:#666}body{margin:0;padding:16px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true, isMobile: width === 390 });
      page.setDefaultTimeout(10000);
      const errors = []; page.on('pageerror', e => errors.push(e.message));

      const longTitle = 'Long pool title '.repeat(35), longNotes = 'Full notes line\n'.repeat(25);
      let plans = Array.from({ length: 24 }, (_, i) => ({ id: 'pool-' + i, title: i === 23 ? longTitle : 'Pool ' + i, notes: i === 23 ? longNotes : '', goal: null, parentId: null, state: 'todo', inPool: true, schedule: { precision: 'none' } }));
      let goals = [], order = { categories: [], goals: {} };
      const writes = [];
      await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/api/taskbook') {
          if (route.request().method() === 'POST') {
            const body = route.request().postDataJSON(); writes.push(body);
            if (body.command.kind === 'order') order = body.command.order;
          }
          return route.fulfill({ json: { document: { version: 1, plans, order, receipts: {} }, etag: 'v' + writes.length, appleSynced: [], appleEvents: [] } });
        }
        if (path === '/api/goals') return route.fulfill({ json: { goals } });
        return route.fulfill({ json: { habits: [], rows: [], events: [], collections: [] } });
      });
      await page.goto(origin + '/?rail=pool');
      // 窄屏目标导轨收在「目标与冒险池」开关后面(#taskbook-goal-navigation 带 hidden md:block),
      // md 及以上常显;两种宽度都要能量到同一套几何。
      const openRail = async () => { if (width < 768) await page.getByRole('button', { name: '目标与冒险池' }).click(); };
      await openRail();
      const rail = page.getByRole('complementary');
      const poolList = rail.getByRole('region', { name: '冒险池列表' });
      await poolList.waitFor();
      const controls = [rail.getByLabel('丢个想法进池'), rail.getByRole('navigation'), rail.getByRole('button', { name: '🎲 抽一个' })];
      const tops = await Promise.all(controls.map(async el => (await el.boundingBox()).y));
      assert.ok(await poolList.evaluate(el => el.scrollHeight > el.clientHeight && el.clientHeight > 100));
      await poolList.evaluate(el => { el.scrollTop = el.scrollHeight; });
      assert.deepEqual(await Promise.all(controls.map(async el => (await el.boundingBox()).y)), tops);
      assert.ok((await rail.boundingBox()).height <= 852);
      assert.ok(await poolList.locator('p').filter({ hasText: longTitle }).evaluate(el => el.clientHeight < el.scrollHeight));
      const more = poolList.getByRole('button', { name: '更多操作', exact: true }).last();
      await more.scrollIntoViewIfNeeded();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      // scrollIntoViewIfNeeded 引起的滚动,其 scroll 事件要下一帧才派发;等它派发完再点,
      // 免得夹具自己的滚动混进菜单「滚走了就关」的判断里。被测的那次滚动(点击为焦点行补的)
      // 不在等待范围内——它同步发生,菜单必须顶得住。
      await page.evaluate(() => new Promise(resolve => {
        let timer = setTimeout(resolve, 400);
        const onScroll = () => { clearTimeout(timer); timer = setTimeout(() => { window.removeEventListener('scroll', onScroll, true); resolve(); }, 120); };
        window.addEventListener('scroll', onScroll, true);
      }));
      await more.click();
      assert.equal(await more.getAttribute('aria-expanded'), 'true');
      for (const name of ['领取', '编辑', '删除计划']) {
        assert.ok(await page.getByRole('button', { name, exact: true }).evaluate(el => {
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }));
      }
      await page.getByRole('button', { name: '编辑', exact: true }).click();
      const dialog = page.getByRole('dialog');
      assert.equal(await dialog.getByLabel('任务名称', { exact: true }).inputValue(), longTitle);
      assert.equal(await dialog.locator('textarea').inputValue(), longNotes);
      await page.keyboard.press('Escape');
      goals = ['Alpha', 'Beta', 'Gamma', ...Array.from({length: 14}, (_, i) => `Group ${i}`), ''].map((category, i) => ({ rel: `goal-${i}`, title: `Goal ${i}`, category, year: 2026, status: 'active', progress: { value: 0 } }));
      order = { categories: goals.map(g => g.category).filter(Boolean), goals: {} };
      await page.goto(`${origin}/?fixture=workspace`);
      const summary = name => page.locator('summary').filter({ hasText: new RegExp(`^${name}$`) });
      await openRail();
      await summary('Alpha').waitFor();
      assert.ok((await summary('Alpha').boundingBox()).height <= 36);
      const stationaryWrites = writes.length;
      const stationary = await summary('Alpha').boundingBox();
      await page.mouse.move(stationary.x + 40, stationary.y + 16);
      await page.mouse.down(); await page.waitForTimeout(650); await page.mouse.up();
      await page.waitForTimeout(300);
      assert.equal(writes.length, stationaryWrites, 'stationary hold must not reorder');
      const dragCategory = async (hold, cancel = false) => {
        const a = await summary('Alpha').boundingBox(), b = await summary('Gamma').boundingBox();
        const x = a.x + 40, y = a.y + a.height / 2, end = b.y + b.height;
        if (width === 390) {
          const cdp = await page.context().newCDPSession(page);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{x, y}] });
          await page.waitForTimeout(hold ? 600 : 30);
          for (let i = 1; i <= 8; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{x, y: y + (end-y)*i/8}] });
            await page.waitForTimeout(30);
          }
          await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
          await cdp.detach();
        } else {
          await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(600);
          await page.mouse.move(x, end, { steps: 8 }); await page.mouse.up();
        }
      };
      if (width === 390) {
        const before = writes.length;
        await dragCategory(false); await page.waitForTimeout(650);
        assert.equal(writes.length, before, 'scroll before hold must cancel reorder');
        await page.goto(`${origin}/?fixture=workspace`); await openRail(); await summary('Alpha').waitFor();
        await dragCategory(true, true); assert.equal(writes.length, before, 'cancel does not save');
      }
      await page.goto(`${origin}/?fixture=workspace`); await openRail(); await summary('Alpha').waitFor();
      await dragCategory(true);
      await page.waitForFunction(() => document.querySelector('summary')?.textContent === 'Beta');
      assert.deepEqual(order.categories.slice(0, 3), ['Beta', 'Gamma', 'Alpha']);
      assert.equal(await page.getByRole('button', { name: 'Goal 0 上移' }).count(), 0);
      assert.equal(await summary('Alpha').evaluate(el => el.parentElement.open), true, 'release must not collapse');
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('summary')?.textContent === 'Alpha');
      assert.deepEqual(order.categories.slice(0, 3), ['Alpha', 'Beta', 'Gamma']);
      await dragCategory(true);
      await page.waitForFunction(() => document.querySelector('summary')?.textContent === 'Beta');
      await page.goto(`${origin}/?fixture=workspace`); await openRail(); await summary('Beta').waitFor();
      assert.equal(await page.locator('summary').first().textContent(), 'Beta');
      assert.equal(await page.locator('summary').last().textContent(), '未分类');
      await summary('Beta').click();
      assert.equal(await summary('Beta').evaluate(el => el.parentElement.open), false, 'ordinary tap toggles');
      if (width === 390) {
        const before = writes.length;
        await summary('Alpha').scrollIntoViewIfNeeded();
        const a = await summary('Alpha').boundingBox();
        const beforeScroll = await page.evaluate(() => window.scrollY);
        const bottom = await page.evaluate(() => innerHeight - 10);
        const cdp = await page.context().newCDPSession(page);
        const x = a.x + 40, y = a.y + a.height / 2;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{x, y}] });
        await page.waitForTimeout(600);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{x, y: bottom}] });
        await page.waitForTimeout(500);
        assert.ok(await page.evaluate(start => window.scrollY > start, beforeScroll), 'a held drag auto-scrolls the page');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        assert.equal(writes.length, before);
        await cdp.detach();
      } else {
        await summary('Beta').dragTo(summary('Gamma'));
        await page.waitForFunction(() => document.querySelector('summary')?.textContent === 'Gamma');
        assert.deepEqual(order.categories.slice(0, 3), ['Gamma', 'Beta', 'Alpha'], 'native desktop dragging remains supported');
      }
      assert.deepEqual(errors, []);
      await page.close(); console.log(`browser-rail: ${width}px passed`);
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exit(1); });
