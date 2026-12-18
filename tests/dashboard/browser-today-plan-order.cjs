const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ['tests/dashboard/browser-today-plan-order.tsx'],
    bundle: true,
    write: false,
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{
      name: 'router-boundary',
      setup(build) {
        build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
        build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
          contents: `export const usePathname = () => '/'; export const useRouter = () => ({ refresh() {}, replace() {}, push() {} }); export const useSearchParams = () => new URLSearchParams();`,
        }));
      },
    }],
  });
  const css = await require('../taskbook/browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    if (req.url === '/style.css') {
      res.setHeader('content-type', 'text/css');
      return res.end(css.css);
    }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const make = (id, title, state = 'todo', completedAt) => ({
    id,
    title,
    notes: '',
    goal: null,
    parentId: null,
    state,
    ...(completedAt ? { completedAt } : {}),
    schedule: { precision: 'day', start: '2026-09-15', end: '2026-09-15' },
  });
  let plans = [
    make('done0', '已完成任务', 'done', '2026-09-15T01:00:00.000Z'),
    make('a', 'A任务'),
    make('b', 'B任务'),
    make('c', 'C任务'),
  ];
  const writes = [];
  const browser = await chromium.launch({ headless: true });
  let releaseReads = () => {};
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const errors = [];
    let taskbookGetGate;
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/taskbook') {
        if (request.method() === 'POST') {
          const body = request.postDataJSON();
          writes.push(body);
          if (body.command.kind === 'state') {
            const plan = plans.find(item => item.id === body.command.id);
            plan.state = body.command.state;
            if (body.command.state === 'done') plan.completedAt = '2026-09-15T02:00:00.000Z';
            else delete plan.completedAt;
          }
        } else if (taskbookGetGate) await taskbookGetGate;
        return route.fulfill({
          json: {
            document: {
              version: 1,
              plans,
              order: { categories: [], goals: {} },
              receipts: {},
            },
            etag: `v${writes.length}`,
            appleEvents: [],
            appleSynced: [],
          },
        });
      }
      if (path === '/api/goals') return route.fulfill({ json: { goals: [] } });
      if (path === '/api/caldav') return route.fulfill({ json: { collections: [] } });
      return route.fulfill({ json: { habits: [], rows: [], events: [], quantities: [], collections: [] } });
    });

    const origin = `http://127.0.0.1:${server.address().port}`;
    const rowIds = () => page.locator('li[data-today-plan-id]').evaluateAll(
      rows => rows.map(row => row.dataset.todayPlanId),
    );
    await page.goto(origin);
    await page.waitForFunction(
      () => [...document.querySelectorAll('li[data-today-plan-id]')]
        .map(row => row.dataset.todayPlanId).join(',') === 'a,b,c,done0',
    );

    // A quick tap still opens the editor; only holding the row starts sorting.
    await page.getByText('A任务', { exact: true }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    const cTitle = await page.getByText('C任务', { exact: true }).boundingBox();
    const aRow = await page.locator('li[data-today-plan-id="a"]').boundingBox();
    assert.ok(cTitle && aRow);
    const cdp = await page.context().newCDPSession(page);
    const start = { x: cTitle.x + cTitle.width / 2, y: cTitle.y + cTitle.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: start.x, y: start.y }],
    });
    await page.getByRole('status', { name: '正在移动 C任务' }).waitFor();
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: start.x, y: aRow.y + 3 }],
    });
    await page.waitForFunction(
      () => document.querySelector('li[data-today-plan-id="a"]')?.dataset.dropPosition === 'before',
    );
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(
      () => [...document.querySelectorAll('li[data-today-plan-id]')]
        .map(row => row.dataset.todayPlanId).join(',') === 'c,a,b,done0',
    );
    assert.deepEqual(await rowIds(), ['c', 'a', 'b', 'done0']);
    assert.deepEqual(
      await page.evaluate(() => JSON.parse(localStorage.getItem('workasis:dashboard-plan-order:life'))),
      ['done0', 'c', 'a', 'b'],
    );
    assert.equal(writes.filter(write => write.command.kind === 'reorder').length, 0);

    await page.reload();
    await page.waitForFunction(
      () => [...document.querySelectorAll('li[data-today-plan-id]')]
        .map(row => row.dataset.todayPlanId).join(',') === 'c,a,b,done0',
    );

    taskbookGetGate = new Promise(resolve => { releaseReads = resolve; });
    await page.getByRole('button', { name: 'C任务 完成', exact: true }).click();
    await page.waitForFunction(
      () => [...document.querySelectorAll('li[data-today-plan-id]')]
        .map(row => row.dataset.todayPlanId).join(',') === 'a,b,done0,c',
      undefined, { timeout: 2500 },
    );
    releaseReads();
    assert.deepEqual(await rowIds(), ['a', 'b', 'done0', 'c']);
    assert.deepEqual(
      writes.map(write => write.command.kind),
      ['state'],
      'completion uses the normal taskbook state write; homepage sorting stays local',
    );

    await page.getByRole('button', { name: 'C任务 完成', exact: true }).click();
    await page.waitForFunction(
      () => [...document.querySelectorAll('li[data-today-plan-id]')]
        .map(row => row.dataset.todayPlanId).join(',') === 'c,a,b,done0',
    );
    assert.deepEqual(await rowIds(), ['c', 'a', 'b', 'done0']);

    // Mouse long-press uses the same pointer path as touch.
    const bTitle = await page.getByText('B任务', { exact: true }).boundingBox();
    const cRow = await page.locator('li[data-today-plan-id="c"]').boundingBox();
    assert.ok(bTitle && cRow);
    await page.mouse.move(bTitle.x + bTitle.width / 2, bTitle.y + bTitle.height / 2);
    await page.mouse.down();
    await page.getByRole('status', { name: '正在移动 B任务' }).waitFor();
    await page.mouse.move(bTitle.x + bTitle.width / 2, cRow.y + 3);
    await page.mouse.up();
    await page.waitForFunction(
      () => [...document.querySelectorAll('li[data-today-plan-id]')]
        .map(row => row.dataset.todayPlanId).join(',') === 'b,c,a,done0',
    );
    assert.deepEqual(await rowIds(), ['b', 'c', 'a', 'done0']);
    assert.deepEqual(errors, []);
    await cdp.detach();
    console.log('browser-today-plan-order: long-press reorder, local persistence, and completed-last passed');
  } finally {
    releaseReads();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
