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
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(10000);
      const errors = [], writes = [], records = [];
      page.on('pageerror', error => errors.push(error.message));
       let accept = false, confirmations = 0, fail = true, failRecord = true, releaseRecord;
      page.on('dialog', dialog => { confirmations++; return accept ? dialog.accept() : dialog.dismiss(); });
      const goals = ['Run', 'Save', 'Archived'].map((title, i) => ({ rel: title, title, year: 2026, status: i === 2 ? 'archived' : 'active', taskbookGoalId: `goal-${i}`, metric: { source: `quantity:q_metric0${i}` }, progress: { value: 0, current: 0, target: 10 } }));
       await page.route('**/api/**', async route => {
        const req = route.request(), path = new URL(req.url()).pathname;
        if (path === '/api/taskbook') {
          if (req.method() === 'POST') {
            writes.push(req.postDataJSON());
            if (fail) { fail = false; return route.fulfill({ status: 500, json: { error: 'offline' } }); }
          }
          return route.fulfill({ json: { document: { version: 1, plans: [], order: { categories: [], goals: {} }, receipts: {} }, etag: 'v1', appleSynced: [], appleEvents: [] } });
        }
        if (path === '/api/goals') return route.fulfill({ json: { goals } });
        if (path === '/api/quantities/definitions') return route.fulfill({ json: { quantities: [{ id: 'q_metric00', name: 'Distance', unit: 'km' }, { id: 'q_metric01', name: 'Savings', unit: 'USD' }] } });
        if (path === '/api/goals/journal' && req.method() === 'POST') {
           records.push(req.postDataJSON());
           await new Promise(resolve => { releaseRecord = resolve; });
          if (failRecord) { failRecord = false; return route.fulfill({ status: 500, json: { error: 'record offline' } }); }
        }
        return route.fulfill({ json: { habits: [], entries: [], series: [], quantities: [], events: [], collections: [] } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/?fixture=workspace&exec=month&date=2025-01-10&month=2025-01`);
      const toolbar = page.getByRole('navigation', { name: '执行范围' });
      const editor = page.getByRole('dialog', { name: '新增', exact: true });
      await toolbar.getByRole('button', { name: '新增', exact: true }).click();
      await editor.getByLabel('任务名称', { exact: true }).fill('Discard me');
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(await editor.isVisible(), true, 'rejecting discard keeps editing');
      accept = true;
      await page.evaluate(() => sessionStorage.setItem('taskbook:draft:other', 'other draft'));
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      assert.deepEqual(await page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('taskbook:draft:')).map(k => [k, sessionStorage.getItem(k)])), [['taskbook:draft:other', 'other draft']]);
      await toolbar.getByRole('button', { name: '新增', exact: true }).click();
      assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), '');
      await editor.getByLabel('任务名称', { exact: true }).fill('Restore me');
      await page.keyboard.press('Escape');
      await toolbar.getByRole('button', { name: '新增', exact: true }).click();
      assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), 'Restore me');
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      await toolbar.getByRole('button', { name: '新增', exact: true }).click();
      accept = false; confirmations = 0;
      assert.equal(await editor.getByRole('button', { name: '放弃草稿', exact: true }).count(), 0);
      assert.equal(await editor.evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter), 'none');
      const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
      assert.equal(await editor.getByRole('button', { name: today, exact: true }).getAttribute('aria-pressed'), 'true', 'browsing date must not become the new-task date');
      for (const [goal, unit] of [['Run', 'km'], ['Save', 'USD']]) {
        await editor.getByRole('combobox', { name: '关联目标', exact: true }).selectOption(goal);
        await editor.getByText(unit, { exact: true }).waitFor();
      }
      await editor.getByLabel('任务数量', { exact: true }).fill('3');
      await editor.getByLabel('任务名称', { exact: true }).fill('Keep identity');
      await editor.getByRole('button', { name: '记录', exact: true }).click();
      assert.deepEqual(await editor.getByRole('combobox', { name: '关联目标', exact: true }).locator('option').evaluateAll(options => options.map(o => o.value)), ['', 'Run', 'Save']);
      await editor.getByRole('combobox', { name: '关联目标', exact: true }).selectOption('Run');
      assert.equal(await editor.getByRole('combobox', { name: '关联目标', exact: true }).inputValue(), 'Run');
      await editor.getByLabel('随记日期', { exact: true }).fill('2025-01-03');
      await editor.getByLabel('随记文字', { exact: true }).fill('Keep record');
      await editor.getByRole('button', { name: '添加数值', exact: true }).click();
      await editor.getByLabel('数值名称', { exact: true }).fill('Distance');
      await editor.getByLabel('数值', { exact: true }).fill('2.5');
      await editor.getByLabel('单位', { exact: true }).fill('km');
      assert.equal(await editor.locator('input:visible, textarea:visible, select:visible').evaluateAll(fields => fields.every(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(getComputedStyle(el).borderTopWidth) > 0)), true);
      assert.equal(await editor.getByLabel('随记日期', { exact: true }).evaluate(el => getComputedStyle(el.parentElement.parentElement).backgroundColor), 'rgba(0, 0, 0, 0)');
      assert.equal(await editor.getByRole('button', { name: '保存记录', exact: true }).evaluate(el => getComputedStyle(el.parentElement).boxShadow), 'none');
      assert.equal(await editor.evaluate(el => el.scrollWidth <= el.clientWidth), true, 'no horizontal overflow');
      await editor.getByRole('button', { name: '任务', exact: true }).click();
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(confirmations, 1, 'closing in task mode must confirm record loss');
      assert.equal(await editor.isVisible(), true);
      await editor.getByRole('button', { name: '创建任务', exact: true }).click();
      assert.equal(confirmations, 2, 'task submission must confirm record loss');
      assert.equal(writes.length, 0);
      await editor.getByRole('button', { name: '记录', exact: true }).click();
      assert.equal(await editor.getByLabel('随记日期', { exact: true }).inputValue(), '2025-01-03');
      assert.equal(await editor.getByLabel('数值', { exact: true }).inputValue(), '2.5');
      await editor.getByRole('button', { name: '任务', exact: true }).click();
      accept = true;
      await editor.getByRole('button', { name: '创建任务', exact: true }).click();
      await editor.getByRole('alert').waitFor();
      await editor.getByRole('button', { name: '记录', exact: true }).click();
      assert.equal(await editor.getByLabel('随记日期', { exact: true }).inputValue(), '2025-01-03');
      assert.equal(await editor.getByLabel('数值', { exact: true }).inputValue(), '2.5');
      await editor.getByRole('button', { name: '任务', exact: true }).click();
      await editor.getByRole('button', { name: '创建任务', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      assert.equal(writes.length, 2);
      assert.deepEqual(writes[0], writes[1], 'retry must preserve operation and original entity IDs');
      assert.equal(records.length, 0, 'task creation must not write a record implicitly');
      await toolbar.getByLabel('选择日期', { exact: true }).fill('2025-01-06');
      await toolbar.getByRole('button', { name: '新增', exact: true }).click();
      assert.equal(await editor.getByRole('button', { name: '2025-01-06', exact: true }).getAttribute('aria-pressed'), 'true');
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      await page.getByRole('button', { name: '查看 2025-01-08 的安排', exact: true }).click();
      const sheet = page.locator('dialog[data-day-sheet]');
      await sheet.getByRole('button', { name: '＋ 任务', exact: true }).click();
      assert.equal(await editor.getByRole('button', { name: '2025-01-08', exact: true }).getAttribute('aria-pressed'), 'true');
      await editor.getByRole('button', { name: '记录', exact: true }).click();
      await editor.getByLabel('随记文字', { exact: true }).fill('Record retry');
       await editor.getByRole('button', { name: '保存记录', exact: true }).click();
       await editor.getByRole('button', { name: '保存中…', exact: true }).waitFor();
       assert.equal(await editor.getByRole('button', { name: '取消', exact: true }).isDisabled(), true);
       await page.keyboard.press('Escape');
       assert.equal(await editor.isVisible(), true, 'saving record cannot close');
       while (!releaseRecord) await new Promise(resolve => setTimeout(resolve, 10));
       releaseRecord(); releaseRecord = undefined;
      await editor.getByText(/record offline/).waitFor();
      assert.equal(await editor.getByLabel('随记文字', { exact: true }).inputValue(), 'Record retry');
      assert.equal(await editor.getByRole('button', { name: '取消', exact: true }).isDisabled(), true);
      await page.keyboard.press('Escape');
      assert.equal(await editor.isVisible(), true, 'pending record writer cannot be discarded');
       await editor.getByRole('button', { name: '重试保存与刷新', exact: true }).click();
       while (!releaseRecord) await new Promise(resolve => setTimeout(resolve, 10));
       releaseRecord(); releaseRecord = undefined;
      await editor.waitFor({ state: 'detached' });
      assert.equal(records.length, 2);
      assert.deepEqual(records[0], records[1]);
       for (const close of ['Escape', '取消']) {
         const dismiss = () => close === 'Escape'
           ? page.keyboard.press('Escape')
           : editor.getByRole('button', { name: '取消', exact: true }).click();
         await sheet.getByRole('button', { name: '＋ 任务', exact: true }).click();
         await editor.getByRole('button', { name: '记录', exact: true }).click();
         await editor.getByLabel('随记文字', { exact: true }).fill('Discard record');
         await editor.getByLabel('随记日期', { exact: true }).fill('2025-01-02');
         await editor.getByRole('button', { name: '添加数值', exact: true }).click();
         await editor.getByLabel('数值', { exact: true }).fill('42');
         accept = false; confirmations = 0;
         await dismiss();
         assert.equal(confirmations, 0, `${close} record must not confirm`);
         await editor.waitFor({ state: 'detached' });
         assert.equal(records.length, 2, 'discard must not write or delete persisted records');
         await sheet.getByRole('button', { name: '＋ 任务', exact: true }).click();
         await editor.getByRole('button', { name: '记录', exact: true }).click();
         assert.equal(await editor.getByLabel('随记文字', { exact: true }).inputValue(), '');
         assert.equal(await editor.getByLabel('随记日期', { exact: true }).inputValue(), '2025-01-08');
         assert.equal(await editor.getByLabel('数值', { exact: true }).count(), 0);
         await dismiss();
       }
      await sheet.getByRole('button', { name: '＋ 任务', exact: true }).click();
      await editor.getByRole('button', { name: '记录', exact: true }).click();
      assert.equal(await editor.getByLabel('随记文字', { exact: true }).inputValue(), '');
      assert.deepEqual(errors, []);
      console.log(`plan dialog regressions ${width}px: passed`);
      await page.close();
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
