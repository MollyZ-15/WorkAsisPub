const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await require('esbuild').build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import PlanDialog from './components/taskbook/PlanDialog';
      const creating = location.search.includes('create');
      const month = location.search.includes('month');
      const plan = { id: 'fixture', title: 'Saved task', notes: '', goal: null, parentId: null, state: 'todo', ddl: !month,
        schedule: month ? { precision: 'month', start: '2026-08', end: '2026-10' } : { precision: 'day', start: '2026-09-18', end: '2026-09-20' } };
      createRoot(document.getElementById('root')).render(<PlanDialog plan={plan} creating={creating} synced={creating ? undefined : false}
        onClose={() => { window.closedEditor = true; }} onSave={async value => { window.saved = value; }} />);
    ` }, bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} });' }));
    } }],
  });
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 1280]) {
      for (const scenario of ['edit', 'create', 'month']) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors = [];
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
        await page.route('**/api/**', route => route.fulfill({ json: { collections: [{ url: '/calendar', displayName: 'Personal', kind: 'event' }] } }));
        await page.addInitScript(scenario => {
          sessionStorage.setItem('taskbook:draft:fixture', JSON.stringify({ title: 'Recovered title', notes: 'Recovered notes', ddl: scenario === 'create',
            precision: scenario === 'month' ? 'month' : 'day', start: scenario === 'month' ? '2026-08' : '2026-09-18', end: scenario === 'month' ? '2026-10' : '2026-09-20' }));
        }, scenario);
        await page.goto(`http://127.0.0.1:${server.address().port}/?${scenario}`);
        const editor = page.getByRole('dialog');
        await editor.waitFor();
        assert.equal(await editor.getByLabel('任务名称', { exact: true }).inputValue(), 'Recovered title');
        await editor.getByRole('button', { name: scenario === 'create' ? '创建任务' : '保存任务', exact: true }).click();
        await page.waitForFunction(() => window.saved);
        const saved = await page.evaluate(() => window.saved);
        assert.equal(saved.ddl, scenario === 'edit', 'cached DDL must not override persisted status or enable it for creation');
        assert.deepEqual(saved.schedule, scenario === 'month' ? { precision: 'month', start: '2026-08', end: '2026-10' } : { precision: 'day', start: '2026-09-18', end: '2026-09-20' });
        assert.equal(saved.notes, 'Recovered notes');
        assert.equal(await editor.getByText('高级选项', { exact: true }).count(), 0);
        assert.equal(await editor.getByLabel('DDL', { exact: true }).count(), 0);
        if (scenario === 'edit') {
          await editor.locator('summary').filter({ hasText: '同步到日历' }).click();
          await editor.getByLabel('目标日历').waitFor();
          assert.equal(await editor.getByLabel('开始时间').inputValue(), '09:00');
        }
        assert.deepEqual(errors, []);
        await page.close();
      }
      console.log(`plan dialog dates/draft/calendar ${width}px: passed`);
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
