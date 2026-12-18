const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const result = await esbuild.build({
    entryPoints: ['tests/taskbook/browser-goal-task-tree-workspace.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router-boundary', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `export const usePathname = () => '/'; export const useRouter = () => ({ refresh() {}, replace() {} }); export const useSearchParams = () => new URLSearchParams(location.search);` }));
    } }],
  });
  const css = await require('./browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(result.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  const goal = { rel: 'goal', id: 'goal', title: '杂七杂八', iconTint: 'violet', year: 2026, status: 'active', progress: { value: 0, current: 0, target: 0 }, metric: { source: 'plans' } };
  let plans = ['parent', 'first', 'second'].map(id => ({
    id, title: id === 'parent' ? 'VDF回复' : id === 'first' ? 'VDF答标完成NAIE' : 'VDF答标回复修改',
    notes: '', goal: { rel: 'goal', id: 'goal' }, parentId: id === 'parent' ? null : 'parent', state: 'todo',
    schedule: { precision: 'day', start: '2026-10-21', end: '2026-10-21' },
  }));
  const writes = [];
  let releaseReorder;
  let reorderGate = new Promise(resolve => { releaseReorder = resolve; });
  let failReorder = false;
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    page.on('dialog', dialog => dialog.accept());
    await page.route('**/api/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      if (req.method() === 'POST' && path === '/api/taskbook') {
        const body = req.postDataJSON(); writes.push(body);
        if (body.command.kind === 'reorder') await reorderGate;
        if (body.command.kind === 'reorder' && failReorder) {
          failReorder = false;
          return route.fulfill({ status: 500, json: { error: '保存失败，请重试' } });
        }
        if (body.command.kind === 'reorder') plans = body.command.plans;
      }
      if (path === '/api/taskbook') return route.fulfill({ json: { document: { version: 1, plans, order: { categories: [], goals: {} }, receipts: {} }, etag: `v${writes.length}`, appleSynced: [], appleEvents: [] } });
      if (path === '/api/goals') return route.fulfill({ json: { goals: [goal] } });
      if (path === '/api/goals/%E6%9D%82%E4%B8%83%E6%9D%82%E5%85%AB' || path.includes('/api/goals/')) return route.fulfill({ json: { goal: { ...goal, taskbookGoalId: 'goal', body: '' }, contributions: [], monthly: [], plans: [] } });
      return route.fulfill({ json: { habits: [], rows: [], events: [], quantities: [], collections: [], sourceRecords: [] } });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?goal=goal`);
    await page.getByRole('heading', { name: '全部任务', exact: true }).waitFor();
    await page.getByRole('button', { name: 'VDF答标回复修改', exact: true }).waitFor();
    const child = page.locator('article[data-plan-id="second"]');
    const target = page.locator('article[data-plan-id="first"]');
    const a = await child.boundingBox(), b = await target.boundingBox();
    const x = a.x + 40, y = a.y + a.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    const preview = page.getByRole('status', { name: '正在移动 VDF答标回复修改' });
    await preview.waitFor();
    assert.equal(await preview.getByText('杂七杂八', { exact: true }).count(), 1);
    assert.equal(await preview.getByText('VDF答标完成NAIE', { exact: true }).count(), 0);
    assert.ok((await preview.boundingBox()).height <= 44);
    await page.screenshot({ path: '/tmp/workasis-child-drag-preview.png' });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: b.y + 3 }] });
    await page.waitForTimeout(100);
    await page.screenshot({ path: '/tmp/workasis-child-drag-target.png' });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => [...document.querySelectorAll('article[data-plan-id]')].map(el => el.dataset.planId).join(',') === 'parent,second,first');
    assert.equal(writes.length, 1, 'the save is still pending while the new order is already visible');
    releaseReorder();
    await page.waitForFunction(() => document.querySelector('li[data-tree-plan-id="second"]')?.getAttribute('draggable') === 'true');
    const reorder = writes.find(write => write.command.kind === 'reorder');
    assert.ok(reorder, 'workspace persists the touch reorder');
    assert.deepEqual(reorder.command.plans.map(plan => plan.id), ['parent', 'second', 'first']);
    assert.equal(reorder.command.plans.find(plan => plan.id === 'second').parentId, 'parent');
    reorderGate = new Promise(resolve => { releaseReorder = resolve; });
    const moved = await child.boundingBox(), intoTarget = await target.boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: moved.x + 40, y: moved.y + moved.height / 2 }] });
    await page.waitForTimeout(500);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: moved.x + 40, y: intoTarget.y + intoTarget.height / 2 }] });
    await page.waitForFunction(() => document.querySelector('li[data-tree-plan-id="first"] > [data-tree-row]')?.dataset.dropZone === 'into');
    await page.screenshot({ path: '/tmp/workasis-child-drag-into-workspace.png' });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => [...document.querySelectorAll('article[data-plan-id]')].map(el => el.dataset.planId).join(',') === 'parent,first,second');
    assert.equal(writes.length, 2, 'reparenting is visible before the delayed save finishes');
    releaseReorder();
    await page.waitForFunction(() => document.querySelector('li[data-tree-plan-id="second"]')?.getAttribute('draggable') === 'true');
    assert.equal(writes[1].command.plans.find(plan => plan.id === 'second').parentId, 'first');
    await child.waitFor();

    reorderGate = new Promise(resolve => { releaseReorder = resolve; });
    failReorder = true;
    const nested = await child.boundingBox(), beforeTarget = await target.boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: nested.x + 40, y: nested.y + nested.height / 2 }] });
    await page.waitForTimeout(500);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: nested.x + 40, y: beforeTarget.y + 3 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => [...document.querySelectorAll('article[data-plan-id]')].map(el => el.dataset.planId).join(',') === 'parent,second,first');
    releaseReorder();
    await page.getByRole('alert').filter({ hasText: '保存失败，请重试' }).waitFor();
    assert.deepEqual(await page.locator('article[data-plan-id]').evaluateAll(rows => rows.map(row => row.dataset.planId)), ['parent', 'first', 'second'], 'a rejected save restores the acknowledged order');
    assert.equal(await page.locator('li[data-tree-plan-id="second"]').evaluate(row => row.parentElement.closest('li').dataset.treePlanId), 'first');
    await cdp.detach();
    console.log('browser-goal-task-tree-workspace: immediate sibling/reparent and failed-save rollback passed');
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exit(1); });
