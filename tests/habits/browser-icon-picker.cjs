const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ['tests/habits/browser-icon-picker.tsx'], bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    plugins: [{ name: 'router', setup(build) {
      build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'router', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} });' }));
    } }],
  });
  const css = await require('postcss')([require('@tailwindcss/postcss')()]).process(
    '@import "tailwindcss" source(none); @source "../../components";', { from: 'tests/habits/browser.css' });
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') return res.end(bundle.outputFiles[0].text);
    res.setHeader('content-type', 'text/html');
    res.end(`<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css.css}:root{--card:white;--foreground:#222;--border:#ddd;--muted:#eee;--primary:#7658ba;--muted-foreground:#666}</style><div id="root"></div><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch();
  try {
    for (const width of [320, 1280]) for (const kind of ['habit', 'goal']) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/**', route => route.fulfill({ json: { habits: [], quantities: [] } }));
      await page.goto(`http://127.0.0.1:${server.address().port}/?${kind}`);
      const trigger = page.getByRole('button', { name: '当前图标预览' });
      await trigger.waitFor();
      const colors = page.getByRole('group', { name: '图标颜色' });
      assert.equal(await colors.locator('[aria-pressed=true]').count(), 0);
      assert.ok(await trigger.locator('span').first().evaluate(el => el.style.color === 'rgb(18, 52, 86)'));
      const boxes = await colors.getByRole('button').evaluateAll(els => els.map(el => el.getBoundingClientRect().y));
      assert.equal(new Set(boxes).size, 1);
      await colors.getByRole('button', { name: '粉色' }).click();
      assert.equal(await colors.locator('[aria-pressed=true]').count(), 1);
      assert.equal(await colors.getByRole('button', { name: '粉色' }).locator('svg').count(), 1);
      const before = await page.getByRole('dialog').first().boundingBox();
      await trigger.focus(); await page.keyboard.press('Enter');
      const picker = page.getByRole('dialog', { name: '选择图标', exact: true });
      await picker.waitFor();
      const search = picker.getByRole('textbox');
      assert.equal(await search.inputValue(), '');
      assert.equal(await search.evaluate(el => el === document.activeElement), true);
      assert.equal(await picker.locator('button[title]').first().getAttribute('title'), 'book-open');
      assert.ok(await picker.locator('button[title]').count() > 48);
      assert.ok(await picker.locator('button[title]').count() < 150);
      const after = await page.getByRole('dialog').first().boundingBox();
      assert.equal(after.height, before.height, 'popover must not elongate form');
      assert.equal(await picker.evaluate(el => { const r = el.getBoundingClientRect(); return r.x >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), true);
      while (await picker.getByRole('button', { name: '下一页' }).isEnabled()) await picker.getByRole('button', { name: '下一页' }).click();
      await picker.getByRole('button', { name: 'zoom-out', exact: true }).click();
      await picker.waitFor({ state: 'hidden' });
      assert.equal(await trigger.locator('.lucide-zoom-out').count(), 1);
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      await trigger.click();
      await search.fill('arrow-down-a');
      await picker.getByRole('button', { name: 'arrow-down-az', exact: true }).click();
      assert.equal(await trigger.locator('.lucide-arrow-down-a-z').count(), 1, 'acronym icon must not fall back to Circle');
      await trigger.click(); await search.fill('no-such-icon');
      await picker.getByText('没有匹配的图标').waitFor();
      await page.keyboard.press('Escape');
      await picker.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => document.body.dataset.closed), undefined, 'Escape must not close parent');
      await trigger.click();
      await page.getByRole('heading').first().click();
      await picker.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      console.log(`icon-picker: ${kind} ${width}px passed`);
      await page.close();
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exit(1); });
