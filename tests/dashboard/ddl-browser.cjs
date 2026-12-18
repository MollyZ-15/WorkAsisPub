const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

// 0b8176a 把手动加 DDL 的入口收敛到了首页这张卡上：快速输入条上的「加入DDL」勾选框和
// 那套 名称/开始/结束/DDL 的专用对话框都退役了。所以这里只测还活着的东西:卡自己的 +
// 入口(PlanDialog)、今天到期的让位给「今日计划」、上限与展开、日历项只隐藏、父计划守卫。
(async () => {
  const bundle = await esbuild.build({ entryPoints: ['tests/dashboard/ddl-browser.tsx'], bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' }, plugins: [{ name: 'router', setup(build) {
    build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'router', namespace: 'test' }));
    build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const usePathname = () => location.pathname; export const useRouter = () => ({refresh() { window.refreshes = (window.refreshes || 0) + 1; }, replace(href) { history.replaceState(null, "", href); }}); export const useSearchParams = () => new URLSearchParams(location.search);' }));
  } }] });
  const css = await require('postcss')([require('@tailwindcss/postcss')()]).process('@import "tailwindcss" source(none); @source "../../components";', { from: 'tests/dashboard/browser.css' });
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>:root{--card:white;--foreground:#222;--border:#ddd;--muted:#eee;--primary:#7658ba;--muted-foreground:#666}body{margin:0;padding:16px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [width, domain] of [[390, 'life'], [1280, 'life'], [1280, 'work']]) {
      const dashboard = domain === 'work' ? `${origin}/work` : origin;
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(10000);
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      let goalSaved; const writes = []; const preferenceWrites = []; let hidden = []; let fail = false;
      // 卡片的 date 是 2026-09-15;条目排在 09-16 才不会被「今天到期的让给今日计划」筛掉。
      const make = (id, extra = {}) => ({ id, title: id, notes: 'keep', ddl: true, goal: null, parentId: null, state: 'todo', schedule: { precision: 'day', start: '2026-09-16', end: '2026-09-16' }, ...extra });
      const makeGoal = (title, taskbookGoalId, status = 'active', source = 'plans') => ({
        title, taskbookGoalId, rel: `${domain === 'work' ? 'Work' : 'Personal'}/Goals/2026/${title}.md`,
        year: 2026, status, metric: { source }, progress: { value: 0, current: 0, target: 1 },
      });
      const firstGoal = makeGoal('Exam prep', 'g_exam0001');
      const secondGoal = makeGoal('Next goal', 'g_next0001', 'active', domain === 'life' ? 'quantity:q_next0001' : 'plans');
      let plans = [];
      await page.route('**/api/**', async route => {
        const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
        if (path === '/api/settings/reminders') {
          if (request.method() === 'PUT') { const body = request.postDataJSON(); preferenceWrites.push(body); hidden = body.hidden ? [...new Set([...hidden, body.id])] : hidden.filter(id => id !== body.id); return route.fulfill({ json: { ok: true } }); }
          return route.fulfill({ json: { hidden } });
        }
        if (path === '/api/taskbook') {
          assert.equal(url.searchParams.get('domain'), domain);
          if (request.method() === 'POST') {
            const body = request.postDataJSON(); writes.push(body);
            if (fail) { fail = false; return route.fulfill({ status: 500, json: { error: 'Retry me' } }); }
            const c = body.command; const p = plans.find(p => p.id === c.id);
            if (c.kind === 'create') plans.push(c.plan);
            if (c.kind === 'edit') Object.assign(p, c.patch);
            if (c.kind === 'state') p.state = c.state;
            if (c.kind === 'remove') plans = plans.filter(plan => plan.id !== c.id);
          }
          return route.fulfill({ json: { document: { plans, version: 1, receipts: {}, order: { categories: [], goals: {} } }, etag: `v${writes.length}`, appleEvents: ['calendar'], appleSynced: ['calendar', 'local-synced'] } });
        }
        if (path === '/api/goals' && request.method() === 'PUT') { goalSaved = request.postDataJSON(); return route.fulfill({ json: { ok: true } }); }
        if (path === '/api/goals') {
          assert.equal(url.searchParams.get('domain'), domain);
          return route.fulfill({ json: { goals: [firstGoal, secondGoal, makeGoal('Old goal', 'g_old00001', 'archived')] } });
        }
        if (path === '/api/quantities/definitions') return route.fulfill({ json: { quantities: [] } });
        return route.fulfill({ json: { habits: [], collections: [], rows: [] } });
      });

      plans = [];
      await page.goto(dashboard);
      await page.getByText('暂无近期 DDL', { exact: false }).waitFor();
      const add = page.getByRole('button', { name: '添加DDL', exact: true });
      assert.equal(await add.getAttribute('title'), '添加DDL');
      await add.click();
      // 卡片这个 + 不传 creating,所以弹窗沿用的是编辑态的壳标题与「保存任务」按钮——
      // 认名字会撞上这处历史命名,这里按未命名对话框定位。
      const dialog = page.getByRole('dialog');
      const submit = dialog.getByRole('button', { name: '保存任务', exact: true });
      // 入口处已经决定了这是条 DDL,弹窗里不再有勾选框,日期默认落在卡片的那一天。
      assert.equal(await dialog.getByRole('button', { name: '2026-09-15', exact: true }).getAttribute('aria-pressed'), 'true');
      await dialog.getByLabel('任务名称', { exact: true }).fill(' Future exam ');
      await dialog.getByRole('button', { name: '2026-09-17', exact: true }).click();
      const goalPicker = dialog.getByRole('combobox', { name: '关联目标', exact: true });
      await goalPicker.selectOption(firstGoal.rel, { timeout: 2000 });
      assert.equal(await goalPicker.locator('option', { hasText: 'Old goal' }).count(), 0);
      fail = true;
      await submit.click();
      await dialog.getByRole('alert').waitFor();
      assert.equal(await dialog.getByLabel('任务名称', { exact: true }).inputValue(), ' Future exam ');
      assert.equal(await goalPicker.inputValue(), firstGoal.rel);
      assert.equal(await dialog.getByRole('button', { name: '2026-09-17', exact: true }).getAttribute('aria-pressed'), 'true');
      await submit.click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(writes[0], writes[1], 'retry preserves plan ID and operation ID');
      assert.equal(writes[1].command.kind, 'create');
      assert.equal(plans.length, 1);
      assert.equal(plans[0].title, 'Future exam');
      assert.equal(plans[0].ddl, true);
      assert.deepEqual(plans[0].goal, { rel: firstGoal.rel, id: firstGoal.taskbookGoalId });
      assert.deepEqual(plans[0].schedule, { precision: 'day', start: '2026-09-17', end: '2026-09-17' });
      await page.getByRole('status').filter({ hasText: '已保存到任务本' }).waitFor();
      assert.match(await page.getByRole('status').innerText(), /加入近期 DDL/);
      await page.getByRole('button', { name: '编辑 Future exam', exact: true }).waitFor();
      // 今天到期的交给「今日计划」,这张卡不再重复列,提示语也说清楚去哪儿找。
      await add.click();
      await dialog.getByLabel('任务名称', { exact: true }).fill('Today exam');
      await submit.click();
      await dialog.waitFor({ state: 'detached' });
      assert.match(await page.getByRole('status').innerText(), /今天到期.*今日计划/);
      assert.notEqual(plans[0].id, plans[1].id);
      assert.equal(await page.getByRole('button', { name: '编辑 Today exam', exact: true }).count(), 0);
      await page.getByRole('button', { name: '编辑 Future exam', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      writes.length = 0;
      plans = [make('calendar', { ddl: false }), make('local-synced', { ddl: false }), ...Array.from({ length: 6 }, (_, i) => make(`task-${i}`))];
      await page.goto(dashboard);
      await page.getByText('还有 4 项，查看全部').waitFor();
      assert.equal(await page.locator('li').count(), 3);
      // 日历同步来的日程只能隐藏;本地未同步的计划既没有 DDL 也不是日程,压根不进这张卡。
      assert.equal(await page.getByRole('button', { name: '完成 calendar', exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: '编辑 calendar', exact: true }).count(), 0);
      assert.equal(await page.getByText('local-synced', { exact: true }).count(), 0);
      const calendarTitle = await page.getByText('calendar', { exact: true }).boundingBox();
      const manualTitle = await page.getByText('task-0', { exact: true }).boundingBox();
      assert.equal(calendarTitle.x, manualTitle.x, 'calendar and manual row titles share a column');
      await page.getByRole('button', { name: '隐藏 calendar 提醒', exact: true }).click();
      await page.getByText('已隐藏 1 项，查看全部可恢复').waitFor();
      assert.equal(writes.length, 0, '隐藏用偏好接口,不动任务本');
      await page.reload(); await page.getByText('已隐藏 1 项，查看全部可恢复').waitFor();
      await page.getByRole('button', { name: '查看全部', exact: true }).click();
      await page.getByRole('button', { name: '恢复 calendar 提醒', exact: true }).click();
      await page.getByRole('button', { name: '隐藏 calendar 提醒', exact: true }).waitFor();
      assert.deepEqual(preferenceWrites, [{ id: 'calendar', hidden: true }, { id: 'calendar', hidden: false }]);

      // 有子计划的父条目,完成状态由子计划决定,按钮禁用。
      plans = [make('parent'), make('child', { parentId: 'parent', state: 'cancelled' })];
      await page.reload(); await page.getByRole('button', { name: '完成 parent', exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: '完成 parent', exact: true }).isDisabled(), true);
      await page.getByRole('button', { name: '编辑 parent', exact: true }).click();
      assert.equal(await dialog.getByRole('button', { name: '删除计划', exact: true }).isDisabled(), true);
      await dialog.getByRole('button', { name: '取消', exact: true }).click();

      // 卡片上的编辑走 PlanDialog:改期要保留 DDL 标记,失败重试复用同一份操作凭据。
      writes.length = 0;
      plans = Array.from({ length: 3 }, (_, i) => make(`task-${i}`));
      await page.reload();
      await page.getByRole('button', { name: '编辑 task-0', exact: true }).click();
      await goalPicker.selectOption(secondGoal.rel);
      if (domain === 'life') await dialog.getByLabel('任务数量', { exact: true }).fill('3');
      await dialog.getByRole('button', { name: '2026-09-16', exact: true }).click();
      await dialog.getByRole('button', { name: '2026-09-18', exact: true }).click();
      fail = true;
      await dialog.getByRole('button', { name: '保存任务', exact: true }).click();
      await dialog.getByRole('alert').waitFor();
      assert.equal(await dialog.getByRole('button', { name: '2026-09-18', exact: true }).getAttribute('aria-pressed'), 'true');
      await dialog.getByRole('button', { name: '保存任务', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(writes[0].operationId, writes[1].operationId);
      assert.equal(plans.find(p => p.id === 'task-0').schedule.end, '2026-09-18');
      assert.equal(plans.find(p => p.id === 'task-0').ddl, true, '编辑不该顺手把 DDL 标记抹掉');
      assert.deepEqual(plans.find(p => p.id === 'task-0').goal, { rel: secondGoal.rel, id: secondGoal.taskbookGoalId });
      if (domain === 'life') assert.equal(plans.find(p => p.id === 'task-0').amount, 3);
      await page.getByRole('button', { name: '编辑 task-0', exact: true }).click();
      assert.equal(await goalPicker.inputValue(), secondGoal.rel);
      const remove = dialog.locator('header').getByRole('button', { name: '删除计划', exact: true });
      assert.equal(await remove.isVisible(), true);
      page.once('dialog', prompt => prompt.dismiss());
      await remove.click();
      assert.equal(plans.some(p => p.id === 'task-0'), true);
      page.once('dialog', prompt => prompt.accept());
      await remove.click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(writes.at(-1).command, { kind: 'remove', id: 'task-0' });
      await page.getByRole('button', { name: '编辑 task-0', exact: true }).waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      await page.goto(`${dashboard}/?fixture=goals`);
      await page.getByRole('button', { name: '目标，点击排序', exact: true }).click();
      assert.deepEqual(await page.locator('a').allTextContents(), ['Alpha', 'Bravo']);
      await page.getByRole('button', { name: '编辑目标 Alpha', exact: true }).click();
      const goalDialog = page.getByRole('dialog');
      await goalDialog.waitFor();
      assert.equal(await page.locator('a button').count(), 0);
      await goalDialog.getByPlaceholder('如:绘画10次、读完12本书').fill('Alpha edited');
      await goalDialog.getByRole('button', { name: '保存', exact: true }).click();
      await goalDialog.waitFor({ state: 'detached' });
      assert.equal(goalSaved.originalTitle, 'Alpha'); assert.equal(goalSaved.progress, 42);
      assert.ok(await page.evaluate(() => window.refreshes > 0));
      assert.deepEqual(await page.locator('a').allTextContents(), ['Alpha', 'Bravo']);
      assert.deepEqual(errors, []);
      console.log(`PASS ${domain} ${width}px: DDL 新增关联目标、编辑改关联、删除确认、重试、日历隐藏/恢复、目标编辑与排序`);
      await page.close();
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
