const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const result = await esbuild.build({
    entryPoints: ['tests/agent/browser-plan-menu.tsx'],
    bundle: true,
    write: false,
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  const server = http.createServer(async (req, res) => {
    if (req.url === '/bundle.js') return res.end(result.outputFiles[0].text);
    res.setHeader('content-type', 'text/html');
    res.end('<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.on('dialog', d => d.accept());
    await page.goto(origin);

    // 触发器改成只有图标了,文字「更多」留在 aria-label 上。
    const summary = page.getByRole('button', { name: '更多操作', exact: true });
    const editItem = page.getByRole('button', { name: '编辑', exact: true });
    await summary.waitFor();

    // 打开菜单
    await summary.click();
    await editItem.waitFor({ state: 'visible' });

    // 点击空白处 → 菜单应收起;非内联分支里「空白」就是那张铺满视口的关闭层。
    await page.getByRole('button', { name: '关闭更多操作', exact: true }).click();
    await page.waitForTimeout(100);
    assert.equal(await editItem.isVisible(), false, '点击空白后菜单应关闭');

    // 再打开,点击菜单项 → 菜单应收起且动作触发
    await summary.click();
    await editItem.waitFor({ state: 'visible' });
    await editItem.click();
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(() => window.__edits), ['p1'], '编辑动作应触发');
    assert.equal(await editItem.isVisible(), false, '点击菜单项后菜单应关闭');

    // 再打开,按 Escape → 菜单应收起
    await summary.click();
    await editItem.waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    assert.equal(await editItem.isVisible(), false, 'Escape 后菜单应关闭');

    console.log('browser-plan-menu: ok');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
