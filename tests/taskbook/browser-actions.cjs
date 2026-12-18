const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const result = await esbuild.build({
    entryPoints: ['tests/taskbook/browser-actions.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router-boundary', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() { window.refreshes = (window.refreshes || 0) + 1; }, replace(href) { history.replaceState(null, '', href); window.destination = href; } }); export const useSearchParams = () => new URLSearchParams(location.search);` }));
    } }],
  });
  const css = await require('./browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(result.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;padding:16px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true, isMobile: width === 390 });
      page.setDefaultTimeout(10000);
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      // 窄屏目标导轨收在「目标与冒险池」开关后面(#taskbook-goal-navigation 带 hidden md:block)。
      const openRail = async () => { if (width < 768) await page.getByRole('button', { name: '目标与冒险池' }).click(); };
      // scrollIntoViewIfNeeded 的 scroll 事件下一帧才派发;夹具自己造成的滚动先落地,
      // 别让它混进菜单「滚走了就关」的判断。
      const settleScroll = () => page.evaluate(() => new Promise(resolve => {
        let timer = setTimeout(resolve, 400);
        const onScroll = () => { clearTimeout(timer); timer = setTimeout(() => { window.removeEventListener('scroll', onScroll, true); resolve(); }, 120); };
        window.addEventListener('scroll', onScroll, true);
      }));
      let accept = true; page.on('dialog', d => accept ? d.accept() : d.dismiss());
      const plan = { id: 'leaf', title: 'Read plan', notes: 'notes', goal: null, parentId: null, state: 'todo', schedule: { precision: 'day', start: '2026-09-15', end: '2026-09-17' } };
      let plans = [structuredClone(plan)];
      let fail = false; let deletes = 0; const writes = [];
      let goals = [];
      let order = { categories: [], goals: {} };
      let lostDelete = false;
      let replacement = false;
      let failedReconciliation = false;
      await page.route('**/api/**', async route => {
        const req = route.request(); const url = new URL(req.url()); const path = url.pathname;
        if (req.method() === 'DELETE') {
          deletes++; assert.equal(path, '/api/goals/Read'); assert.equal(url.search, '?year=2026&domain=life');
          await new Promise(r => setTimeout(r, 200));
          if (lostDelete) {
            lostDelete = false;
            goals = replacement === 'retained' ? goals : replacement ? [{ ...goals[0], taskbookGoalId: 'replacement' }] : [];
            return route.abort('failed');
          }
          if (deletes > 1) goals = [];
          return route.fulfill({ status: deletes === 1 ? 500 : 200, json: deletes === 1 ? { error: 'Delete unavailable' } : { ok: true } });
        }
        if (req.method() === 'POST' && path === '/api/taskbook') {
          const body = req.postDataJSON(); writes.push(body);
          await new Promise(r => setTimeout(r, 200));
          if (fail) { fail = false; return route.fulfill({ status: 500, json: { error: 'Write unavailable' } }); }
          const c = body.command;
          if (c.kind === 'order') order = c.order;
          if (c.kind === 'remove') plans = plans.filter(p => p.id !== c.id);
          if (c.kind === 'schedule') for (const change of c.changes) plans.find(p => p.id === change.id).schedule = change.schedule;
          if (c.kind === 'edit') Object.assign(plans.find(p => p.id === c.id), c.patch);
          if (c.kind === 'state') plans.find(p => p.id === c.id).state = c.state;
          if (c.kind === 'claim') Object.assign(plans.find(p => p.id === c.id), { schedule: c.schedule, goal: c.goal, inPool: false, fromPool: true });
        }
        if (path === '/api/taskbook') return route.fulfill({ json: { document: { version: 1, plans, order, receipts: {} }, etag: `v${writes.length}`, appleSynced: [], appleEvents: [] } });
        if (path === '/api/goals') return route.fulfill({ json: { goals } });
        if (path === '/api/goals/Read') {
          if (failedReconciliation) return route.fulfill({ status: 503, json: { error: 'Read unavailable' } });
          if (!goals.length) return route.fulfill({ status: 404, json: { error: '目标不存在' } });
          return route.fulfill({ json: { goal: { ...goals[0], body: '' }, contributions: [], monthly: [], plans: [] } });
        }
        if (path === '/api/quantities/definitions') return route.fulfill({ json: { quantities: [] } });
        if (path === '/api/caldav') return route.fulfill({ json: { collections: [] } });
        return route.fulfill({ json: { habits: [], rows: [], events: [] } });
      });
      await page.goto(origin);
      const more = page.getByRole('button', { name: '更多操作', exact: true });
      await more.waitFor();
      assert.equal(await more.count(), 1); assert.equal(await more.textContent(), '...');
      assert.equal(await page.locator('li').getByRole('button').count(), 2, 'only completion and more visible');
      await more.click();
      await page.getByRole('button', { name: '关闭更多操作', exact: true }).click({ position: { x: 2, y: 2 } });
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      await more.click();
      await page.keyboard.press('Escape');
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      await more.click(); await page.getByRole('button', { name: '编辑', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('任务名称', { exact: true }).fill('Draft kept');
      assert.equal(await dialog.getByText('高级选项', { exact: true }).count(), 0);
      fail = true;
      await dialog.getByRole('button', { name: '删除计划', exact: true }).click();
      await page.keyboard.press('Escape'); assert.equal(await dialog.isVisible(), true);
      await dialog.getByRole('alert').waitFor();
      assert.equal(await dialog.getByLabel('任务名称', { exact: true }).inputValue(), 'Draft kept');
      await dialog.getByRole('button', { name: '删除计划', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(writes[0].operationId, writes[1].operationId, 'failed deletes reuse taskbook receipt');
      assert.deepEqual(writes[1].command, { kind: 'remove', id: 'leaf' });

      plans = [structuredClone(plan)]; await page.goto(origin); await more.click();
      await page.getByRole('button', { name: '编辑', exact: true }).click();
      await dialog.getByRole('button', { name: '2026-09-15', exact: true }).click();
      await dialog.getByRole('button', { name: '2026-09-20', exact: true }).click();
       await dialog.getByRole('button', { name: '保存任务', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(writes.at(-1).command.patch.schedule, { precision: 'day', start: '2026-09-15', end: '2026-09-20' });

      plans = [structuredClone(plan)]; await page.goto(origin); await more.click();
      accept = false; await page.getByRole('button', { name: '取消排期', exact: true }).click();
      assert.equal(writes.length, 3, 'cancel confirmation does not mutate');
      accept = true; await page.getByRole('button', { name: '取消排期', exact: true }).click();
      const destination = page.getByRole('link', { name: '未排期', exact: true }); await destination.waitFor();
      assert.deepEqual(writes.at(-1).command, { kind: 'schedule', changes: [{ id: 'leaf', schedule: { precision: 'none' } }] });
      const href = await destination.getAttribute('href');
      const target = new URL(href, origin); target.searchParams.set('fixture', 'workspace');
      await page.goto(target.href);
      await page.locator('#unscheduled').waitFor(); await page.getByRole('button', { name: 'Read plan', exact: true }).waitFor();

      plans = [{ ...plan, id: 'parent' }, { ...plan, id: 'finished-child', parentId: 'parent', state: 'done', schedule: { precision: 'none' } }];
      await page.goto(origin); await more.click();
      assert.equal(await page.getByRole('button', { name: 'Read plan 完成', exact: true }).isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: '删除计划', exact: true }).isDisabled(), true);
      await page.getByText('包含子计划', { exact: false }).waitFor();

      const longTitle = 'A long pool title '.repeat(35), longNotes = 'Full notes line\n'.repeat(25);
      plans = Array.from({ length: 24 }, (_, i) => ({ ...plan, id: `pool-${i}`, title: i === 23 ? longTitle : `Pool ${i}`, notes: i === 23 ? longNotes : 'notes', inPool: true, schedule: { precision: 'none' } }));
      await page.goto(`${origin}/?fixture=workspace&rail=pool`);
      await openRail();
      const rail = page.getByRole('complementary');
      await rail.waitFor();
      const poolList = rail.getByRole('region', { name: '冒险池列表' });
      await poolList.waitFor();
      const inputTop = (await rail.getByLabel('丢个想法进池').boundingBox()).y;
      const tabsTop = (await rail.getByRole('navigation').boundingBox()).y;
      const drawTop = (await rail.getByRole('button', { name: '🎲 抽一个' }).boundingBox()).y;
      assert.ok(await poolList.evaluate(el => el.scrollHeight > el.clientHeight && el.clientHeight > 100));
      await poolList.evaluate(el => { el.scrollTop = el.scrollHeight; });
      assert.equal((await rail.getByLabel('丢个想法进池').boundingBox()).y, inputTop);
      assert.equal((await rail.getByRole('navigation').boundingBox()).y, tabsTop);
      assert.equal((await rail.getByRole('button', { name: '🎲 抽一个' }).boundingBox()).y, drawTop);
      assert.ok(await poolList.locator('p').filter({ hasText: longTitle }).evaluate(el => el.clientHeight < el.scrollHeight));
      assert.ok((await rail.boundingBox()).height <= 900 - 48);
      const lastMore = rail.getByRole('button', { name: '更多操作', exact: true }).last();
      await lastMore.scrollIntoViewIfNeeded();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await settleScroll();
      await lastMore.click();
      const editPool = page.getByRole('button', { name: '编辑', exact: true });
      for (const name of ['领取', '编辑', '删除计划']) {
        assert.equal(await page.getByRole('button', { name, exact: true }).evaluate(el => {
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }), true, `${name} must be visible and clickable`);
      }
      assert.equal(await editPool.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), true, 'pool edit must be hit-testable at the scrolled rail bottom');
      await page.keyboard.press('Escape');
      assert.equal(await lastMore.evaluate(el => el === document.activeElement), true);
      await lastMore.click();
      await page.setViewportSize({ width, height: 880 });
      await page.waitForFunction(() => !document.querySelector('[aria-expanded="true"][aria-label="更多操作"]'));
      await lastMore.click();
      await rail.evaluate(el => {
        el.querySelector('[aria-label="冒险池列表"]').scrollTop -= 40;
      });
      await page.waitForFunction(() => !document.querySelector('[aria-expanded="true"][aria-label="更多操作"]'));
      await lastMore.scrollIntoViewIfNeeded();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await settleScroll();
      await lastMore.click();
      await editPool.click();
      assert.equal(await dialog.getByLabel('任务名称', { exact: true }).inputValue(), longTitle);
      assert.equal(await dialog.locator('textarea').inputValue(), longNotes);
      const beforeEdit = writes.length;
      await dialog.getByLabel('任务名称', { exact: true }).fill('Pool renamed');
       await dialog.getByRole('button', { name: '保存任务', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(writes.length, beforeEdit + 1);
      assert.deepEqual(writes.at(-1).command, { kind: 'edit', id: 'pool-23', patch: { title: 'Pool renamed', notes: longNotes, schedule: { precision: 'none' }, ddl: false } });
      assert.equal(plans.at(-1).inPool, true);
      assert.equal(plans.at(-1).fromPool, undefined);

      plans = [{ ...plan, inPool: true, schedule: { precision: 'none' } }];
      await page.goto(`${origin}/?fixture=workspace&rail=pool`);
      await openRail();
      const pool = page.getByRole('complementary'); await pool.getByRole('button', { name: '更多操作', exact: true }).click();
      await page.getByRole('button', { name: '领取', exact: true }).waitFor();
      await page.getByRole('button', { name: '编辑', exact: true }).waitFor();
      await page.getByRole('button', { name: '领取', exact: true }).click();
      await pool.getByRole('button', { name: '选日期', exact: true }).click();
      await pool.getByLabel('领取日期').fill('2026-10-03'); fail = true;
      await pool.getByRole('button', { name: '领取', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: 'Write unavailable' }).waitFor();
      assert.equal(await pool.getByLabel('领取日期').inputValue(), '2026-10-03', 'failed claim retains date draft');
      await pool.getByRole('button', { name: '领取', exact: true }).click();
      await pool.getByText('池子是空的。', { exact: false }).waitFor();
      assert.equal(writes.at(-1).operationId, writes.at(-2).operationId);
      plans = [{ ...plan, inPool: true, schedule: { precision: 'none' } }];
      await page.goto(`${origin}/?fixture=workspace&rail=pool`);
      await openRail();
      await pool.getByRole('button', { name: '更多操作', exact: true }).click();
      await page.getByRole('button', { name: '编辑', exact: true }).click();
      await dialog.getByLabel('任务名称', { exact: true }).fill('Edited pool');
       await dialog.getByRole('button', { name: '保存任务', exact: true }).click();
      await dialog.waitFor({ state: 'detached' }); await pool.getByText('Edited pool', { exact: true }).waitFor();
      await pool.getByRole('button', { name: '更多操作', exact: true }).click();
      await page.getByRole('button', { name: '删除计划', exact: true }).click();
      await pool.getByText('池子是空的。', { exact: false }).waitFor();

      goals = [{ rel: 'Personal/Goals/2026/Read.md', title: 'Read', year: 2026, status: 'active', progress: { value: 0, current: 0, target: 0 } }];
      await page.goto(`${origin}/?fixture=goal`);
      await dialog.getByPlaceholder('如:绘画10次、读完12本书').fill('Renamed draft');
      await dialog.getByRole('button', { name: '删除目标', exact: true }).click(); assert.equal(deletes, 0);
      await dialog.getByRole('button', { name: '确认删除目标', exact: true }).click();
      await page.keyboard.press('Escape'); assert.equal(await dialog.isVisible(), true);
      await dialog.getByRole('alert').filter({ hasText: 'Delete unavailable' }).waitFor();
      assert.equal(goals.length, 1, 'server rejection leaves the existing goal intact');
      assert.equal(await page.evaluate(() => window.refreshes || 0), 0, 'server error does not run success cleanup');
      assert.equal(await dialog.getByPlaceholder('如:绘画10次、读完12本书').inputValue(), 'Renamed draft');
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await dialog.getByRole('button', { name: '确认删除目标', exact: true }).click();
      await dialog.waitFor({ state: 'detached' }); assert.equal(deletes, 2);
      assert.ok(await page.evaluate(() => window.refreshes > 0));

      goals = [{ rel: 'Personal/Goals/2026/Read.md', title: 'Read', year: 2026, status: 'active', progress: { value: 0, current: 0, target: 0 } }];
      await page.goto(`${origin}/?fixture=workspace&goal=${encodeURIComponent(goals[0].rel)}`);
      await page.getByRole('button', { name: '编辑目标', exact: true }).click();
      await dialog.getByRole('button', { name: '删除目标', exact: true }).click();
      await dialog.getByRole('button', { name: '确认删除目标', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      await page.waitForFunction(() => window.destination && new URL(window.destination, location.origin).searchParams.get('goal') === '');
      assert.equal(await page.getByRole('button', { name: '编辑目标', exact: true }).count(), 0);
      for (const replaced of [false, true, 'retained']) {
        goals = [{ rel: 'Personal/Goals/2026/Read.md', title: 'Read', year: 2026, taskbookGoalId: 'original', status: 'active', progress: { value: 0, current: 0, target: 0 } }];
        replacement = replaced;
        await page.goto(`${origin}/?fixture=workspace&goal=${encodeURIComponent(goals[0].rel)}`);
        await page.getByRole('button', { name: '编辑目标', exact: true }).click();
        await dialog.getByPlaceholder('如:绘画10次、读完12本书').fill('Uncertain draft');
        await dialog.getByRole('button', { name: '删除目标', exact: true }).click();
        lostDelete = true;
        await dialog.getByRole('button', { name: '确认删除目标', exact: true }).click();
        await dialog.getByRole('alert').waitFor();
        const attempts = deletes;
        failedReconciliation = true;
        await dialog.getByRole('button', { name: '确认删除目标', exact: true }).click();
        await dialog.getByRole('alert').filter({ hasText: 'Read unavailable' }).waitFor();
        assert.equal(deletes, attempts, 'uncertain retries must not repeat title-based DELETE');
        assert.equal(await dialog.isVisible(), true);
        failedReconciliation = false;
        await dialog.getByRole('button', { name: '确认删除目标', exact: true }).click();
        if (replaced) {
          await dialog.getByRole('alert').filter({ hasText: '重新加载' }).waitFor();
          assert.equal(goals[0].taskbookGoalId, replaced === 'retained' ? 'original' : 'replacement');
          assert.equal(await dialog.getByPlaceholder('如:绘画10次、读完12本书').inputValue(), 'Uncertain draft');
        } else {
          await dialog.waitFor({ state: 'detached' });
          await page.waitForFunction(() => window.destination && new URL(window.destination, location.origin).searchParams.get('goal') === '');
          assert.ok(await page.evaluate(() => window.refreshes > 0));
        }
        assert.equal(deletes, attempts);
      }
      goals = ['Alpha', 'Beta', 'Gamma', ...Array.from({length: 14}, (_, i) => `Group ${i}`), ''].map((category, i) => ({ rel: `goal-${i}`, title: `Goal ${i}`, category, year: 2026, status: 'active', progress: { value: 0 } }));
      order = { categories: goals.map(g => g.category).filter(Boolean), goals: {} };
      await page.goto(`${origin}/?fixture=workspace`);
      await openRail();
      const summary = name => page.locator('summary').filter({ hasText: new RegExp(`^${name}$`) });
      await summary('Alpha').waitFor();
      assert.ok((await summary('Alpha').boundingBox()).height <= 36);
      const stationaryWrites = writes.length;
      const stationary = await summary('Alpha').boundingBox();
      await page.mouse.move(stationary.x + 40, stationary.y + 16);
      await page.mouse.down(); await page.waitForTimeout(650); await page.mouse.up();
      await page.waitForTimeout(300);
      assert.equal(writes.length, stationaryWrites, 'stationary hold must not reorder');
      const dragCategory = async (hold, cancel = false) => {
        const a = await summary('Alpha').boundingBox(), b = await summary('Gamma').boundingBox();
        const x = a.x + 40, y = a.y + a.height / 2, end = b.y + b.height;
        if (width === 390) {
          const cdp = await page.context().newCDPSession(page);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{x, y}] });
          await page.waitForTimeout(hold ? 600 : 30);
          for (let i = 1; i <= 8; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{x, y: y + (end-y)*i/8}] });
            await page.waitForTimeout(30);
          }
          await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
          await cdp.detach();
        } else {
          await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(600);
          await page.mouse.move(x, end, { steps: 8 }); await page.mouse.up();
        }
      };
      if (width === 390) {
        const before = writes.length;
        await dragCategory(false); await page.waitForTimeout(650);
        assert.equal(writes.length, before, 'scroll before hold must cancel reorder');
        await page.goto(`${origin}/?fixture=workspace`); await openRail(); await summary('Alpha').waitFor();
        await dragCategory(true, true); assert.equal(writes.length, before, 'cancel does not save');
      }
      await page.goto(`${origin}/?fixture=workspace`); await openRail(); await summary('Alpha').waitFor();
      await dragCategory(true);
      await page.waitForFunction(() => document.querySelector('summary')?.textContent === 'Beta');
      assert.deepEqual(order.categories.slice(0, 3), ['Beta', 'Gamma', 'Alpha']);
      assert.equal(await page.getByRole('button', { name: 'Goal 0 上移' }).count(), 0);
      assert.equal(await summary('Alpha').evaluate(el => el.parentElement.open), true, 'release must not collapse');
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('summary')?.textContent === 'Alpha');
      assert.deepEqual(order.categories.slice(0, 3), ['Alpha', 'Beta', 'Gamma']);
      await dragCategory(true);
      await page.waitForFunction(() => document.querySelector('summary')?.textContent === 'Beta');
      await page.goto(`${origin}/?fixture=workspace`); await openRail(); await summary('Beta').waitFor();
      assert.equal(await page.locator('summary').first().textContent(), 'Beta');
      assert.equal(await page.locator('summary').last().textContent(), '未分类');
      await summary('Beta').click();
      assert.equal(await summary('Beta').evaluate(el => el.parentElement.open), false, 'ordinary tap toggles');
      if (width === 390) {
        const before = writes.length;
        await summary('Alpha').scrollIntoViewIfNeeded();
        const startScroll = await page.evaluate(() => window.scrollY);
        const a = await summary('Alpha').boundingBox();
        const edge = await page.evaluate(() => window.innerHeight - 10);
        const cdp = await page.context().newCDPSession(page);
        const x = a.x + 40, y = a.y + a.height / 2;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{x, y}] });
        await page.waitForTimeout(600);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{x, y: edge}] });
        await page.waitForFunction(start => window.scrollY > start + 20, startScroll);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        assert.equal(writes.length, before);
        await cdp.detach();
      } else {
        await summary('Beta').dragTo(summary('Gamma'));
        await page.waitForFunction(() => document.querySelector('summary')?.textContent === 'Gamma');
        assert.deepEqual(order.categories.slice(0, 3), ['Gamma', 'Beta', 'Alpha'], 'native desktop dragging remains supported');
      }
      assert.deepEqual(errors, []);
      await page.close(); console.log(`browser-actions: ${width}px passed`);
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exit(1); });
