const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await require('esbuild').build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import ExecutionPanel from './components/taskbook/ExecutionPanel';
      import PlanDialog from './components/taskbook/PlanDialog';
      const date = '2026-10-19';
      const task = { id: 'existing', title: 'Existing', notes: '', goal: null, parentId: null, state: 'todo', schedule: { precision: 'day', start: date, end: date } };
      function App() {
        const [draft, setDraft] = useState(null);
        const [view, setView] = useState('week');
        return <><button onClick={() => setView(view === 'week' ? 'month' : 'week')}>Switch view</button>
          <ExecutionPanel exec={view} today={date} date={date} month="2026-10" plans={[task]} overdue={[]} habitsError={false} busy={location.search.includes('busy')}
            batchDate="" onBatchDate={() => {}} onTab={() => {}} onNavigate={() => {}} onBackToDay={() => {}}
            onPickDate={value => { window.picked = [...(window.picked || []), value]; }}
            onCreateDate={value => { window.created = value; setDraft({ ...task, id: 'new-' + value, title: '', schedule: { precision: 'day', start: value, end: value } }); }}
            onReschedule={() => {}} onManageHabits={() => {}} onRecordEvent={() => {}} renderPlan={() => null} detailHref={() => '#'} />
          {draft && <PlanDialog plan={draft} creating onClose={() => setDraft(null)} onSave={async value => { window.saved = value; setDraft(null); }} />}
        </>;
      }
      createRoot(document.getElementById('root')).render(<App />);
    ` }, bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} });' }));
    } }],
  });
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/app.js' ? 'application/javascript' : 'text/html');
    res.end(req.url === '/app.js' ? bundle.outputFiles[0].text : '<div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.on('dialog', dialog => dialog.accept());
    const url = `http://127.0.0.1:${server.address().port}`;
    await page.goto(url);
    for (const view of ['week', 'month']) {
      if (view === 'month') await page.getByText('Switch view').click();
      const header = page.getByRole('button', { name: '查看 2026-10-20 的安排', exact: true });
      await header.dblclick();
      await page.getByRole('heading', { name: '新增', exact: true }).waitFor({ timeout: 2000 });
      assert.equal(await page.evaluate(() => window.created), '2026-10-20');
      assert.deepEqual(await page.evaluate(() => window.picked || []), []);
      assert.equal(await page.getByRole('button', { name: '任务', exact: true }).getAttribute('aria-pressed'), 'true');
      // 新 UI 没有 type=date 输入框:单日预填 = 日历里该日期格被选中。
      // (弹窗里「任务/记录」模式按钮也带 aria-pressed,不能按全弹窗 pressed 计数)
      const dialog = page.getByRole('dialog');
      assert.equal(await dialog.getByRole('button', { name: '2026-10-20', exact: true }).getAttribute('aria-pressed'), 'true');
      await page.getByRole('button', { name: '记录', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: '记录', exact: true }).getAttribute('aria-pressed'), 'true');
      await page.getByRole('button', { name: '取消', exact: true }).click();
      const blank = page.locator('[data-date="2026-10-21"]');
      await blank.dblclick({ position: { x: 3, y: 3 } });
      await page.getByRole('heading', { name: '新增', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.created), '2026-10-21');
      await page.getByPlaceholder('下一步要做什么？').fill('New task');
      await page.getByRole('button', { name: '创建任务', exact: true }).click();
      await page.getByRole('heading', { name: '新增', exact: true }).waitFor({ state: 'detached' });
      assert.deepEqual(await page.evaluate(() => window.saved.schedule), { precision: 'day', start: '2026-10-21', end: '2026-10-21' });
      assert.equal(await header.count(), 1);
      await page.evaluate(() => { window.created = null; });
      await page.locator('[data-plan-id="existing"]').dblclick();
      await page.waitForTimeout(600);
      assert.equal(await page.evaluate(() => window.created), null);
      await page.evaluate(() => { window.picked = []; });
      await header.click();
      await page.waitForTimeout(600);
      assert.deepEqual(await page.evaluate(() => window.picked), ['2026-10-20']);
      await page.evaluate(() => { window.picked = []; });
      await header.focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => window.picked), ['2026-10-20']);
      await page.evaluate(() => { window.picked = []; });
    }
    await page.goto(url + '?busy');
    await page.getByRole('button', { name: '查看 2026-10-20 的安排', exact: true }).dblclick();
    await page.waitForTimeout(600);
    assert.equal(await page.getByRole('heading', { name: '新增', exact: true }).count(), 0);
    console.log('PASS: week/month double-click dates and blanks, existing items, single click, keyboard, task/record and busy state');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
