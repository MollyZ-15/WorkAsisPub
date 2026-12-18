const http = require('node:http');
const esbuild = require('esbuild');
const { chromium } = require('/opt/homebrew/lib/node_modules/playwright');
(async () => {
  const result = await esbuild.build({ entryPoints: ['tests/agent/browser-plan-menu.tsx'], bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"' } });
  const server = http.createServer(async (req, res) => {
    if (req.url === '/bundle.js') return res.end(result.outputFiles[0].text);
    res.setHeader('content-type', 'text/html');
    res.end('<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.on('console', m => console.log('PAGE:', m.text()));
  page.on('dialog', d => d.accept());
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForSelector('text=更多');
  await page.locator('summary', { hasText: '更多' }).click();
  await page.waitForTimeout(100);
  console.log('after summary click:', await page.locator('details').evaluate(d => d.outerHTML.slice(0, 200)));
  await page.getByText('外侧空白').click();
  await page.waitForTimeout(100);
  console.log('after blank click:', await page.locator('details').evaluate(d => d.outerHTML.slice(0, 300)));
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
