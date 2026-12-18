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
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;padding:16px}#root{padding-bottom:700px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 500 });
      page.setDefaultTimeout(6000);
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      const base = { notes: '', goal: null, parentId: null, state: 'todo', schedule: { precision: 'day', start: '2026-09-16', end: '2026-09-16' } };
      let plans = [
        { ...base, id: 'parent', title: 'Parent span', schedule: { precision: 'day', start: '2026-09-01', end: '2026-09-30' } },
        ...Array.from({ length: 12 }, (_, i) => ({ ...base, id: `task-${i}`, title: `Task ${i}`, ...(i === 0 ? { parentId: 'parent' } : {}) })),
        { ...base, id: 'month', title: 'Legacy month plan', schedule: { precision: 'month', start: '2026-09', end: '2026-09' } },
        { ...base, id: 'apple', title: 'Mapped event', origin: 'apple' },
      ];
      const writes = []; const habitWrites = []; let checked = false; let failSave = true;
      const habit = { id: 'h_read0001', name: 'Reading', icon: 'book', freq: 'daily', doneToday: false, streak: 0, monthRate: 0, week: [], promptForNote: false };
      await page.route('**/api/**', route => {
        const url = new URL(route.request().url()); const path = url.pathname;
        const snapshot = () => ({ document: { version: 1, plans, order: { categories: [], goals: {} }, receipts: {} }, etag: `v${writes.length}`, appleSynced: [], appleEvents: ['apple'] });
        if (path === '/api/taskbook' && route.request().method() === 'POST') {
          const { command } = route.request().postDataJSON(); writes.push(command);
          if (command.kind === 'edit' && failSave) { failSave = false; return route.fulfill({ status: 500, json: { error: 'Fixture save failure' } }); }
          if (command.kind === 'state') plans = plans.map(p => p.id === command.id ? { ...p, state: command.state, completedAt: command.state === 'done' ? '2026-09-16T12:00:00Z' : undefined } : p);
          if (command.kind === 'edit') plans = plans.map(p => p.id === command.id ? { ...p, ...command.patch } : p);
          if (command.kind === 'create') plans.push(command.plan);
          if (command.kind === 'schedule') plans = plans.map(p => ({ ...p, schedule: command.changes.find(c => c.id === p.id)?.schedule ?? p.schedule }));
          return route.fulfill({ json: snapshot() });
        }
        if (path === '/api/taskbook') return route.fulfill({ json: snapshot() });
        if (path === '/api/goals') return route.fulfill({ json: { goals: [] } });
        if (path === '/api/habits/definitions') return route.fulfill({ json: { habits: [{ ...habit, weekdays: [2] }] } });
        if (path === '/api/habits' && route.request().method() === 'POST') { habitWrites.push(route.request().postDataJSON()); checked = !checked; return route.fulfill({ json: { ok: true } }); }
        if (path === '/api/habits') return route.fulfill({ json: { habits: [{ ...habit, doneToday: checked && url.searchParams.get('date') === '2026-09-16' }] } });
        if (path === '/api/events') return route.fulfill({ json: { events: url.searchParams.get('from') === '2026-09-16' ? [{ id: 'event', title: 'Read-only event', type: 'travel', start: '2026-09-15', end: '2026-09-17', people: [], note: 'Preserved event note', days: 1, ongoing: false }] : [] } });
        return route.fulfill({ json: { habits: [], rows: [], events: [], quantities: [], entries: [], collections: [] } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace&strict&exec=month&date=2026-09-14&month=2026-09`);
      const cell = page.locator('[data-date="2026-09-16"]');
      await cell.waitFor();
      assert.equal(await cell.locator('[data-plan-id]').count(), 3);
      assert.equal(await cell.locator('[data-plan-id="parent"]').count(), 0);
      assert.equal(await cell.locator('[data-span-id="parent"]').count(), 1);
      assert.equal(await page.getByRole('region', { name: '跨期任务', exact: true }).locator('[data-plan-id="parent"]').count(), 1);
      assert.equal(await page.getByText('Legacy month plan', { exact: true }).count(), 1);
      const trigger = cell.getByRole('button', { name: '查看 2026-09-16 的安排', exact: true });
      await trigger.scrollIntoViewIfNeeded();
      const before = await cell.boundingBox(); const scrollY = await page.evaluate(() => scrollY);
      await page.evaluate(() => {
        window.sheetFrames = []; window.sheetDurations = [];
        const animate = Element.prototype.animate;
        Element.prototype.animate = function(frames, options) {
          if (this.matches('[data-day-sheet]')) window.sheetDurations.push(options.duration);
          return animate.call(this, frames, options);
        };
        window.sampleSheet = () => {
          const sheet = document.querySelector('[data-day-sheet]');
          const cell = document.querySelector('[data-date="2026-09-16"]');
          window.sheetFrames.push({ y: sheet?.getBoundingClientRect().y, cellY: cell.getBoundingClientRect().y, scroll: scrollY });
          if (window.samplingSheet) requestAnimationFrame(window.sampleSheet);
        };
        window.samplingSheet = true; requestAnimationFrame(window.sampleSheet);
      });
      if (width < 500) await trigger.tap(); else await trigger.click();
       const sheet = page.getByRole('dialog', { name: '9月16日 · 周三', exact: true });
      await sheet.waitFor();
      await page.waitForTimeout(260);
      const rect = await sheet.boundingBox();
      assert.equal(rect.x, 0); assert.equal(rect.width, width);
      assert.ok(rect.height <= height * .4 + 1); assert.ok(Math.abs(rect.y + rect.height - height) <= 1);
      assert.deepEqual(await cell.boundingBox(), before);
      assert.equal(await page.evaluate(() => window.scrollY), scrollY);
      const frames = await page.evaluate(() => { window.samplingSheet = false; return window.sheetFrames; });
      assert.ok(frames.length >= 3);
      assert.ok(frames.every(f => Math.abs(f.cellY - before.y) <= 1 && f.scroll === scrollY));
      const positions = frames.filter(f => f.y !== undefined).map(f => f.y);
      assert.ok(positions.some(y => y > rect.y + 1), 'enter has intermediate slide frames');
      assert.ok((await page.evaluate(() => window.sheetDurations)).every(duration => duration === 220));
      assert.equal(await sheet.evaluate(el => getComputedStyle(el, '::backdrop').backgroundColor), 'rgba(0, 0, 0, 0)');
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).position === 'fixed'), false);
      assert.equal(await sheet.locator('[data-plan-id]').count(), 13);
      assert.equal(await sheet.locator('[data-plan-id="parent"]').count(), 0);
      assert.equal(await sheet.locator('[data-plan-id="apple"] input[type="checkbox"]').count(), 1);
      await sheet.getByLabel('Mapped event 完成状态', { exact: true }).click();
      assert.deepEqual(writes.at(-1), { kind: 'state', id: 'apple', state: 'done' });
      await page.waitForFunction(() => document.querySelector('[data-plan-id="apple"] input[type="checkbox"]')?.checked);
      await sheet.getByText('Read-only event', { exact: true }).waitFor();
      assert.equal(await sheet.getByText('Read-only event', { exact: true }).locator('..').locator('input,button').count(), 0);
      const body = sheet.locator('[data-sheet-body]');
      assert.equal(await body.evaluate(el => el.scrollHeight > el.clientHeight), true);
      await body.evaluate(el => { el.scrollTop = 120; });
      assert.ok(await body.evaluate(el => el.scrollTop) > 0);
      assert.equal(await page.evaluate(() => window.scrollY), scrollY);
      await body.evaluate(el => { el.scrollTop = 0; });
      await page.mouse.move(5, 5); await page.mouse.wheel(0, 200); await page.waitForTimeout(50);
      assert.equal(await page.evaluate(() => window.scrollY), scrollY);
      await sheet.getByRole('button', { name: '关闭日期详情', exact: true }).focus();
      for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); assert.equal(await sheet.evaluate(el => el.contains(document.activeElement)), true); }
      const check = sheet.getByLabel('Task 0 完成状态', { exact: true });
      await check.click(); await page.waitForFunction(() => document.querySelector('dialog[data-day-sheet] input[type="checkbox"]')?.checked);
      assert.equal(await sheet.isVisible(), true); assert.equal(await sheet.evaluate(el => el.getAnimations().length), 0);
      assert.equal(await sheet.getByLabel('定位 Parent span', { exact: true }).count(), 1);
      const row = sheet.locator('[data-plan-id="task-0"]');
      await row.getByRole('button', { name: '更多操作', exact: true }).click();
      await page.keyboard.press('Escape');
      assert.equal(await sheet.isVisible(), true);
      await row.getByRole('button', { name: '更多操作', exact: true }).click();
      await sheet.getByRole('button', { name: '编辑', exact: true }).click();
       const editor = page.getByRole('dialog', { name: '编辑', exact: true });
      await editor.getByLabel('任务名称', { exact: true }).fill('Retained sheet draft');
      await page.keyboard.press('Escape'); await editor.waitFor({ state: 'hidden' });
      assert.equal(await sheet.isVisible(), true);
      assert.equal(await sheet.evaluate(el => el.contains(document.activeElement)), true);
      await row.getByRole('button', { name: 'Task 0', exact: true }).click();
      assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), 'Retained sheet draft');
       await editor.getByRole('button', { name: '保存任务', exact: true }).click(); await editor.getByRole('alert').waitFor();
      assert.equal(await sheet.isVisible(), true);
       await editor.getByRole('button', { name: '保存任务', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
      assert.equal(await sheet.isVisible(), true);
       await sheet.getByRole('button', { name: '＋ 任务', exact: true }).click();
      const creator = page.getByRole('dialog', { name: '新增', exact: true });
      assert.equal(await creator.getByRole('button', { name: '2026-09-16', exact: true }).getAttribute('aria-pressed'), 'true');
      await creator.getByLabel('任务名称', { exact: true }).fill('Selected date task');
       await creator.getByRole('button', { name: '创建任务', exact: true }).click(); await creator.waitFor({ state: 'hidden' });
      assert.equal(writes.at(-1).plan.schedule.start, '2026-09-16');
      await page.evaluate(() => { window.sheetFrames = []; window.samplingSheet = true; requestAnimationFrame(window.sampleSheet); });
      await sheet.getByRole('button', { name: '关闭日期详情', exact: true }).click();
      await sheet.waitFor({ state: 'hidden' });
      const exitFrames = await page.evaluate(() => { window.samplingSheet = false; return window.sheetFrames; });
      assert.ok(exitFrames.filter(f => f.y > rect.y + 1).length > 0, 'exit has intermediate slide frames');
      assert.ok(exitFrames.every(f => Math.abs(f.cellY - before.y) <= 1 && f.scroll === scrollY));
      assert.ok((await page.evaluate(() => window.sheetDurations)).every(duration => duration === 220));
      assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
      assert.equal(await page.evaluate(() => window.scrollY), scrollY);
      await trigger.click(); await page.waitForTimeout(260);
      await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'hidden' });
      assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
      await trigger.click(); await page.waitForTimeout(260);
      await page.mouse.click(5, 5); await sheet.waitFor({ state: 'hidden' });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await trigger.click(); await sheet.waitFor();
      assert.equal(await sheet.evaluate(el => el.getAnimations().length), 0);
       await sheet.getByRole('button', { name: '关闭日期详情', exact: true }).click();
       await sheet.waitFor({ state: 'hidden' });
       await page.getByRole('navigation', { name: '执行范围' }).getByRole('button', { name: '日', exact: true }).click();
       await page.getByLabel('选择日期', { exact: true }).fill('2026-09-16');
      await page.getByRole('button', { name: '管理习惯', exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('date'), '2026-09-16');
      await page.getByRole('navigation', { name: '执行范围' }).getByRole('button', { name: '周', exact: true }).click();
      const weekCell = page.locator('[data-date="2026-09-16"]');
      // 周格里的习惯打卡已经没了(打卡只在 habit 工作区的 HabitCard 上),这里只留计划相关的断言。
      assert.equal(await weekCell.locator('[data-plan-id]').count(), 3);
      const transfer = await page.evaluateHandle(() => new DataTransfer());
      await weekCell.locator('[data-plan-id="task-1"]').dispatchEvent('dragstart', { dataTransfer: transfer });
      await page.locator('[data-date="2026-09-17"]').dispatchEvent('drop', { dataTransfer: transfer });
      await page.waitForTimeout(100);
      assert.deepEqual(writes.at(-1), { kind: 'schedule', changes: [{ id: 'task-1', schedule: { precision: 'day', start: '2026-09-17', end: '2026-09-17' } }] });
       await weekCell.getByRole('button', { name: /查看 2026-09-16 剩余/ }).click();
      await sheet.waitFor();
      assert.equal(new URL(page.url()).searchParams.get('exec'), 'week');
      await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'hidden' });
      await page.getByRole('navigation', { name: '执行范围' }).getByRole('button', { name: '月', exact: true }).click();
      const monthTransfer = await page.evaluateHandle(() => new DataTransfer());
      await page.locator('[data-date="2026-09-17"] [data-plan-id="task-1"]').dispatchEvent('dragstart', { dataTransfer: monthTransfer });
      await page.locator('[data-date="2026-09-18"]').dispatchEvent('drop', { dataTransfer: monthTransfer });
      await page.waitForTimeout(100);
      assert.equal(writes.at(-1).changes[0].schedule.start, '2026-09-18');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole('button', { name: '下一月', exact: true }).click();
      await page.getByRole('navigation', { name: '执行范围' }).getByRole('button', { name: '新增', exact: true }).click();
      const newTask = page.getByRole('dialog', { name: '新增', exact: true });
       const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
       assert.equal(await newTask.getByRole('button', { name: today, exact: true }).getAttribute('aria-pressed'), 'true', 'period navigation drops the old selected day and defaults to today');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: '今天', exact: true }).click();
      await page.getByRole('navigation', { name: '执行范围' }).getByRole('button', { name: '新增', exact: true }).click();
      assert.equal(await newTask.getByRole('button', { name: today, exact: true }).getAttribute('aria-pressed'), 'true');
      await page.keyboard.press('Escape');
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}x${height}: preview cap, ranges, sheet geometry/scroll, events, checkbox continuity, menu/editor drafts/retry, selected-date create, dismissal/focus, reduced motion`);
      await page.close();
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
