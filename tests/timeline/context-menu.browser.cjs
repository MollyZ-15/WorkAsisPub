// node tests/timeline/context-menu.browser.cjs (playwright 由 tests/playwright.cjs 解析)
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
  try {
    for (const mode of ['life', 'work']) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      let newMusing = null;
      const musingDirs = ['已有文件夹'];
      let finishTreeRefresh;
      const treeRefresh = new Promise(resolve => { finishTreeRefresh = resolve; });
      const mockApi = async route => {
        const u = new URL(route.request().url());
        if (u.pathname === '/api/musings') {
          if (route.request().method() === 'POST') {
            const body = route.request().postDataJSON();
            if (body.dir) {
              assert.equal(body.dir, '新建的根目录');
              musingDirs.push(body.dir);
              return route.fulfill({ json: { ok: true } });
            }
            assert.deepEqual(body, { topic: '', title: '刚创建的随想' });
            newMusing = { rel: 'Personal/Notes/刚创建的随想.md', title: '刚创建的随想', topic: '', excerpt: '', mtime: 2 };
            return route.fulfill({ json: { rel: newMusing.rel } });
          }
          if (u.searchParams.has('rel')) return route.fulfill({ json: { rel: u.searchParams.get('rel'), content: '' } });
          if (newMusing) await treeRefresh;
        }
        const reviews = [{ kind: 'week', id: '2026-09-W2', excerpt: '周回顾' }, { kind: 'month', id: '2026-09', excerpt: '月回顾' }, { kind: 'year', id: '2026', excerpt: '年回顾' }];
        const data = u.pathname === '/api/vault-name' ? { name: '测试库' }
          : u.pathname === '/api/diary' ? { items: [{ date: '2026-09-10', excerpt: '日记内容' }] }
          : u.pathname === '/api/review/history' ? { items: reviews }
          : u.pathname === '/api/musings' ? { items: [{ rel: 'Personal/Notes/随想.md', title: '随想', topic: '', excerpt: '', mtime: 1 }, ...(newMusing ? [newMusing] : [])], dirs: musingDirs }
          : u.pathname === '/api/review' ? { id: u.searchParams.get('id'), kind: 'week', status: 'confirmed', confirmed: '已保存内容' }
          : { items: [], notes: '日记内容', date: '2026-09-10' };
        return route.fulfill({ json: data });
      };
      const timelineUrl = `http://127.0.0.1:${server.address().port}/${mode === 'work' ? 'work/timeline' : 'timeline'}`;
      await page.route('**/api/**', mockApi);
      await page.goto(timelineUrl);
      for (const [text, rel] of [
        ...(mode === 'life' ? [['2026-09-10 · 日记', 'Daily/2026/09/2026-09-10.md']] : []),
        ['2026.09.07–09.13 · 周复盘', `${mode === 'work' ? 'Work' : 'Personal'}/Reviews/2026/09/2026-09-W2.md`],
        ['2026年 9月 · 月复盘', `${mode === 'work' ? 'Work' : 'Personal'}/Reviews/2026/09/2026-09.md`],
        ['2026年 · 年复盘', `${mode === 'work' ? 'Work' : 'Personal'}/Reviews/2026/2026.md`],
      ]) {
        const row = page.getByRole('button').filter({ hasText: text }).last();
        await row.click({ button: 'right' });
        const link = page.getByRole('menuitem', { name: '在 Obsidian 中打开', exact: true });
        const href = new URL(await link.getAttribute('href', { timeout: 2000 }));
        assert.equal(href.searchParams.get('file'), rel);
        await page.keyboard.press('Escape');
      }
      const search = page.getByRole('searchbox', { name: '搜索存档' });
      await search.fill('月回顾');
      await page.getByRole('button').filter({ hasText: '2026年 9月 · 月复盘' }).waitFor();
      assert.equal(await page.getByRole('button').filter({ hasText: '年回顾' }).count(), 0);
      await search.fill('无匹配词');
      await page.getByText('没有匹配的存档。', { exact: true }).waitFor();
      await search.clear();
      await page.getByRole('button', { name: '选择记录日期' }).click({ button: 'right' });
      await page.getByRole('menuitem', { name: '在 Obsidian 中打开', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      if (mode === 'life') {
        const filters = page.locator('[aria-label="存档类型筛选"]');
        const filterButtons = filters.getByRole('button');
        const filterSizes = () => filterButtons.evaluateAll(buttons => buttons.map(button => [button.offsetWidth, button.offsetHeight]));
        const initialSizes = await filterSizes();
        await filters.getByRole('button', { name: '随想', exact: true }).click();
        assert.deepEqual(await filterSizes(), initialSizes, '筛选切换后四个按钮的尺寸应保持一致');
        const archive = page.getByRole('complementary', { name: '历史存档' });
        const note = archive.getByRole('button', { name: '随想', exact: true }).last();
        await note.click({ button: 'right' });
        const href = new URL(await page.getByRole('menuitem', { name: '在 Obsidian 中打开' }).getAttribute('href'));
        assert.equal(href.searchParams.get('file'), 'Personal/Notes/随想.md');
        await page.keyboard.press('Escape');
        await archive.getByText('已有文件夹', { exact: true }).click({ button: 'right' });
        const folderHref = new URL(await page.getByRole('menuitem', { name: '在 Obsidian 中打开' }).getAttribute('href'));
        assert.equal(folderHref.searchParams.get('file'), 'Personal/Notes/已有文件夹');
        await page.keyboard.press('Escape');

        const openBlankMenu = async () => {
          const rail = await archive.boundingBox();
          const footer = await archive.getByRole('link', { name: '打开 Obsidian' }).boundingBox();
          await page.mouse.click(rail.x + 32, footer.y - 28, { button: 'right' });
          const rootHref = new URL(await page.getByRole('menuitem', { name: '在 Obsidian 中打开' }).getAttribute('href', { timeout: 2000 }));
          assert.equal(rootHref.searchParams.get('file'), 'Personal/Notes');
        };
        const name = page.getByRole('textbox', { name: '名称', exact: true });
        await openBlankMenu();
        await page.getByRole('menuitem', { name: '新建文件夹', exact: true }).click();
        await name.fill('新建的根目录');
        await name.press('Enter');
        await archive.getByText('新建的根目录', { exact: true }).waitFor();

        await search.fill('无匹配词');
        await page.getByText('没有匹配的随想。', { exact: true }).waitFor();
        await openBlankMenu();
        await page.keyboard.press('Escape');
        await search.clear();

        await openBlankMenu();
        await page.getByRole('menuitem', { name: '新建随想', exact: true }).click();
        await name.fill('刚创建的随想');
        await name.press('Enter');
        try {
          await page.getByRole('article', { name: '随想' }).getByRole('textbox', { name: '随想正文' }).waitFor({ timeout: 5000 });
          assert.equal(await page.getByRole('button', { name: '选择记录日期' }).count(), 0);
        } finally {
          finishTreeRefresh();
        }
        const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        try {
          await mobile.route('**/api/**', mockApi);
          await mobile.goto(timelineUrl);
          const toggle = mobile.getByRole('button', { name: /历史存档/ });
          assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
          await mobile.locator('[aria-label="存档类型筛选"]').getByRole('button', { name: '随想', exact: true }).tap();
          assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
          const mobileRoot = mobile.getByRole('button', { name: '随想根目录操作' });
          assert((await mobileRoot.boundingBox()).width >= 32, '触屏根目录入口应有可点击的尺寸');
          await mobileRoot.tap();
          await mobile.getByRole('menuitem', { name: '新建文件夹', exact: true }).tap();
          await mobile.getByRole('textbox', { name: '名称', exact: true }).waitFor();
        } finally {
          await mobile.close();
        }
      }
      await page.close();
    }
    console.log('Timeline document context menus passed in life and work modes');
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
