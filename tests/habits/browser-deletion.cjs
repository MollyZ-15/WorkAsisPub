const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const result = await esbuild.build({
    entryPoints: ['tests/habits/browser-deletion.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router-boundary', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() { window.refreshes = (window.refreshes || 0) + 1; } }); export const useParams = () => ({name: 'h_old0001'}); export const useSearchParams = () => new URLSearchParams();` }));
    } }],
  });
  console.log('Browser fixture bundled');
  const postcss = require('postcss');
  const tailwind = require('@tailwindcss/postcss');
  const css = await postcss([tailwind()]).process('@import "tailwindcss" source(none); @source "../../components/habits"; @source "../../app/(main)/habits";', { from: 'tests/habits/browser.css' });
  console.log('Browser fixture styled');
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(result.outputFiles[0].text);
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css.css); }
    res.setHeader('content-type', 'text/html');
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>:root{--card:white;--foreground:#222;--border:#ddd;--muted:#eee;--primary:#7658ba;--primary-strong:#6545a9;--muted-foreground:#666}body{margin:0;padding:16px}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
      const writes = [];
      let deletes = 0;
      let failReads = false;
      let loseCompletion = false;
      let loseQuantity = false;
      const today = new Date().toISOString().slice(0, 10);
      const date = `${today.slice(0, 7)}-01`;
      const sourceDate = `${today.slice(0, 7)}-02`;
      const detail = {
        id: 'h_old0001', name: 'Old', icon: 'book', freq: 'daily', archived: false, deleted: true,
        promptForNote: false, today, doneToday: false, recordedToday: false, recordDates: [date, sourceDate],
        quantity: 'q_old0001', quantityRecordsByDate: { [date]: { total: 4, sourceManaged: false }, [sourceDate]: { total: 8, sourceManaged: true } },
        history: [{ date, done: false, note: 'Retained note' }, { date: sourceDate, done: true, note: 'Source note' }],
        completionSourcesByDate: { [sourceDate]: ['bbdc'] }, completionNotesByDate: { [sourceDate]: ['Source-managed'] },
        photos: [], strength: [], periods: [], range: 'month', stats: { currentStreak: 0, longestStreak: 1, rate: 0, strength: 0, yearCount: 1 },
      };
      await page.route('**/api/**', async route => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (req.method() === 'DELETE') {
          deletes++;
          if (deletes === 1) { await new Promise(resolve => setTimeout(resolve, 250)); return route.fulfill({ status: 500, json: { error: 'Delete unavailable' } }); }
          return route.fulfill({ json: { ok: true } });
        }
        if (req.method() === 'POST') {
          const body = req.postDataJSON(); writes.push({ path, ...body });
          if (path === '/api/habits') {
            const entry = detail.history.find(entry => entry.date === body.date);
            if (body.noteOnly) entry.note = body.note; else entry.done = body.done;
            if (!body.noteOnly && loseCompletion) { loseCompletion = false; return route.abort('failed'); }
          } else { await new Promise(resolve => setTimeout(resolve, 300)); detail.quantityRecordsByDate[body.date].total = body.value; }
          if (path === '/api/quantities' && loseQuantity) { loseQuantity = false; return route.abort('failed'); }
          return route.fulfill({ json: { ok: true, total: body.value } });
        }
        if (failReads && (path === '/api/habits/definitions' || path === '/api/habits/h_old0001')) return route.fulfill({ status: 503, json: { error: 'Read unavailable' } });
        if (path === '/api/habits/definitions') return route.fulfill({ json: { habits: [{ id: detail.id, name: detail.name, deleted: true }] } });
        if (path === '/api/quantities/definitions') return route.fulfill({ json: { quantities: [{ id: 'q_old0001', name: 'Pages' }] } });
        if (path === '/api/habits/h_old0001') return route.fulfill({ json: detail });
        return route.fulfill({ json: { habits: [] } });
      });
      await page.goto(origin);
      const form = page.getByRole('dialog');
      await form.getByPlaceholder('如:运动、画画、背单词').fill('Draft kept');
      await form.getByRole('button', { name: '删除习惯', exact: true }).click();
      assert.equal(deletes, 0, 'first click only asks confirmation');
      await form.getByRole('button', { name: '确认删除（历史记录保留）', exact: true }).click();
      await page.keyboard.press('Escape');
      assert.equal(await form.isVisible(), true, 'busy dialog cannot dismiss');
      await form.getByRole('alert').filter({ hasText: 'Delete unavailable' }).waitFor();
      assert.equal(await form.getByPlaceholder('如:运动、画画、背单词').inputValue(), 'Draft kept');
      assert.equal(await form.getByRole('button', { name: '保存', exact: true }).isDisabled(), true);
      assert.equal(await form.evaluate(el => el.scrollWidth <= el.clientWidth), true, 'form fits viewport');
      await form.getByRole('button', { name: '确认删除（历史记录保留）', exact: true }).click();
      await form.waitFor({ state: 'detached' });
      assert.equal(deletes, 2);
      assert.ok(await page.evaluate(() => window.refreshes > 0));

      await page.goto(`${origin}/?detail=1`);
      await page.getByText('习惯已删除', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: '今日打卡', exact: true }).count(), 0);
      const absent = page.getByRole('button', { name: `${today.slice(0, 7)}-03 未记录，不可新增`, exact: true });
      assert.equal(await absent.isDisabled(), true);
      // 历史记录的备注/数量都在日志行就地编辑(无弹窗);
      // 整行可点可聚焦,点行任意空白处即进入编辑。
      const edit = page.locator('li', { has: page.getByRole('link', { name: date, exact: true }) });
      await edit.focus();
      assert.equal(await edit.evaluate(el => el === document.activeElement), true);
      await edit.click();
      const row = page.locator('li', { has: page.getByRole('textbox', { name: `${date} 备注` }) });
      const noteInput = row.getByRole('textbox', { name: `${date} 备注` });
      assert.equal(await noteInput.inputValue(), 'Retained note');
      await noteInput.fill('Unsaved draft');
      failReads = true;
      await page.evaluate(() => window.dispatchEvent(new Event('test-revalidate')));
      await page.waitForFunction(() => document.body.textContent.includes('刷新失败'));
      assert.equal(await noteInput.inputValue(), 'Unsaved draft', 'GET failures preserve inline note draft');
      failReads = false;
      await page.evaluate(() => window.dispatchEvent(new Event('test-revalidate')));
      await noteInput.fill('');
      await noteInput.press('Enter');
      await page.waitForFunction(() => document.querySelector('li input[aria-label$="备注"]')?.disabled === false);
      assert.equal(writes[0].noteOnly, true); assert.equal(writes[0].note, ''); assert.equal('done' in writes[0], false);
      assert.equal(detail.history[0].done, false);
      await row.getByRole('spinbutton').fill('0');
      await row.getByRole('button', { name: `替换 ${date} 总量`, exact: true }).click();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('li input[type=number]')?.disabled === false);
      assert.equal(await row.getByRole('spinbutton').count(), 1, 'quantity save keeps inline editor and its receipt mounted');
      assert.deepEqual({ ...writes[1], operationId: 'id' }, { path: '/api/quantities', name: 'q_old0001', date, mode: 'replace', value: 0, historicalHabitId: 'h_old0001', expectedValue: 4, operationId: 'id' });
      await row.getByRole('button', { name: '完成', exact: true }).click();
      await page.locator('li', { has: page.getByRole('link', { name: sourceDate, exact: true }) }).click();
      const sourceRow = page.locator('li', { has: page.getByRole('textbox', { name: `${sourceDate} 备注` }) });
      assert.equal(await sourceRow.getByRole('spinbutton').count(), 0);
      assert.equal(await sourceRow.getByRole('textbox', { name: `${sourceDate} 备注` }).inputValue(), 'Source note');
      assert.equal(await sourceRow.evaluate(el => el.scrollWidth <= el.clientWidth), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await sourceRow.getByRole('button', { name: '完成', exact: true }).click();
      await edit.click();
      loseQuantity = true;
      await row.getByRole('spinbutton').fill('7');
      const quantityStart = writes.length;
      await row.getByRole('button', { name: `替换 ${date} 总量`, exact: true }).click();
      await row.getByRole('alert').waitFor();
      failReads = true;
      await page.evaluate(() => window.dispatchEvent(new Event('test-revalidate')));
      await page.waitForFunction(() => document.body.textContent.includes('刷新失败'));
      assert.equal(await row.getByRole('spinbutton').inputValue(), '7');
      failReads = false;
      await page.evaluate(() => window.dispatchEvent(new Event('test-revalidate')));
      await row.getByRole('button', { name: `替换 ${date} 总量`, exact: true }).click();
      await page.waitForFunction(() => document.querySelector('li input[type=number]')?.disabled === false);
      assert.deepEqual(writes[quantityStart + 1], writes[quantityStart], 'GET failure preserves quantity receipt');
      // 点编辑区外任意处:保存修改并退出编辑;未改则静默退出
      await edit.click();
      const outsideStart = writes.length;
      await page.getByText('最近打卡 / 历史记录（含未完成）', { exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('li input[aria-label$="备注"]'));
      assert.equal(writes.length, outsideStart, '未修改时点外部不产生写入');
      await edit.click();
      await row.getByRole('textbox', { name: `${date} 备注` }).fill('外部点击保存');
      await page.getByText('最近打卡 / 历史记录（含未完成）', { exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('li input[aria-label$="备注"]'));
      assert.equal(writes.length, outsideStart + 1, '点外部保存修改并退出');
      assert.equal(writes[outsideStart].note, '外部点击保存');
      loseCompletion = true;
      const calendar = page.locator('section').filter({ has: page.getByRole('heading', { name: '打卡日历', exact: true }) });
      const calendarStart = writes.length;
      await calendar.getByRole('button', { name: `${date} 已有记录，未完成，点击纠正`, exact: true }).click();
      await calendar.getByRole('button', { name: `重试 ${date} 原操作`, exact: true }).waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event('test-revalidate')));
      await calendar.getByRole('button', { name: `${date} 已打卡，点击取消`, exact: true }).waitFor();
      assert.equal(await calendar.getByRole('button', { name: `${date} 已打卡，点击取消`, exact: true }).isDisabled(), true);
      await calendar.getByRole('button', { name: `重试 ${date} 原操作`, exact: true }).click();
      await calendar.getByRole('button', { name: `重试 ${date} 原操作`, exact: true }).waitFor({ state: 'detached' });
      assert.deepEqual(writes[calendarStart + 1], writes[calendarStart]);
      assert.equal(detail.history[0].done, true);
      assert.deepEqual(errors, []);
      console.log(`habit-deletion browser: ${width}px passed (delete retry/draft/busy, inline note edit, note-only clear, zero replace, quantity receipt, source lock, focus, no overflow)`);
      await page.close();
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exit(1); });
