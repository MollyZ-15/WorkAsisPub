const http = require('node:http');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { chromium } = require('../playwright.cjs');

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Workspace from './components/work/LearningWorkspace'; createRoot(document.getElementById('root')).render(<Workspace/>);`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, outdir: '/tmp/workasis-knowledge-browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"' } });
  const styles = await require('../taskbook/browser-styles.cjs')();
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('content-type', 'application/javascript'); return res.end(bundle.outputFiles.find(f => f.path.endsWith('.js')).text); }
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(styles.css + '\n' + bundle.outputFiles.find(f => f.path.endsWith('.css')).text); }
    if (req.url.startsWith('/ignis/')) { res.setHeader('content-type', 'text/html'); return res.end('Editor navigation fixture'); }
    res.setHeader('content-type', 'text/html'); res.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    fs.mkdirSync('/tmp/workasis-knowledge-screens', { recursive: true });
    for (const width of [390, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 1080 } });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      const meeting = 'Work/raw/00-杂七杂八/会议纪要';
      const misc = 'Work/raw/00-杂七杂八/其他';
      const wiki = 'Work/wiki/主题/知识管理.md';
      const source = 'Work/raw/01-我的项目/AI辅助研发/DemoProject/上篇-搭建专属于我的All in One工作台.md';
      const sourceSummary = '用过太多效率软件，但总有别扭的地方。';
      const files = [{ rel: wiki, id: wiki, title: '让知识成为可以使用的理解', preview: '记录、关联和回顾，构成知识积累的循环。', kind: 'wiki', topics: ['知识管理/工作方法'], projects: ['知识库改版'], mtime: Date.now() }, { rel: source, id: 'sid:upper', title: '上篇-搭建专属于我的All in One工作台', preview: sourceSummary, kind: 'source', status: '待整理', topics: [], projects: [], mtime: Date.now() }];
      const content = new Map([[wiki, '# 让知识成为可以使用的理解\n\n记录并不等于理解。我们需要把散落的资料连接起来，变成下一次行动时可以使用的依据。\n\n## 从一条记录开始\n\n会议里的共识、读到的启发，都值得留下。先忠实记录，再通过来源和主题建立联系。\n\n## 保留判断的边界\n\n当证据不足时，把不确定性写清楚，比给出确定的答案更有价值。'], [source, `# 一、为什么要做All in one工作台\n\n摘要：${sourceSummary}\n\n正文第一段。`]]);
      const treeDirectories = ['Work/raw', 'Work/wiki', 'Work/wiki/主题'];
      let editorEnabled = true;
      const actions = []; let failSave = false;
      let queuedRel;
      let finishOrganization = false;
      const base = `http://127.0.0.1:${server.address().port}`;
      await page.route('**/api/work/learning*', async route => {
        const request = route.request(), u = new URL(request.url());
        if (request.method() === 'GET') {
          if (u.searchParams.has('job')) {
            if (finishOrganization) files.find(f => f.rel === queuedRel).status = '已整理';
            return route.fulfill({ json: { status: finishOrganization ? 'done' : 'running' } });
          }
          const rel = u.searchParams.get('rel');
          if (rel && !content.has(rel)) return route.fulfill({ status: 404, json: { error: '文件不存在' } });
          const q = u.searchParams.get('q');
          return route.fulfill({ json: rel ? { rel, title: files.find(f => f.rel === rel)?.title, content: content.get(rel), backlinks: [] } : { files: q ? files.filter(f => (f.title + content.get(f.rel)).includes(q)) : files, directories: [meeting, misc, 'Work/raw/00-杂七杂八/其他'], treeDirectories, ignisUrl: editorEnabled ? `${base}/ignis/?entry=2` : null } });
        }
        const body = request.postDataJSON();
        if (body.action === 'route') return route.fulfill({ json: { directory: /会议|周会/.test(body.title + body.content) ? meeting : misc, reason: '根据内容建议现有目录' } });
        actions.push(body.action);
        if (body.action === 'create-folder') { treeDirectories.push(body.rel); return route.fulfill({ json: { rel: body.rel } }); }
        if (body.action === 'create-note') {
          const title = body.rel.split('/').at(-1).replace(/\.md$/, '');
          content.set(body.rel, `# ${title}`); files.push({ rel: body.rel, title, kind: 'wiki', preview: '', mtime: Date.now() });
          return route.fulfill({ json: { rel: body.rel } });
        }
        if (body.action === 'note') {
          if (failSave) return route.fulfill({ status: 500, json: { error: '暂时无法保存' } });
          const rel = `${body.directory ?? meeting}/会议记录.md`; content.set(rel, body.content); files.push({ rel, id: 'sid:note', title: body.title, preview: body.content, kind: 'source', status: '待整理', topics: [], projects: [], mtime: Date.now() });
          return route.fulfill({ json: { rel } });
        }
        if (body.action === 'ingest') {
          assert.equal(u.searchParams.get('background'), '1');
          queuedRel = body.rel;
          return route.fulfill({ json: { job: 'organize-fixture' } });
        }
        if (body.action === 'lint') return route.fulfill({ json: { report: '# 巡检结果\n需要补充独立证据。' } });
        if (body.action === 'repair-preview') return route.fulfill({ json: { id: 'repair-one', summary: '为结论补充适用范围', pages: [{ rel: wiki, before: content.get(wiki), content: '# 研究\n证据有限，待核实。' }] } });
        if (body.action === 'repair-apply') { content.set(wiki, '# 研究\n证据有限，待核实。'); return route.fulfill({ json: { summary: '已修复 1 个知识页' } }); }
        return route.fulfill({ status: 400, json: { error: '测试失败消息' } });
      });
      await page.route('**/api/vault-name', route => route.fulfill({ json: { name: '测试库' } }));
      await page.goto(`${base}/work/knowledge`);
      await page.getByRole('heading', { name: '知识库', exact: true }).waitFor();
      await page.getByLabel('笔记标题').fill('产品周会 · 知识库体验');
      await page.getByLabel('笔记正文').fill('会议共识：让用户随手记录，自动建议目录。\n\n下一步：验证目录树和编辑体验。');
      await page.waitForFunction(d => document.querySelector('[aria-label="保存目录"]').value === d, meeting);
      await page.getByLabel('保存后让 AI 整理').uncheck();
      await page.reload();
      assert.equal(await page.getByLabel('笔记标题').inputValue(), '产品周会 · 知识库体验');
      await page.getByLabel('保存目录').selectOption('Work/raw/00-杂七杂八/其他');
      failSave = true;
      await page.getByRole('button', { name: '记下', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: '暂时无法保存' }).waitFor();
      assert.match(await page.getByLabel('笔记正文').inputValue(), /会议共识/);
      failSave = false;
      await page.getByRole('button', { name: '关闭错误提示' }).click();
      if (width === 1440) { fs.mkdirSync('/tmp/workasis-knowledge-screens', { recursive: true }); await page.screenshot({ path: '/tmp/workasis-knowledge-screens/capture.png', fullPage: true }); }
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent?.trim() === '记下' && !button.disabled));
      await page.getByRole('button', { name: '记下', exact: true }).click();
      await page.getByText('已保存到 其他', { exact: true }).waitFor();
      assert.deepEqual(actions, ['note', 'note'], 'manual capture should not invoke AI');
      assert.equal(await page.getByLabel('笔记正文').inputValue(), '');
      await page.getByRole('button', { name: /整理与修复/ }).first().click();
      await page.getByRole('button', { name: '整理', exact: true }).first().click();
      await page.getByText('原文已保存 · 等待 AI 整理', { exact: true }).waitFor();
      finishOrganization = true;
      await page.getByText('AI 整理已完成', { exact: true }).waitFor();
      await page.getByRole('button', { name: '检查知识库' }).click();
      await page.getByRole('heading', { name: '巡检结果' }).waitFor();
      await page.getByLabel('修复说明').fill('补充证据的局限');
      await page.getByRole('button', { name: '预览修复建议' }).click();
      await page.getByRole('heading', { name: '修改前' }).waitFor();
      await page.getByRole('heading', { name: '修改后' }).waitFor();
      assert.equal(actions.includes('repair-apply'), false);
      await page.getByRole('button', { name: '确认应用修改' }).click();
      await page.getByText('已修复 1 个知识页', { exact: true }).waitFor();
      // Restore richer fixture solely for layout inspection.
      content.set(wiki, '# 让知识成为可以使用的理解\n\n记录并不等于理解。我们需要把散落的资料连接起来，变成下一次行动时可以使用的依据。\n\n## 从一条记录开始\n\n会议里的共识、读到的启发，都值得留下。先忠实记录，再通过来源和主题建立联系。\n\n## 保留判断的边界\n\n当证据不足时，把不确定性写清楚，比给出确定的答案更有价值。');
      await page.getByRole('button', { name: '全部知识', exact: true }).first().click();
      const expandTree = page.getByRole('button', { name: '展开目录树' });
      await page.getByLabel('搜索知识库全文').fill('不确定性');
      await page.getByRole('button', { name: '让知识成为可以使用的理解', exact: true }).first().click();
      await page.getByRole('heading', { name: '让知识成为可以使用的理解', exact: true }).first().waitFor();
      if (width <= 760) {
        assert.equal(await page.getByLabel('搜索知识库全文').isHidden(), true);
        const documentActions = page.getByRole('button', { name: '文档更多操作' });
        await documentActions.click();
        const openInIgnis = page.getByRole('menuitem', { name: '在 Ignis 中打开' });
        assert.equal(new URL(await openInIgnis.getAttribute('href')).searchParams.get('file'), wiki);
        await page.keyboard.press('Escape');
        assert.equal(await documentActions.evaluate(el => el === document.activeElement), true);
        await expandTree.click();
      }
      await page.getByLabel('搜索知识库全文').fill('');
      await page.getByLabel('文档类型').selectOption('source');
      await page.getByLabel('搜索知识库全文').fill('别扭');
      await page.getByRole('button', { name: '上篇-搭建专属于我的All in One工作台', exact: true }).click();
      await page.getByRole('heading', { name: '上篇-搭建专属于我的All in One工作台', exact: true }).waitFor();
      await page.getByRole('heading', { name: '一、为什么要做All in one工作台', exact: true }).waitFor();
      await page.getByText(`摘要：${sourceSummary}`, { exact: true }).waitFor();
      if (width <= 760) await expandTree.click();
      await page.getByLabel('文档类型').selectOption('all');
      await page.getByLabel('搜索知识库全文').fill('不确定性');
      await page.getByRole('button', { name: '让知识成为可以使用的理解', exact: true }).first().click();
      await page.getByRole('heading', { name: '让知识成为可以使用的理解', exact: true }).first().waitFor();
      if (width <= 760) await expandTree.click();
      await page.getByLabel('搜索知识库全文').fill('');
      await page.getByLabel('知识分组方式').selectOption('topic');
      await page.getByRole('button', { name: '知识管理', exact: true }).waitFor();
      await page.getByRole('button', { name: '全部收起' }).click();
      assert.equal(await page.getByRole('button', { name: '知识管理', exact: true }).getAttribute('aria-expanded'), 'false');
      await page.getByRole('button', { name: '知识管理', exact: true }).click();
      await page.getByRole('button', { name: '工作方法', exact: true }).click();
      await page.getByRole('button', { name: '让知识成为可以使用的理解', exact: true }).first().click({ button: 'right' });
      const editor = page.getByRole('menuitem', { name: '在 Ignis 中打开', exact: true });
      const href = new URL(await editor.getAttribute('href'));
      assert.equal(href.searchParams.get('file'), wiki);
      const popup = await Promise.all([page.waitForEvent('popup'), editor.click()]).then(v => v[0]);
      await popup.waitForLoadState();
      assert.equal(new URL(popup.url()).searchParams.get('file'), wiki);
      await page.bringToFront();
      await page.getByRole('button', { name: '让知识成为可以使用的理解', exact: true }).first().click({ button: 'right' });
      await editor.click();
      assert.equal(context.pages().length, 2, 'editor links reuse the named tab');
      assert.equal(await page.locator('iframe').count(), 0);
      await popup.close();
      await page.bringToFront();
      await page.getByLabel('知识分组方式').selectOption('directory');
      await page.getByRole('button', { name: '让知识成为可以使用的理解', exact: true }).first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: '新建文件夹', exact: true }).click();
      await page.getByLabel('名称', { exact: true }).fill('空白专题');
      await page.getByLabel('名称', { exact: true }).press('Enter');
      const newFolder = page.getByRole('button', { name: '空白专题', exact: true });
      await newFolder.waitFor();
      assert.equal(await newFolder.getAttribute('aria-expanded'), 'true');
      await page.getByRole('button', { name: '刷新知识库' }).click();
      await newFolder.waitFor();
      await newFolder.click({ button: 'right' });
      await page.getByRole('menuitem', { name: '新建文档', exact: true }).click();
      await page.getByLabel('名称', { exact: true }).fill('新的理解');
      await page.getByLabel('名称', { exact: true }).press('Enter');
      await page.getByRole('heading', { name: '新的理解', exact: true }).first().waitFor();
      assert.equal(context.pages().length, 1, 'creating a note does not open the editor');
      assert.equal(await page.locator('.kw-tree-file.is-selected').innerText(), '新的理解');
      assert.equal(await page.locator('.kw-tree-file .kw-icon').count(), 0, 'tree has no pen buttons');
      if (width <= 760) await expandTree.click();
      await page.getByRole('button', { name: '让知识成为可以使用的理解', exact: true }).first().click();

      await page.getByRole('heading', { name: '让知识成为可以使用的理解', exact: true }).first().waitFor();
      await page.screenshot({ path: `/tmp/workasis-knowledge-screens/library-${width}.png`, fullPage: true });
      if (width > 760) await page.getByRole('button', { name: '收起目录树' }).click();
      assert.equal(await page.getByLabel('知识分组方式').isHidden(), true);
      assert.equal(await page.getByLabel('搜索知识库全文').isHidden(), true);
      assert.equal(await page.getByRole('navigation', { name: '知识库视图' }).isVisible(), true);
      await expandTree.click();
      await page.getByLabel('搜索知识库全文').waitFor();
      editorEnabled = false;
      await page.getByRole('button', { name: '刷新知识库' }).click();
      await page.getByRole('button', { name: '让知识成为可以使用的理解', exact: true }).first().click({ button: 'right' });
      const localEditor = page.getByRole('menuitem', { name: '在 Obsidian 中打开', exact: true });
      const localHref = new URL(await localEditor.getAttribute('href'));
      assert.equal(localHref.protocol, 'obsidian:');
      assert.equal(localHref.searchParams.get('vault'), '测试库');
      assert.equal(localHref.searchParams.get('file'), wiki);
      await page.keyboard.press('Escape');
      content.set(wiki, '# 外部修改\nObsidian 新增的依据。');
      await page.getByRole('button', { name: '刷新知识库' }).click();
      await page.getByText('Obsidian 新增的依据。', { exact: true }).waitFor();
      // Losing the selected document on focus still clears the reader.
      content.delete(wiki); files.splice(files.findIndex(f => f.rel === wiki), 1);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.getByText('这篇文档已移动或删除，请从目录重新选择。').waitFor();
      assert.equal(await page.getByText('Obsidian 新增的依据。', { exact: true }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no horizontal overflow at ${width}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('Knowledge browser flows passed: capture, routing, draft recovery, tree, search, editor tab reuse, external updates and repair at 390/1440px');
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); await styles.cleanup?.(); }
})().catch(error => { console.error(error); process.exit(1); });
