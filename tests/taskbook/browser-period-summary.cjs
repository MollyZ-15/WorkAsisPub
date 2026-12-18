const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ['tests/taskbook/browser-actions.tsx'], bundle: true, write: false, jsx: 'automatic',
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
  const css = await require('./browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;padding:16px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(6000);
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      const base = { notes: '', goal: null, parentId: null, state: 'todo', schedule: { precision: 'day', start: '2026-09-16', end: '2026-09-16' } };
      let plans = [
        { ...base, id: 'next', title: 'Next executable' },
        { ...base, id: 'q', title: 'Read pages', goal: { rel: 'reading' }, state: 'done', completedAt: '2026-09-16T10:00:00Z', amount: 5, contribution: { source: 'quantity:q_pages001' } },
        { ...base, id: 'old', title: 'Unknown history', state: 'done' },
      ];
      let revision = 0;
      const journalWrites = [];
      const goal = { rel: 'reading', title: 'Reading', year: 2026, mode: 'metric', status: 'active', metric: { source: 'quantity:q_pages001', target: 100 }, progress: { current: 0, target: 100, value: 0 } };
      await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        const snapshot = () => ({ document: { version: 1, plans, order: { categories: [], goals: {} }, receipts: {} }, etag: String(revision), appleSynced: [], appleEvents: [] });
        if (path === '/api/taskbook' && route.request().method() === 'POST') {
          const { command } = route.request().postDataJSON(); revision++;
          plans = plans.map(p => command.kind === 'schedule' ? { ...p, schedule: command.changes.find(change => change.id === p.id)?.schedule ?? p.schedule } : p.id !== command.id ? p : command.kind === 'edit' ? { ...p, ...command.patch } : { ...p, state: command.state, completedAt: command.state === 'done' ? '2026-09-16T12:00:00Z' : undefined });
          return route.fulfill({ json: snapshot() });
        }
        if (path === '/api/taskbook') return route.fulfill({ json: snapshot() });
        if (path === '/api/habits/summary') {
          const query = new URL(route.request().url()).searchParams;
          const from = query.get('from'), to = query.get('to');
          return route.fulfill({ json: { from, to, habits: [
            { id: 'reading', name: 'Reading habit', count: from === '2026-09-14' ? 2 : 6, target: from === '2026-09-14' ? 7 : 30, targetApproximate: false, archived: false, deleted: false, quantity: { id: 'pages', name: 'Pages', unit: '页', total: from === '2026-09-14' ? 12 : 36 } },
            { id: 'running', name: 'Running habit', count: 1, target: from === '2026-09-14' ? 3 : 13, targetApproximate: from !== '2026-09-14', archived: false, deleted: false, quantity: { id: 'km', name: 'Distance', unit: 'km', total: 3.5 } },
          ] } });
        }
        if (path === '/api/goals') return route.fulfill({ json: { goals: [goal] } });
        if (path === '/api/goals/Reading') return route.fulfill({ json: { goal, monthly: [], contributions: [], planItems: [] } });
        if (path === '/api/goals/quantity-progress') return route.fulfill({ json: { records: [], total: 0, monthTotals: {}, unit: 'pages', mode: 'manual', allowNegative: false } });
        if (path === '/api/goals/journal') {
          if (route.request().method() === 'POST') { journalWrites.push(route.request().postDataJSON()); return route.fulfill({ json: { saved: true } }); }
          return route.fulfill({ json: { entries: [], nextOffset: null, series: [{ name: 'weight', unit: 'kg', points: [{ date: '2026-09-15', value: 68, source: 'note', start: 0 }] }] } });
        }
        if (path === '/api/quantities/definitions') return route.fulfill({ json: { quantities: [{ id: 'q_pages001', name: 'Reading', unit: 'pages' }] } });
        return route.fulfill({ json: { habits: [], rows: [], events: [], quantities: [], entries: [], collections: [] } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace&strict&exec=month&date=2026-09-16&month=2026-09`);
      const summary = page.getByRole('region', { name: '周期摘要', exact: true });
       await summary.waitFor();
       await summary.getByText('Reading habit · 6/30次 · 36 页', { exact: true }).waitFor();
       await summary.getByText('Running habit · 1/约13次 · 3.5 km', { exact: true }).waitFor();
       await summary.getByRole('list', { name: '本期目标贡献' }).getByText('Reading +5pages', { exact: true }).waitFor();
      assert.equal(await summary.locator('[data-period-actual]').textContent(), '1');
      assert.equal(await summary.locator('[data-period-remaining]').textContent(), '1');
      assert.match(await summary.textContent(), /历史完成日期未知 1 项/);
       const checkSummaryLayout = async () => {
         const geometry = await summary.evaluate(node => {
           const box = n => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
           const habit = [...node.querySelectorAll('li')].find(n => n.textContent.startsWith('Reading habit'));
           const gain = [...node.querySelectorAll('li')].find(n => n.textContent.startsWith('Reading +'));
           const next = node.querySelector('[aria-label="查看最近待办"]').parentElement;
           return { card: box(node), columns: [...node.children].map(box), habit: box(habit), gain: gain && box(gain), next: box(next),
             overflow: [...node.querySelectorAll('*')].some(n => { const r = n.getBoundingClientRect(); return r.width && (r.left < node.getBoundingClientRect().left || r.right > node.getBoundingClientRect().right); }) };
         });
         if (width === 1440) {
           assert.ok(geometry.habit.x >= geometry.columns[1].x, 'habit pills must be in the right column, not a full-width bottom row');
           assert.ok(geometry.columns[1].x > geometry.columns[0].x);
           assert.ok(Math.abs(geometry.columns[0].width - geometry.columns[1].width) < 2);
         } else {
           assert.ok(geometry.columns[1].y >= geometry.columns[0].bottom, 'mobile stacks the two columns');
         }
         assert.equal(geometry.columns.length, 2, 'no extra full-width summary row');
         assert.ok(geometry.habit.bottom <= geometry.next.y, 'habit pills precede nearest todo');
         if (geometry.gain) {
           assert.ok(geometry.gain.bottom <= geometry.next.y, 'goal pills precede nearest todo');
           assert.ok(geometry.habit.y <= geometry.gain.y, 'habits appear before goal contributions');
         }
         assert.equal(geometry.overflow, false, 'summary content stays inside the card');
         assert.equal(await summary.getByText('习惯 · 本期打卡与累计数量', { exact: true }).count(), 0);
         console.log(`LAYOUT ${width}: ${JSON.stringify(geometry)}`);
       };
       await checkSummaryLayout();
      assert.equal(await summary.evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(255, 255, 255)');
      assert.equal(await summary.evaluate(n => getComputedStyle(n).borderTopWidth), '1px');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await summary.getByRole('button', { name: '查看最近待办', exact: true }).click();
       const sheet = page.getByRole('dialog', { name: '9月16日 · 周三', exact: true });
      await sheet.waitFor();
      assert.equal(new URL(page.url()).searchParams.get('exec'), 'month');
      await sheet.getByLabel('Next executable 完成状态', { exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[data-period-actual]')?.textContent === '2');
      await sheet.getByLabel('Next executable 完成状态', { exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[data-period-actual]')?.textContent === '1');
       assert.equal(await sheet.locator('input[type="number"]').count(), 0);
       await sheet.getByRole('button', { name: 'Read pages', exact: true }).click();
       const editor = page.getByRole('dialog', { name: '编辑', exact: true });
       await editor.getByLabel('任务数量', { exact: true }).fill('3');
       await editor.getByRole('button', { name: '保存任务', exact: true }).click();
       await editor.waitFor({ state: 'hidden' });
       await summary.getByText('Reading +3pages', { exact: true }).waitFor({ state: 'attached' });
      await sheet.getByLabel('Read pages 完成状态', { exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[data-period-actual]')?.textContent === '0');
       assert.equal(await summary.getByRole('list', { name: '本期目标贡献' }).count(), 0);
      await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'hidden' });
      const nav = page.getByRole('navigation', { name: '执行范围' });
       await nav.getByRole('button', { name: '周', exact: true }).click(); await summary.waitFor();
        assert.match(await summary.textContent(), /9\/14.*9\/20/);
          await summary.getByText('Reading habit · 2/7次 · 12 页', { exact: true }).waitFor();
          await summary.getByText('Running habit · 1/3次 · 3.5 km', { exact: true }).waitFor();
         await checkSummaryLayout();
         assert.equal(await summary.getByText('Reading habit · 6/30次 · 36 页', { exact: true }).count(), 0);
       const week = page.getByRole('region', { name: '七列周历，可横向滚动', exact: true });
       assert.equal(await week.getByRole('button', { name: /打卡/ }).count(), 0);
       const source = week.locator('[data-plan-id="next"]');
       const destination = week.locator('[data-date="2026-09-17"]');
       const transfer = await page.evaluateHandle(() => new DataTransfer());
       await source.dispatchEvent('dragstart', { dataTransfer: transfer });
       assert.equal(await transfer.evaluate(d => d.getData('application/x-taskbook-plan')), 'next');
       await destination.dispatchEvent('dragover', { dataTransfer: transfer });
       await destination.dispatchEvent('drop', { dataTransfer: transfer });
       await destination.locator('[data-plan-id="next"]').waitFor();
       assert.equal(plans.find(p => p.id === 'next').schedule.start, '2026-09-17');
       assert.equal(await summary.locator('[data-period-actual]').textContent(), '0');
       await destination.getByRole('button', { name: '查看 2026-09-17 的安排', exact: true }).click();
       await page.getByRole('dialog', { name: '9月17日 · 周四', exact: true }).waitFor();
       await page.keyboard.press('Escape');
       await nav.getByRole('button', { name: '日', exact: true }).click(); await summary.waitFor({ state: 'detached' });
      await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace&exec=month&date=2026-01-31&month=2026-12`);
      await page.getByRole('button', { name: '下一月', exact: true }).click();
      await page.waitForFunction(() => new URLSearchParams(location.search).get('month') === '2027-01');
      assert.equal(new URL(page.url()).searchParams.get('date'), '2027-01-31');
      await page.getByRole('button', { name: '下一月', exact: true }).click();
      await page.waitForFunction(() => new URLSearchParams(location.search).get('date') === '2027-02-28');
      const journal = page.getByRole('region', { name: '全局记录', exact: true });
      const localToday = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; });
       assert.equal(await journal.getByLabel('随记文字').count(), 0);
       await nav.getByRole('button', { name: '新增', exact: true }).click();
       const creator = page.getByRole('dialog', { name: '新增', exact: true });
       await creator.getByRole('button', { name: '记录', exact: true }).click();
       assert.equal(await creator.getByLabel('随记日期').inputValue(), localToday);
       await creator.getByLabel('随记文字').fill('Future period record');
       await creator.getByRole('button', { name: '保存记录', exact: true }).click();
       await creator.waitFor({ state: 'hidden' });
      assert.equal(journalWrites.at(-1).date, localToday);
       await nav.getByRole('button', { name: '新增', exact: true }).click();
       await creator.getByRole('button', { name: '记录', exact: true }).click();
       await creator.getByLabel('随记日期').fill('2026-08-01');
       await creator.getByLabel('随记文字').fill('Keep draft');
       await creator.getByRole('button', { name: '添加数值', exact: true }).click();
       assert.equal(await creator.getByLabel('随记日期').inputValue(), '2026-08-01');
       assert.equal(await creator.getByLabel('随记文字').inputValue(), 'Keep draft');
      const root = { ...base, goal: { rel: 'reading' }, state: 'done', completedAt: '2026-08-03T10:00:00Z', contribution: { source: 'quantity:q_pages001' }, amount: 2.5 };
      plans = [
        { ...root, id: 'quantity-root', title: 'Actual root' },
        { ...root, id: 'zero', title: 'Zero root', amount: 0 },
        { ...root, id: 'child', title: 'Child', parentId: 'quantity-root', amount: 999 },
        { ...root, id: 'imported', title: 'Imported event', importedEvent: true },
        { ...root, id: 'pool', title: 'Pool', inPool: true },
        { ...root, id: 'stale', title: 'Stale done' },
        { ...root, id: 'unfinished', title: 'Unfinished', parentId: 'stale', state: 'todo' },
        { ...root, id: 'other', title: 'Other goal', goal: { rel: 'other' } },
      ];
      await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace&goal=reading&exec=month&date=2026-12-31&month=2026-12`);
       const trend = page.getByRole('region', { name: '数值趋势', exact: true });
       await trend.getByRole('combobox', { name: '指标', exact: true }).selectOption({ label: '实际数量（任务） · pages' });
      assert.equal(await trend.getByRole('button', { name: /2026-08-03.*实际数量/ }).count(), 2);
      await trend.getByRole('button', { name: /2026-08-03.*2.5 pages/ }).click();
      assert.match(await trend.getByRole('tooltip').innerText(), /Actual root/);
       assert.equal(await page.locator('[data-plan-id="quantity-root"] input[type="number"]').count(), 0);
       await page.locator('[data-plan-id="quantity-root"]').getByRole('button', { name: 'Actual root', exact: true }).click();
       await editor.getByLabel('任务数量', { exact: true }).fill('3');
       await editor.getByRole('button', { name: '保存任务', exact: true }).click();
       await editor.waitFor({ state: 'hidden' });
      await trend.getByRole('button', { name: /2026-08-03.*3 pages/ }).waitFor();
      await page.locator('[data-plan-id="zero"]').getByLabel('Zero root 完成状态', { exact: true }).click();
      await page.waitForFunction(() => [...document.querySelectorAll('button')].filter(b => /2026-08-03.*实际数量/.test(b.getAttribute('aria-label') || '')).length === 1);
       await trend.getByRole('combobox', { name: '指标', exact: true }).selectOption({ label: 'weight · kg' });
      assert.equal(await trend.getByRole('button', { name: /2026-09-15.*68 kg/ }).count(), 1);
      assert.equal(journalWrites.length, 1, 'quantity chart changes never write journal facts');
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}: integrated summary, units, unknown history, layout, nearest day sheet, complete/undo/correction, week/day visibility`);
      await page.close();
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
