// 改期交互的浏览器验证:菜单「推到明天」「改期…」迷你日历、编辑弹窗日历排期。
// API 全是假的——fixture 把写盘命令记到 window.writes,不碰真实 vault。
//   node tests/taskbook/browser-reschedule.cjs
const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const result = await esbuild.build({
    entryPoints: ['tests/taskbook/browser-reschedule.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router-boundary', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {}, replace() {} }); export const useSearchParams = () => new URLSearchParams(location.search);` }));
    } }],
  });
  const css = await require('./browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/bundle.js')) return res.end(result.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });

  // dayjs 与页面保持一致:「明天」由浏览器时钟决定。
  const dayjs = require('dayjs');
  const tomorrow = dayjs().add(1, 'day').format('YYYY-MM-DD');

  async function newPage(width) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true, isMobile: width === 390 });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    return { page, errors };
  }
  const openMenu = page => page.getByRole('button', { name: '更多操作' }).click();
  const writes = page => page.evaluate(() => window.writes);
  const schedules = async page => (await writes(page)).map(w => w.changes[0].schedule);

  try {
    for (const width of [390, 1280]) {
      // ── 菜单:推到明天 ─────────────────────────────
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=day`);
        await openMenu(page);
        await page.getByRole('button', { name: '编辑', exact: true }).waitFor();
        await page.getByRole('button', { name: '改期…' }).waitFor();
        assert.equal(await page.getByRole('button', { name: '编辑 / 改期' }).count(), 0);
        await page.getByRole('button', { name: '推到明天' }).click();
        // 成功后菜单关闭。
        await page.getByRole('button', { name: '推到明天' }).waitFor({ state: 'detached' });
        assert.deepEqual(await schedules(page), [{ precision: 'day', start: tomorrow, end: tomorrow }]);
        assert.deepEqual(errors, []);
        await page.close();
      }
      // 跨天区间平移保跨度(15–17 → 明天–明天+2)。
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=range`);
        await openMenu(page);
        await page.getByRole('button', { name: '推到明天' }).click();
        assert.deepEqual(await schedules(page), [{ precision: 'day', start: tomorrow, end: dayjs(tomorrow).add(2, 'day').format('YYYY-MM-DD') }]);
        assert.deepEqual(errors, []);
        await page.close();
      }
      // 已开始于明天的计划不显示「推到明天」。
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=tomorrow`);
        await openMenu(page);
        assert.equal(await page.getByRole('button', { name: '推到明天' }).count(), 0);
        await page.getByRole('button', { name: '改期…' }).waitFor();
        assert.deepEqual(errors, []);
        await page.close();
      }
      // 月精度:两个入口都没有;未排期:只有「改期…」。
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=month`);
        await openMenu(page);
        assert.equal(await page.getByRole('button', { name: '推到明天' }).count(), 0);
        assert.equal(await page.getByRole('button', { name: '改期…' }).count(), 0);
        await page.keyboard.press('Escape');
        await page.goto(`${origin}/?fixture=none`);
        await openMenu(page);
        assert.equal(await page.getByRole('button', { name: '推到明天' }).count(), 0);
        await page.getByRole('button', { name: '改期…' }).waitFor();
        assert.deepEqual(errors, []);
        await page.close();
      }
      // ── 迷你日历点选(乐观提交,弹层保持打开)─────────
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=day`);
        await openMenu(page);
        await page.getByRole('button', { name: '改期…' }).click();
        // 打开定位到当前排期月,当前区间高亮。
        await page.getByText('2026年9月').waitFor();
        assert.equal(await page.getByRole('button', { name: '2026-09-15', exact: true }).getAttribute('aria-pressed'), 'true');
        // 点单日 → 立即落盘,弹层不关,提示变化。
        await page.getByRole('button', { name: '2026-09-20', exact: true }).click();
        await page.getByText('已改到 2026-09-20 · 再点一天可拉成区间').waitFor();
        // 再点更晚的一天 → 区间;再点 → 重新锚定单日;点更早的 → 自动互换。
        await page.getByRole('button', { name: '2026-09-25', exact: true }).click();
        await page.getByText('已改到 2026-09-20–2026-09-25').waitFor();
        await page.getByRole('button', { name: '2026-09-18', exact: true }).click();
        await page.getByText('已改到 2026-09-18 · 再点一天可拉成区间').waitFor();
        await page.getByRole('button', { name: '2026-09-12', exact: true }).click();
        await page.getByText('已改到 2026-09-12–2026-09-18').waitFor();
        assert.deepEqual(await schedules(page), [
          { precision: 'day', start: '2026-09-20', end: '2026-09-20' },
          { precision: 'day', start: '2026-09-20', end: '2026-09-25' },
          { precision: 'day', start: '2026-09-18', end: '2026-09-18' },
          { precision: 'day', start: '2026-09-12', end: '2026-09-18' },
        ]);
        // Esc 关闭,不再写盘。
        await page.keyboard.press('Escape');
        await page.getByText('已改到', { exact: false }).waitFor({ state: 'detached' });
        assert.equal((await writes(page)).length, 4);
        assert.deepEqual(errors, []);
        await page.close();
      }
      // 日历快捷项「明天」:整区间平移。
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=range`);
        await openMenu(page);
        await page.getByRole('button', { name: '改期…' }).click();
        await page.getByRole('button', { name: '明天', exact: true }).click();
        assert.deepEqual(await schedules(page), [{ precision: 'day', start: tomorrow, end: dayjs(tomorrow).add(2, 'day').format('YYYY-MM-DD') }]);
        assert.deepEqual(errors, []);
        await page.close();
      }
      // 未排期任务:日历无高亮,点日期即安排为单日。
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=none`);
        await openMenu(page);
        await page.getByRole('button', { name: '改期…' }).click();
        await page.getByText('点选日期即改期').waitFor();
        assert.equal(await page.locator('[aria-pressed="true"]').count(), 0);
        await page.getByRole('button', { name: '明天', exact: true }).click();
        assert.deepEqual(await schedules(page), [{ precision: 'day', start: tomorrow, end: tomorrow }]);
        assert.deepEqual(errors, []);
        await page.close();
      }
      // ── 编辑弹窗:日历排期 ─────────────────────────
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=dialog`);
        // 日精度:日历替换开始/结束输入,预填当前排期。
        await page.getByText('排期（可选）').waitFor();
        assert.equal(await page.locator('input[type="date"]').count(), 0);
        await page.getByRole('button', { name: '2026-09-18', exact: true }).click();
        await page.getByRole('button', { name: '2026-09-20', exact: true }).click();
        await page.getByRole('button', { name: '保存任务' }).click();
        assert.deepEqual((await page.evaluate(() => window.saved))[0].schedule, { precision: 'day', start: '2026-09-18', end: '2026-09-20' });
        assert.deepEqual(errors, []);
        await page.close();
      }
      // 弹窗清除日期 → 未排期。
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=dialog`);
        await page.getByRole('button', { name: '清除日期' }).click();
        await page.getByRole('button', { name: '保存任务' }).click();
        assert.deepEqual((await page.evaluate(() => window.saved))[0].schedule, { precision: 'none' });
        assert.deepEqual(errors, []);
        await page.close();
      }
      // 月精度弹窗:保留月份输入,不出现日历。
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=dialog-month`);
        assert.equal(await page.locator('input[type="month"]').count(), 2);
        assert.equal(await page.locator('button[aria-label="上个月"]').count(), 0);
        assert.deepEqual(errors, []);
        await page.close();
      }
      // ── 推到今天(逾期任务)─────────────────────
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=overduerange`);
        await openMenu(page);
        // 逾期任务同时可见「推到明天」与「推到今天」。
        await page.getByRole('button', { name: '推到明天' }).waitFor();
        await page.getByRole('button', { name: '推到今天' }).click();
        const today = dayjs().format('YYYY-MM-DD');
        assert.deepEqual(await schedules(page), [{ precision: 'day', start: today, end: dayjs(today).add(2, 'day').format('YYYY-MM-DD') }]);
        await openMenu(page);
        await page.getByRole('button', { name: '改期…' }).click();
        await page.getByRole('button', { name: '今天', exact: true }).click();
        assert.deepEqual((await schedules(page))[1], { precision: 'day', start: today, end: dayjs(today).add(2, 'day').format('YYYY-MM-DD') });
        assert.deepEqual(errors, []);
        await page.close();
      }
      // 未逾期任务不显示「推到今天」。(fixture 'day' 是 2026-09 的固定日期,
      // 相对运行当天早已逾期——「未逾期」得用明天。)
      {
        const { page, errors } = await newPage(width);
        await page.goto(`${origin}/?fixture=tomorrow`);
        await openMenu(page);
        assert.equal(await page.getByRole('button', { name: '推到今天' }).count(), 0);
        assert.deepEqual(errors, []);
        await page.close();
      }
      // ── 仪表盘今日计划卡片:点 ... 只开菜单,不穿透开编辑弹窗 ──
      // (回归:整行 onClick 的排除名单曾漏掉 summary 的 [role='button'])
      {
        const { page, errors } = await newPage(width);
        const writes = [];
        const plans = [
          { id: 't1', title: '今天的事', notes: '', goal: null, parentId: null, state: 'todo', schedule: { precision: 'day', start: dayjs().format('YYYY-MM-DD'), end: dayjs().format('YYYY-MM-DD') } },
          { id: 'o1', title: '逾期的事', notes: '', goal: null, parentId: null, state: 'todo', schedule: { precision: 'day', start: dayjs().subtract(1, 'day').format('YYYY-MM-DD'), end: dayjs().subtract(1, 'day').format('YYYY-MM-DD') } },
        ];
        await page.route('**/api/**', route => {
          const req = route.request(); const path = new URL(req.url()).pathname;
          if (req.method() === 'POST' && path === '/api/taskbook') writes.push(req.postDataJSON());
          if (path === '/api/taskbook') return route.fulfill({ json: { document: { version: 1, plans, order: { categories: [], goals: {} }, receipts: {} }, etag: `v${writes.length}`, appleSynced: [], appleEvents: [] } });
          if (path === '/api/goals') return route.fulfill({ json: { goals: [] } });
          return route.fulfill({ json: {} });
        });
        await page.goto(`${origin}/?fixture=card`);
        const more = page.getByRole('button', { name: '更多操作', exact: true });
        await more.first().waitFor();
        // 今日行:点 ... 只开菜单
        await more.first().click();
        await page.getByRole('button', { name: '推到明天' }).waitFor();
        assert.equal(await page.locator('dialog[open]').count(), 0, '点击 ... 不得打开编辑弹窗');
        await page.keyboard.press('Escape');
        // 逾期行(「之前没做的」):菜单有「推到今天」
        await more.nth(1).click();
        await page.getByRole('button', { name: '推到今天' }).click();
        const today = dayjs().format('YYYY-MM-DD');
        assert.deepEqual(writes.at(-1).command, { kind: 'schedule', changes: [{ id: 'o1', schedule: { precision: 'day', start: today, end: today } }] });
        assert.deepEqual(errors, []);
        await page.close();
      }
    }
    console.log('browser-reschedule: all assertions passed (390px + 1280px)');
  } finally {
    await browser.close();
    server.close();
  }
})().catch(err => { console.error(err); process.exit(1); });
