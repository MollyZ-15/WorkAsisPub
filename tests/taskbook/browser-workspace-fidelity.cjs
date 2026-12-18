const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ['tests/taskbook/browser-actions.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ resolveDir: process.cwd(), contents: `
        import { useSyncExternalStore } from 'react';
        const subscribe = cb => { window.addEventListener('popstate', cb); return () => window.removeEventListener('popstate', cb); };
        const router = { refresh() {}, replace(href) { history.replaceState(null, '', href); window.dispatchEvent(new PopStateEvent('popstate')); } };
        export const usePathname = () => location.pathname; export const useRouter = () => router;
        export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));
      ` }));
    } }],
  });
  const css = await require('./browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;padding:14px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [320, 390, 768, 1100, 1101, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      const goal = { rel: 'Personal/Goals/2026/Read.md', title: 'Read', iconTint: '#eef2ff:#123456', year: 2026, status: 'active', taskbookGoalId: 'goal-id', metric: { source: 'quantity:q_pages001', target: 100 }, progress: { current: 5, target: 100, value: .05 } };
      let plans = [{ id: 'p', title: 'Read pages', notes: 'Private note', goal: { rel: goal.rel, id: 'goal-id' }, parentId: null, state: 'todo', amount: 5, contribution: { source: 'quantity:q_pages001' }, schedule: { precision: 'day', start: '2026-09-16', end: '2026-09-16' } }];
      await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/api/taskbook') {
          if (route.request().method() === 'POST') { const { command } = route.request().postDataJSON(); if (command.kind === 'edit') plans = plans.map(p => ({ ...p, ...command.patch })); }
          return route.fulfill({ json: { document: { version: 1, plans, order: { categories: [], goals: {} }, receipts: {} }, etag: 'v1' } });
        }
        if (path === '/api/goals') return route.fulfill({ json: { goals: [goal] } });
        if (path === '/api/goals/Read') return route.fulfill({ json: { goal: { ...goal, body: '' }, monthly: [], contributions: [], planItems: [] } });
        if (path === '/api/quantities/definitions') return route.fulfill({ json: { quantities: [{ id: 'q_pages001', name: 'Pages', unit: 'pages' }] } });
        return route.fulfill({ json: { habits: [], entries: [], series: [], quantities: [], events: [], collections: [] } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace&goal=${encodeURIComponent(goal.rel)}&exec=month&date=2026-09-16&month=2026-09`);
      // 目标页的逾期折叠区也会列出这个计划,所以要限定在任务树里,别撞上 strict mode。
      const row = page.getByRole('list', { name: '完整目标任务树' }).locator('[data-plan-id="p"]');
      await row.getByLabel('Read pages 数量', { exact: true }).waitFor();
      const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
      const expectedPrimary = await page.evaluate(color => { const el = document.createElement('span'); el.style.color = color; document.body.append(el); const result = getComputedStyle(el).color; el.remove(); return result; }, primary);
      assert.equal(await page.getByText('5 / 100 pages', { exact: false }).evaluate(el => getComputedStyle(el).color), expectedPrimary);
       const progress = page.getByRole('progressbar', { name: '目标进度', exact: true });
       const overview = progress.locator('xpath=ancestor::section[1]');
       const title = await overview.getByRole('heading', { level: 2 }).boundingBox();
       const dates = await overview.getByText('2026-01-01 / 2026-12-31', { exact: false }).boundingBox();
       const stats = await overview.getByText('5 / 100 pages', { exact: false }).boundingBox();
       const bar = await progress.boundingBox();
       assert.ok(dates.y >= title.y + title.height, 'dates and status occupy a separate row below title');
       assert.ok(stats.y >= dates.y + dates.height, 'compact statistics follow dates');
       assert.ok(stats.height <= 24, 'statistics remain a compact single line');
       assert.ok(bar.y >= stats.y + stats.height, 'progress follows statistics');
       assert.ok((await page.getByRole('region', { name: '全部任务', exact: true }).boundingBox()).y >= (await overview.boundingBox()).y + (await overview.boundingBox()).height, 'tasks retain a separate card below overview');
      assert.equal(await progress.getAttribute('aria-valuenow'), '5');
      assert.equal(await progress.locator('div').evaluate(el => getComputedStyle(el).backgroundColor), expectedPrimary);
      for (const text of ['完整目标总览', '不按日期筛选', '子任务不重复计量', '旧目标保留原计量口径']) assert.equal(await page.getByText(text, { exact: false }).count(), 0);
      const tag = page.locator('[data-goal-tag]').first();
      assert.equal(await tag.evaluate(el => getComputedStyle(el).color), 'rgb(18, 52, 86)');
      assert.equal(await tag.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(238, 242, 255)');
      assert.equal(await row.locator('input[type="number"]').count(), 0);
      assert.equal(await row.getByLabel('Read pages 数量', { exact: true }).textContent(), '5 pages');
      // 任务备注现在直接以灰色小字显示在行里,两行截断。
      const note = row.getByText('Private note', { exact: true });
      assert.equal(await note.count(), 1);
      assert.equal(await note.evaluate(el => getComputedStyle(el).webkitLineClamp), '2');
      assert.equal(await note.evaluate(el => getComputedStyle(el).color),
        await page.evaluate(() => { const el = document.createElement('span'); el.style.color = 'var(--muted-foreground)'; document.body.append(el); const color = getComputedStyle(el).color; el.remove(); return color; }));
      assert.equal(await row.getByRole('button', { name: '编辑 Read pages 日期', exact: true }).evaluate(el => getComputedStyle(el).borderWidth), '0px');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      // 侧栏在窄屏是 hidden 的(只有切换按钮带 aria-label),按无障碍名找 complementary 会落空,
      // 用 CSS 里真实存在的那个按钮来认这个栅格,和可见性无关。
      const grid = page.locator('.grid').filter({ has: page.locator('button[aria-label="目标与冒险池"]') }).first();
      const columns = await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns);
      if (width >= 768) assert.equal(columns.split(' ')[0], width <= 1100 ? '210px' : '280px');
      const menu = row.getByRole('button', { name: '更多操作', exact: true });
      await page.mouse.move(0, 0);
      assert.equal(await menu.evaluate(el => getComputedStyle(el).opacity), width >= 768 ? '0' : '1');
      await menu.focus();
      assert.equal(await menu.evaluate(el => getComputedStyle(el).opacity), '1');
      await menu.click();
      await page.getByRole('button', { name: '编辑', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '编辑', exact: true });
      await editor.getByLabel('任务数量', { exact: true }).fill('0');
      assert.equal(await editor.getByText('pages', { exact: true }).count(), 1);
      await editor.getByRole('button', { name: '保存任务', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      await row.getByText('0 pages', { exact: true }).waitFor();
      await page.getByRole('navigation', { name: '执行范围' }).getByRole('button', { name: '月', exact: true }).click();
      await page.getByRole('button', { name: '查看 2026-09-16 的安排', exact: true }).click();
      const sheet = page.locator('dialog[data-day-sheet]');
      await sheet.locator('[data-plan-id="p"]').getByRole('button', { name: '更多操作', exact: true }).click();
      const actions = sheet.getByRole('group', { name: 'Read pages 更多操作', exact: true });
      assert.equal(await actions.evaluate(el => getComputedStyle(el).position), 'static');
      assert.ok(await actions.evaluate(el => el.getBoundingClientRect().width <= 110));
      await page.keyboard.press('Escape');
       assert.equal(await sheet.isVisible(), true);
       if (process.env.TASKBOOK_SCREENSHOT_DIR && [390, 1440].includes(width)) {
         const fs = require('node:fs');
         const path = require('node:path');
         const directory = process.env.TASKBOOK_SCREENSHOT_DIR;
         assert.ok(fs.statSync(directory).isDirectory(), 'screenshot directory must already exist');
         const capture = async (target, name) => {
           const filename = path.join(directory, `taskbook-ui-${name}-${width}.png`);
           await target.screenshot({ path: filename, fullPage: true });
           console.log(`SCREENSHOT ${filename}`);
         };
         const style = locator => locator.evaluate(el => {
           const s = getComputedStyle(el), r = el.getBoundingClientRect();
           return Object.fromEntries(['backgroundColor', 'color', 'borderTopColor', 'borderTopWidth', 'borderRadius', 'fontSize', 'padding', 'gridTemplateColumns'].map(k => [k, s[k]]).concat([['width', r.width], ['height', r.height]]));
         });
         const current = { sheet: await style(sheet) };
         await capture(page, 'fixture-sheet');
         await sheet.getByLabel('关闭日期详情').click();
         await sheet.waitFor({ state: 'hidden' });
         const nav = page.getByRole('navigation', { name: '执行范围' });
         for (const [label, name] of [['日', 'day'], ['周', 'week'], ['月', 'month']]) {
           await nav.getByRole('button', { name: label, exact: true }).click();
           await page.getByRole('region', { name: name === 'day' ? '全局记录' : '周期摘要', exact: true }).waitFor({ state: 'attached' });
           if (name === 'month') {
             current.calendar = await style(page.getByRole('region', { name: '月历', exact: true }));
             current.summary = await style(page.getByRole('region', { name: '周期摘要', exact: true }));
           }
           await capture(page, `fixture-${name}`);
         }
         await nav.getByRole('button', { name: '新增', exact: true }).click();
         const creator = page.getByRole('dialog', { name: '新增', exact: true });
         current.dialog = await style(creator);
         const save = creator.getByRole('button', { name: '创建任务', exact: true });
         assert.ok((await save.boundingBox()).y > (await creator.getByLabel('任务名称', { exact: true }).boundingBox()).y, 'save is below the task fields');
         assert.equal(await creator.locator('details').first().getAttribute('open'), null);
         await capture(page, 'fixture-dialog');
         const reference = await browser.newPage({ viewport: { width, height: 900 } });
         await reference.goto(require('node:url').pathToFileURL(path.resolve('docs/mockups/taskbook-minimal-refresh.html')).href);
         const approved = {};
         for (const name of ['day', 'week', 'month']) {
           await reference.locator(`[data-view="${name}"]`).click();
           await capture(reference, `reference-${name}`);
         }
         approved.calendar = await style(reference.locator('.calendar-scroll').first());
         approved.summary = await style(reference.locator('.calendar-summary').first());
         await reference.locator('#add-task').click();
         approved.dialog = await style(reference.locator('#task-dialog'));
         await capture(reference, 'reference-dialog');
         await reference.locator('#task-dialog [data-close]').first().click();
         await reference.locator('.month-grid .cell-date').first().click();
         await reference.locator('#day-sheet').waitFor();
         approved.sheet = await style(reference.locator('#day-sheet'));
         await capture(reference, 'reference-sheet');
         for (const surface of ['calendar', 'summary', 'dialog', 'sheet']) {
           for (const property of ['backgroundColor', 'borderTopColor', 'borderTopWidth', 'borderRadius']) {
             assert.equal(current[surface][property], approved[surface][property], `${surface} ${property}`);
           }
         }
         console.log(`STYLE COMPARISON ${width}px ${JSON.stringify({ current, reference: approved })}`);
         await reference.close();
       }
        goal.mode = 'direction';
        goal.progress = { current: 5, target: 0, value: 0 };
        await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace&goal=${encodeURIComponent(goal.rel)}&exec=month&date=2026-09-16&month=2026-09`);
        await page.getByText('已积累 5', { exact: false }).waitFor();
        assert.equal(await page.getByRole('progressbar', { name: '目标进度', exact: true }).count(), 0, 'direction goals have no fabricated percentage or denominator');
        const direction = page.getByRole('heading', { level: 2, name: 'Read', exact: false }).locator('xpath=ancestor::section[1]');
        assert.equal(await direction.getByText('5 / 0', { exact: false }).count(), 0);
        assert.deepEqual(errors, []);
      console.log(`workspace fidelity ${width}px: passed`);
      await page.close();
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
