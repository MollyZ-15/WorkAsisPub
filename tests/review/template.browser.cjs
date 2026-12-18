// node tests/review/template.browser.cjs(playwright 由 tests/playwright.cjs 解析)
const { chromium } = require('../playwright.cjs');
const { build } = require('esbuild');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');

(async () => {
  const bundle = await build({
    absWorkingDir: root,
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Timeline from './components/timeline/Timeline'; createRoot(document.getElementById('root')).render(<Timeline initialDate="2026-09-10" initialId="2026-09-W2" initialEdit={location.search.includes('edit')} />);`, loader: 'tsx', resolveDir: root },
    bundle: true, write: false, format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'router', setup(b) {
      b.onResolve({ filter: /^next\/(navigation|link)$/ }, a => ({ path: a.path, namespace: 'router' }));
      b.onLoad({ filter: /.*/, namespace: 'router' }, a => ({ contents: a.path.endsWith('navigation') ? 'export const usePathname = () => location.pathname; export const useRouter=()=>({refresh(){}})' : `import React from 'react'; export default function Link(props){return React.createElement('a',props)}`, loader: 'js', resolveDir: root }));
    } }],
  });
  const { css } = await require('../taskbook/browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', req.url === '/bundle.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/bundle.js' ? bundle.outputFiles[0].text : '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><main class="px-5 py-6 md:px-8 md:py-7 md:pb-8"><div id="root"></div></main><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  const failures = [];
  try {
    for (const width of [1440, 390, 320]) for (const status of ['confirmed', 'draft', 'none']) {
      const context = await browser.newContext({ viewport: { width, height: 1000 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      let template = 'Saved template', failSave = false, releaseSave, dialogs = 0;
      const writes = [];
      page.on('dialog', async dialog => { dialogs++; await dialog.dismiss(); });
      const long = Array.from({ length: 180 }, (_, index) => `Review paragraph ${index}.`).join('\n\n');
      await page.route('**/api/**', async route => {
        const request = route.request(), url = new URL(request.url());
        if (request.method() !== 'GET') {
          assert.equal(url.pathname, '/api/review/template', 'no diary or AI writes');
          assert.equal(request.method(), 'PUT');
          writes.push(request.postDataJSON());
          if (failSave) return route.fulfill({ status: 500, json: {} });
          await new Promise(resolve => { releaseSave = resolve; });
          template = request.postDataJSON().content;
          return route.fulfill({ json: { ok: true } });
        }
        const data = url.pathname === '/api/review'
          ? { id: url.searchParams.get('id'), kind: 'week', status, confirmed: status === 'confirmed' ? long : null, draft: status === 'draft' ? long : null, suggestion: status === 'confirmed' ? long : null, template }
          : { items: [] };
        await route.fulfill({ json: data });
      });
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/${status === 'confirmed' ? '' : '?edit'}`);
        const toggle = page.getByRole('button', { name: '改模板', exact: true });
        await toggle.waitFor();
        // Position the action row before clicking, never scroll to the opened field.
        await toggle.evaluate(el => el.scrollIntoView({ block: 'start' }));
        const scroll = () => page.evaluate(() => [scrollY, document.querySelector('article').scrollTop]);
        const before = await scroll();
        await toggle.click();
        const field = page.getByRole('textbox', { name: '复盘模板', exact: true });
        await field.waitFor();
        const bounds = await field.boundingBox();
        const saveBounds = await page.getByRole('button', { name: '保存模板', exact: true }).boundingBox();
        const visible = await field.evaluate(el => {
          const box = el.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + 10);
          return hit === el;
        });
        const style = await toggle.evaluate(el => {
          const s = getComputedStyle(el);
          return { background: s.backgroundColor, padding: s.padding, color: s.color, radius: s.borderRadius };
        });
        const issues = [];
        if (!visible || bounds.y < 0 || bounds.y >= 1000 || saveBounds.y < 0 || saveBounds.y + saveBounds.height > 1000) issues.push(`panel outside viewport: textarea y=${bounds.y}, save y=${saveBounds.y}`);
        if (style.background === 'rgba(0, 0, 0, 0)' || style.padding !== '8px 16px') issues.push(`button style: ${JSON.stringify(style)}`);
        assert.deepEqual(issues, [], `${width}px ${status}`);
        assert.deepEqual(await scroll(), before, 'opening does not move scroll');
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(await page.locator(`[id="${await toggle.getAttribute('aria-controls')}"]`).count(), 1);
        if (status === 'confirmed') {
          const editStyle = await page.getByRole('button', { name: '编辑', exact: true }).evaluate(el => { const s = getComputedStyle(el); return { background: s.backgroundColor, padding: s.padding, color: s.color, radius: s.borderRadius }; });
          assert.deepEqual(style, editStyle);
        }
        await field.fill('Unsaved template');
        await toggle.click();
        assert.equal(await field.count(), 0);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        await page.getByRole('button', { name: '下一期', exact: true }).click();
        assert.equal(dialogs, 1, 'collapsed dirty template guards navigation');
        await toggle.click();
        assert.equal(await field.inputValue(), 'Unsaved template');
        await field.fill(' ');
        assert.equal(await page.getByRole('button', { name: '保存模板', exact: true }).isDisabled(), true);
        await field.fill('Unsaved template');
        failSave = true;
        await page.getByRole('button', { name: '保存模板', exact: true }).click();
        await page.getByText('保存失败: 500', { exact: true }).waitFor();
        assert.equal(await field.inputValue(), 'Unsaved template');
        await page.getByRole('button', { name: '下一期', exact: true }).click();
        assert.equal(dialogs, 2, 'failed save retains navigation guard');
        failSave = false;
        await page.getByRole('button', { name: '保存模板', exact: true }).click();
        await page.waitForFunction(() => document.querySelector('textarea')?.disabled);
        assert.equal(await toggle.isDisabled(), true);
        assert.equal(await page.getByRole('button', { name: '下一期', exact: true }).isDisabled(), true);
        while (!releaseSave) await page.waitForTimeout(10);
        releaseSave();
        await field.waitFor({ state: 'detached' });
        await toggle.click();
        assert.equal(await field.inputValue(), 'Unsaved template');
        assert.deepEqual(writes, [{ kind: 'week', content: 'Unsaved template', domain: 'life' }, { kind: 'week', content: 'Unsaved template', domain: 'life' }]);
        await toggle.click();
        await page.getByRole('button', { name: '下一期', exact: true }).click();
        assert.equal(dialogs, 2, 'successful save clears dirty guard');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.deepEqual(errors, []);
        console.log(`PASS ${width}px ${status}: viewport, styling, toggle retention, save/error/busy/navigation`);
      } catch (error) { failures.push(error); console.error(error.message); }
      finally { await context.close(); }
    }
    assert.equal(failures.length, 0, `${failures.length} browser scenarios failed`);
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
