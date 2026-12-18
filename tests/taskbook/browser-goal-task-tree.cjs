const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const result = await esbuild.build({
    entryPoints: ['tests/taskbook/browser-goal-task-tree.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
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
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByText('second child', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'first child', exact: true }).click();
    assert.equal(await page.evaluate(() => window.openedPlan), 'first', 'ordinary tap still opens the plan');
    await page.evaluate(() => {
      window.preview = null;
      const original = DataTransfer.prototype.setDragImage;
      DataTransfer.prototype.setDragImage = function (element, ...offset) {
        window.preview = { text: element.textContent, label: element.getAttribute('aria-label'), element };
        return original.call(this, element, ...offset);
      };
    });
    const child = page.locator('article[data-plan-id="first"]');
    const target = page.locator('article[data-plan-id="second"]');
    const a = await child.boundingBox(), b = await target.boundingBox();
    const x = a.x + 20, y = a.y + a.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.waitForTimeout(600);
    await page.waitForFunction(() => document.querySelector('[aria-label="正在移动 first child"]'));
    const preview = page.getByRole('status', { name: '正在移动 first child' });
    assert.equal(await preview.locator('summary').count(), 0, 'preview excludes descendants');
    assert.equal(await preview.getByText('second child', { exact: true }).count(), 0);
    assert.ok((await preview.boundingBox()).height < 56, 'preview is a compact single row');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: b.y + 3 }] });
    await page.waitForTimeout(100);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => window.lastDrop);
    assert.deepEqual(await page.evaluate(() => window.lastDrop), { dragId: 'first', targetId: 'second', zone: 'before' });
    await cdp.detach();
    await page.evaluate(() => { window.lastDrop = undefined; });
    await page.waitForTimeout(250);
    const settledTarget = await target.boundingBox();
    const into = await page.context().newCDPSession(page);
    await into.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.waitForTimeout(500);
    await into.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: settledTarget.y + settledTarget.height / 2 }] });
    const targetRow = page.locator('li[data-tree-plan-id="second"] > [data-tree-row]');
    await page.waitForFunction(() => document.querySelector('li[data-tree-plan-id="second"] > [data-tree-row]')?.dataset.dropZone === 'into');
    assert.equal(await page.evaluate(() => document.querySelector('li[data-tree-plan-id="second"]').getBoundingClientRect().y), settledTarget.y, 'into feedback does not move the target row');
    assert.equal(await page.getByText('放入此计划下', { exact: true }).count(), 1);
    const transitions = await page.evaluate(() => new Promise(resolve => {
      const row = document.querySelector('li[data-tree-plan-id="second"] > [data-tree-row]');
      const zones = [row.dataset.dropZone];
      const observer = new MutationObserver(() => zones.push(row.dataset.dropZone));
      observer.observe(row, { attributes: true, attributeFilter: ['data-drop-zone'] });
      setTimeout(() => { observer.disconnect(); resolve(zones); }, 1000);
    }));
    assert.deepEqual(transitions, ['into'], 'a stationary middle hold does not oscillate');
    assert.ok(await targetRow.evaluate(el => el.getBoundingClientRect().height < el.parentElement.getBoundingClientRect().height), 'expanded descendants are outside the target row');
    await page.screenshot({ path: '/tmp/workasis-child-drag-into.png' });
    await into.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => window.lastDrop);
    assert.deepEqual(await page.evaluate(() => window.lastDrop), { dragId: 'first', targetId: 'second', zone: 'into' }, 'middle of the row reparents despite expanded descendants');
    await into.detach();
    await page.evaluate(() => { window.lastDrop = undefined; });
    const beforeCancel = await child.boundingBox();
    const cancel = await page.context().newCDPSession(page);
    await cancel.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: beforeCancel.x + 20, y: beforeCancel.y + beforeCancel.height / 2 }] });
    await page.waitForTimeout(600);
    await cancel.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await cancel.detach();
    assert.equal(await page.evaluate(() => window.lastDrop), undefined, 'cancel does not save');
    assert.equal(await page.getByRole('status').count(), 0, 'cancel removes the floating preview');
    await page.setViewportSize({ width: 1280, height: 700 });
    await page.evaluate(() => { window.lastDrop = undefined; window.preview = null; });
    await child.dragTo(target);
    await page.waitForFunction(() => window.lastDrop && window.preview);
    assert.deepEqual(await page.evaluate(() => window.lastDrop), { dragId: 'first', targetId: 'second', zone: 'into' });
    const image = await page.evaluate(() => ({ text: window.preview.text, label: window.preview.label }));
    assert.equal(image.label, '正在移动 first child');
    assert.equal(image.text.includes('second child'), false);
    await page.evaluate(() => { window.lastDrop = undefined; });
    await child.dragTo(target, { targetPosition: { x: 20, y: b.height - 3 } });
    await page.waitForFunction(() => window.lastDrop);
    assert.deepEqual(await page.evaluate(() => window.lastDrop), { dragId: 'first', targetId: 'second', zone: 'after' });
    console.log('browser-goal-task-tree: touch and desktop child sorting passed');
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exit(1); });
