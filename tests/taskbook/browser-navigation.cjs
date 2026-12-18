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
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      // 窄屏的侧栏是收起来的,要点它自己那个切换按钮才看得见里面的目标。
      const openRail = async () => { if (width < 768) await page.getByRole('button', { name: '目标与冒险池' }).click(); };
      const goal = { rel: 'g', title: 'Course', year: 2026, status: 'active', mode: 'direction', taskbookGoalId: 'g_course01', progress: { current: 0, target: 0, value: 0 } };
      const base = { notes: 'Persisted line one\nPersisted line two\nPersisted line three', goal: { rel: 'g', id: 'g_course01' }, state: 'todo', schedule: { precision: 'none' } };
      let plans = [
        { ...base, id: 'root', parentId: null, title: 'Course root' },
        { ...base, id: 'child', parentId: 'root', title: 'Undated child' },
        { ...base, id: 'leaf', parentId: 'child', title: 'Future leaf', schedule: { precision: 'day', start: '2026-12-01', end: '2026-12-01' } },
        { ...base, id: 'done-leaf', parentId: 'root', title: 'Completed descendant', state: 'done' },
        { ...base, id: 'apple-leaf', parentId: 'root', title: 'Mapped calendar event', state: 'done', origin: 'apple' },
        { ...base, id: 'paused-leaf', parentId: 'root', title: 'Paused descendant', state: 'todo' },
        { ...base, id: 'global', parentId: null, goal: null, title: 'Global task', schedule: { precision: 'day', start: '2026-08-03', end: '2026-08-03' } },
        { ...base, id: 'global-parent', parentId: null, goal: null, title: 'Global parent' },
        { ...base, id: 'global-child', parentId: 'global-parent', goal: null, title: 'Global child', schedule: { precision: 'day', start: '2026-08-03', end: '2026-08-03' } },
      ];
      const writes = []; let failSave = true;
      const journalQueries = [], journalWrites = [];
      const journalEntries = Array.from({ length: 5 }, (_, i) => ({ source: `Daily/note-${i}.md`, start: i, date: '2026-08-03', excerpt: `Global journal ${i}`, text: `Global journal ${i}`, measurements: [], targets: [], editable: true, blockId: `note-${i}`, snapshot: 'saved' }));
      await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/api/goals/journal') {
          if (route.request().method() === 'POST') {
            const body = route.request().postDataJSON(); journalWrites.push(body);
            journalEntries.unshift({ ...journalEntries[0], source: 'Daily/new.md', blockId: 'new-note', excerpt: body.text, text: body.text });
            return route.fulfill({ json: { saved: true } });
          }
          const query = new URL(route.request().url()).searchParams;
          journalQueries.push(Object.fromEntries(query));
          const offset = Number(query.get('offset') || 0);
          return route.fulfill({ json: { entries: journalEntries.slice(offset, offset + 4), series: [], nextOffset: offset + 4 < journalEntries.length ? offset + 4 : null } });
        }
        if (path === '/api/taskbook' && route.request().method() === 'POST') {
          const { command } = route.request().postDataJSON(); writes.push(command);
          if (failSave) { failSave = false; return route.fulfill({ status: 500, json: { error: 'Test save failure' } }); }
          if (command.kind === 'create') plans.push(command.plan);
          if (command.kind === 'edit') plans = plans.map(p => p.id === command.id ? { ...p, ...command.patch } : p);
          return route.fulfill({ json: { document: { version: 1, plans, order: { categories: [], goals: {} }, receipts: {} }, etag: `v${writes.length + 1}` } });
        }
        if (path === '/api/taskbook') return route.fulfill({ json: { document: { version: 1, plans, order: { categories: [], goals: {} }, receipts: {} }, etag: 'v1', appleSynced: [], appleEvents: ['apple-leaf'] } });
        if (path === '/api/goals') return route.fulfill({ json: { goals: [goal] } });
        if (path === '/api/goals/Course') return route.fulfill({ json: { goal: { ...goal, body: 'Goal notes' }, monthly: [], contributions: [], planItems: [] } });
        return route.fulfill({ json: { habits: [], rows: [], events: [], quantities: [], entries: [] } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace&goal=g&parent=child&mode=arrange&view=month&date=2026-08-03&month=2026-08`);
      const leaf = page.locator('[data-plan-id="leaf"]');
      await leaf.waitFor();
      const collapse = page.getByLabel('Undated child 子计划', { exact: true });
      await collapse.focus(); await page.keyboard.press('Enter');
      assert.equal(await leaf.isVisible(), false);
      await page.keyboard.press('Enter'); assert.equal(await leaf.isVisible(), true);
      await leaf.getByRole('button', { name: '更多操作', exact: true }).click();
      await page.getByRole('button', { name: '编辑', exact: true }).click();
      await page.getByRole('dialog').waitFor();
       assert.equal(await page.getByRole('dialog').getByLabel('任务名称', { exact: true }).inputValue(), 'Future leaf');
      const editor = page.getByRole('dialog');
      assert.equal(await editor.locator('textarea').evaluate(el => el.clientHeight >= el.scrollHeight - 2), true, 'persisted notes fit before typing');
       await editor.getByLabel('任务名称', { exact: true }).fill('Retained leaf');
      await editor.locator('textarea').fill('One\nTwo\nThree\nFour\nFive');
      assert.equal(await editor.locator('textarea').evaluate(el => el.clientHeight >= el.scrollHeight - 2), true);
      await page.keyboard.press('Escape');
      await leaf.getByRole('button', { name: 'Future leaf', exact: true }).click();
       assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), 'Retained leaf');
      assert.equal(await editor.locator('textarea').evaluate(el => el.clientHeight >= el.scrollHeight - 2), true, 'recovered notes fit before typing');
       await editor.getByRole('button', { name: '保存任务', exact: true }).click();
      await editor.getByRole('alert').waitFor();
       assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), 'Retained leaf');
       await editor.getByRole('button', { name: '保存任务', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      assert.equal(new URL(page.url()).searchParams.get('goal'), 'g');
      assert.deepEqual(writes.at(-1).patch.schedule, { precision: 'day', start: '2026-12-01', end: '2026-12-01' });
      await leaf.getByRole('button', { name: 'Retained leaf', exact: true }).click();
       await editor.getByLabel('任务名称', { exact: true }).fill('Discard this');
        assert.equal(await editor.getByText('高级选项', { exact: true }).count(), 0);
      page.once('dialog', dialog => dialog.accept());
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      await leaf.getByRole('button', { name: 'Retained leaf', exact: true }).click();
       assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), 'Retained leaf');
      await editor.getByRole('button', { name: '定位 Undated child', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-plan-id') === 'child');
      await page.getByLabel('Undated child 添加子计划', { exact: true }).click();
       const localToday = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
       assert.equal(await editor.getByRole('button', { name: localToday, exact: true }).getAttribute('aria-pressed'), 'true');
       assert.equal(await editor.locator('button[aria-pressed="true"]').count(), 1, '单日排期只有开始日期那一格被选中');
       await editor.getByLabel('任务名称', { exact: true }).fill('New child draft');
      await page.keyboard.press('Escape');
      await page.getByLabel('Undated child 添加子计划', { exact: true }).click();
       assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), 'New child draft');
       await editor.getByRole('button', { name: '创建任务', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      assert.equal(writes.at(-1).plan.parentId, 'child');
       assert.deepEqual(writes.at(-1).plan.schedule, { precision: 'day', start: localToday, end: localToday });
      const root = page.locator('[data-plan-id="root"]');
      assert.match(await root.innerText(), /末级完成 1 \/ 4/);
      plans = plans.map(p => p.id === 'root' ? { ...p, state: 'done' } : p);
      await page.goto(`${page.url()}&fixture=workspace`);
      await root.scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
      await root.getByRole('button', { name: '更多操作', exact: true }).click();
      const beforeReopen = writes.length;
      page.once('dialog', dialog => dialog.dismiss());
      await page.getByRole('button', { name: '重新打开整支', exact: true }).click();
      assert.equal(writes.length, beforeReopen);
      page.once('dialog', dialog => dialog.accept());
      await Promise.all([
        // 写接口现在带 ?domain=…，不能拿整串 url 的结尾去比。
        page.waitForResponse(response => new URL(response.url()).pathname === '/api/taskbook' && response.request().method() === 'POST'),
        page.getByRole('button', { name: '重新打开整支', exact: true }).click(),
      ]);
      assert.deepEqual(writes.at(-1), { kind: 'reopenBranch', id: 'root' });
       for (const [label, exec] of [['周', 'week'], ['月', 'month'], ['日', 'today']]) {
        await page.getByRole('navigation', { name: '执行范围' }).getByRole('button', { name: label, exact: true }).click();
        await page.waitForFunction(expected => new URLSearchParams(location.search).get('exec') === expected && !new URLSearchParams(location.search).get('goal'), exec);
        const query = new URL(page.url()).searchParams;
        assert.equal(query.get('parent'), ''); assert.equal(query.get('date'), '2026-08-03');
        const journal = page.getByRole('region', { name: '全局记录', exact: true });
        await journal.getByRole('heading', { name: '我的碎碎念', exact: true }).waitFor();
        await journal.getByText('Global journal 0', { exact: true }).waitFor();
        assert.equal(await journal.locator('article').count(), 4);
        const expectedBounds = { week: ['2026-08-03', '2026-08-09'], month: ['2026-08-01', '2026-08-31'], today: ['2026-08-03', '2026-08-03'] }[exec];
        assert.ok(journalQueries.some(q => q.goal === '' && q.from === expectedBounds[0] && q.to === expectedBounds[1] && q.limit === '4' && q.offset === '0'));
        await journal.getByRole('button', { name: '下一页', exact: true }).click();
        await journal.getByText('Global journal 4', { exact: true }).waitFor();
        assert.equal(await journal.locator('article').count(), 1);
        await journal.getByRole('button', { name: '上一页', exact: true }).click();
        await journal.getByText('Global journal 0', { exact: true }).waitFor();
        assert.equal(await journal.getByRole('tab', { name: '进度', exact: true }).count(), 0);
         assert.equal(await journal.getByLabel('随记文字').count(), 0, 'history has no inline composer');
         if (exec === 'today') {
           await page.getByRole('button', { name: '新增', exact: true }).click();
           await editor.getByRole('button', { name: '记录', exact: true }).click();
           await editor.getByLabel('随记文字').fill('Created from global workspace');
           await editor.getByRole('button', { name: '保存记录', exact: true }).click();
           await editor.waitFor({ state: 'hidden' });
          await journal.getByText('Created from global workspace', { exact: true }).waitFor();
          assert.equal(journalWrites.at(-1).goalRel, '');
          assert.deepEqual(journalWrites.at(-1).measurements, []);
            assert.equal(journalWrites.at(-1).date, '2026-08-03');
        }
         await page.getByRole('button', { name: '新增', exact: true }).click();
          const expectedCreateDate = exec === 'today' ? '2026-08-03' : localToday;
          assert.equal(await editor.getByRole('button', { name: expectedCreateDate, exact: true }).getAttribute('aria-pressed'), 'true');
         await editor.getByLabel('任务名称', { exact: true }).fill(`Global ${exec}`);
        failSave = true;
         await editor.getByRole('button', { name: '创建任务', exact: true }).click();
        await editor.getByRole('alert').waitFor();
         assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), `Global ${exec}`);
         await editor.getByRole('button', { name: '创建任务', exact: true }).click();
        await editor.waitFor({ state: 'hidden' });
        assert.equal(writes.at(-1).plan.goal, null);
        assert.equal(writes.at(-1).plan.parentId, null);
          assert.equal(writes.at(-1).plan.schedule.start, expectedCreateDate);
        assert.equal(new URL(page.url()).searchParams.get('exec'), exec);
        if (exec === 'month') {
          await page.getByRole('button', { name: '查看 2026-08-03 的安排', exact: true }).click();
          const sheet = page.locator('dialog[data-day-sheet]');
          await sheet.getByRole('button', { name: 'Global child', exact: true }).click();
           const taskEditor = page.getByRole('dialog', { name: '编辑', exact: true });
           await taskEditor.getByLabel('任务名称', { exact: true }).fill('Unsaved global child');
          await taskEditor.getByRole('button', { name: '定位 Global parent', exact: true }).click();
           await taskEditor.getByLabel('任务名称', { exact: true }).waitFor();
           assert.equal(await taskEditor.getByLabel('任务名称', { exact: true }).inputValue(), 'Global parent');
          await page.keyboard.press('Escape');
          assert.equal(await sheet.isVisible(), true);
          assert.equal(new URL(page.url()).searchParams.get('exec'), 'month');
          await sheet.getByRole('button', { name: 'Global child', exact: true }).click();
           assert.equal(await taskEditor.getByLabel('任务名称', { exact: true }).inputValue(), 'Unsaved global child');
          await page.keyboard.press('Escape');
          await sheet.getByLabel('关闭日期详情').click();
          await sheet.waitFor({ state: 'hidden' });
          for (const goalRef of [{ rel: 'missing' }, { rel: 'g', id: 'g_course01', disconnected: true }]) {
            plans = plans.map(p => p.id === 'global-parent' || p.id === 'global-child' ? { ...p, goal: goalRef } : p);
            await page.goto(`${page.url()}&fixture=workspace`);
            await page.getByRole('button', { name: '查看 2026-08-03 的安排', exact: true }).click();
            await sheet.getByRole('button', { name: '定位 Global parent', exact: true }).click();
             assert.equal(await taskEditor.getByLabel('任务名称', { exact: true }).inputValue(), 'Global parent');
            await page.keyboard.press('Escape');
            assert.equal(await sheet.isVisible(), true);
            assert.equal(new URL(page.url()).searchParams.get('goal'), '');
            await sheet.getByLabel('关闭日期详情').click();
            await sheet.waitFor({ state: 'hidden' });
          }
        }
        await openRail();
        await page.getByRole('button', { name: 'Course', exact: false }).first().click();
        await leaf.waitFor();
      }
       await page.getByRole('button', { name: '新增', exact: true }).click();
      await editor.getByRole('button', { name: '记录', exact: true }).click();
      assert.equal(await editor.getByLabel('关联目标', { exact: true }).filter({ visible: true }).inputValue(), 'g');
      await editor.getByLabel('随记文字').fill('Record draft survives switching');
       await editor.getByRole('button', { name: '添加数值', exact: true }).click();
      await editor.getByLabel('数值名称', { exact: true }).fill('Weight');
      await editor.getByLabel('数值', { exact: true }).fill('68.2');
      await editor.getByRole('button', { name: '任务', exact: true }).click();
      await editor.getByRole('button', { name: '记录', exact: true }).click();
      assert.equal(await editor.getByLabel('随记文字').inputValue(), 'Record draft survives switching');
      assert.equal(await editor.getByLabel('数值', { exact: true }).inputValue(), '68.2');
      await editor.getByLabel('单位', { exact: true }).fill('kg');
       await editor.getByRole('button', { name: '保存记录', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      assert.equal(journalWrites.at(-1).goalRel, 'g');
      assert.equal(journalWrites.at(-1).text, 'Record draft survives switching');
      assert.deepEqual(journalWrites.at(-1).measurements, [{ name: 'Weight', value: 68.2, unit: 'kg' }]);
      assert.equal(new URL(page.url()).searchParams.get('goal'), 'g');
       await page.getByRole('button', { name: '新增', exact: true }).click();
      await editor.getByRole('button', { name: '任务', exact: true }).click();
       await editor.getByLabel('任务名称', { exact: true }).fill('Goal toolbar task');
       await editor.getByRole('button', { name: '创建任务', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      assert.deepEqual(writes.at(-1).plan.goal, { rel: 'g', id: 'g_course01' });
       await page.getByRole('button', { name: '新增', exact: true }).click();
      await page.keyboard.press('Escape');
      await page.getByLabel('选择日期', { exact: true }).fill('2026-10-07');
       await page.getByRole('button', { name: '新增', exact: true }).click();
       assert.equal(await editor.getByRole('button', { name: '2026-10-07', exact: true }).getAttribute('aria-pressed'), 'true');
       assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), '');
      await page.keyboard.press('Escape');
      await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Blocked', 'SecurityError'); }; });
       await page.getByRole('button', { name: '新增', exact: true }).click();
      await editor.getByRole('alert').filter({ hasText: '草稿存储不可用' }).waitFor();
       await editor.getByLabel('任务名称', { exact: true }).fill('Storage blocked');
      page.once('dialog', dialog => dialog.dismiss());
      await page.keyboard.press('Escape');
      assert.equal(await editor.isVisible(), true);
       assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), 'Storage blocked');
       await editor.getByRole('button', { name: '创建任务', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      await page.evaluate(() => sessionStorage.clear());
      await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace`);
       await page.getByRole('button', { name: '新增', exact: true }).click();
       assert.equal(await editor.getByRole('button', { name: localToday, exact: true }).getAttribute('aria-pressed'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px overflow`);
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}px: initial/recovered notes sizing, global/missing/disconnected parent editor and sheet return, global journal bounds/pagination/create, drafts, counts, creation, storage warning, reopening, navigation, no overflow`);
      await page.close();
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
