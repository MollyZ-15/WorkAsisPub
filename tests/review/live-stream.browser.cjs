// Browser acceptance for actual ReviewEditor / EncouragementSwap components.
// Synthetic local HTTP provider; no private vault or real model.
const { chromium } = require('../playwright.cjs');
const { build } = require('esbuild');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');

(async () => {
  const bundle = await build({
    absWorkingDir: root,
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import ReviewEditor from './components/review/ReviewEditor'; import EncouragementSwap from './components/dashboard/EncouragementSwap'; createRoot(document.getElementById('root')).render(<><EncouragementSwap fallback="默认鼓励文案" aiOn /><ReviewEditor initialId="2026-09-W2" initialKind="week" domain={location.search.includes('work') ? 'work' : 'life'} /></>);`, loader: 'tsx', resolveDir: root },
    bundle: true, write: false, format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'router', setup(b) {
      b.onResolve({ filter: /^next\/(navigation|link)$/ }, a => ({ path: a.path, namespace: 'router' }));
      b.onLoad({ filter: /.*/, namespace: 'router' }, a => ({ contents: a.path.endsWith('navigation') ? 'export const usePathname=()=>location.pathname; export const useRouter=()=>({refresh(){}})' : `import React from 'react'; export default function Link(props){return React.createElement('a',props)}`, loader: 'js', resolveDir: root }));
    } }],
  });
  const { css } = await require('../taskbook/browser-styles.cjs')();
  const review = { id: '2026-09-W2', kind: 'week', status: 'draft', draft: '原有复盘草稿', confirmed: null, suggestion: null, template: '# 回顾', draftUpdatedAt: '2026-09-09T00:00:00Z' };
  let active, generationCount, encouragement, candidate;
  const write = (res, event) => res.write('data: ' + JSON.stringify(event) + '\n\n');
  const activity = { phase: 'running', event: 'reasoning-delta', elapsedMs: 153000, observedTextChars: 0, observedReasoningEvents: 100, observedToolEvents: 0 };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fixture');
    const json = (body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/bundle.js') { res.setHeader('content-type','text/javascript'); return res.end(bundle.outputFiles[0].text); }
    if (url.pathname === '/api/review') return json(candidate);
    if (url.pathname === '/api/review/history') return json({ items: [] });
    if (url.pathname === '/api/encouragement') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'x-workasis-stream': '1', 'cache-control': 'no-store' });
      write(res, { type: 'activity', activity });
      encouragement = res;
      return;
    }
    if (url.pathname === '/api/review/generate') {
      let body = ''; for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      if (input.action === 'cancel') {
        assert.equal(input.runId, 'review-' + generationCount);
        write(active, { type: 'terminal', status: 'cancelled', error: '已停止生成，原有草稿保留' }); active.end();
        active = null;
        return json({ cancelled: true });
      }
      generationCount++;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'x-workasis-stream': '1', 'x-workasis-review-run': 'review-' + generationCount, 'x-workasis-review-owner': 'manual' });
      active = res;
      write(res, { type: 'activity', activity });
      return;
    }
    if (url.pathname.startsWith('/api/')) return json({});
    res.setHeader('content-type','text/html; charset=utf-8');
    res.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><main class="px-5 py-6"><div id="root"></div></main><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
    for (const [width, domain] of [[390, 'life'], [1280, 'work']]) {
      active = null; generationCount = 0; encouragement = null; candidate = {...review};
      const context = await browser.newContext({ viewport: { width, height: 880 } });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', err => errors.push(err.message));
      page.on('dialog', dialog => dialog.accept());
      await page.goto(`http://127.0.0.1:${server.address().port}/?${domain}`);
      await page.getByText('AI 正在整理今日记录…', {exact:true}).waitFor();
      write(encouragement,{type:'text_delta',text:'实时鼓励片段'});
      await page.getByText('实时鼓励片段',{exact:true}).waitFor();
      write(encouragement,{type:'terminal',status:'error',error:'未完成'});
      encouragement.end(); encouragement = null;
      await page.getByText('默认鼓励文案',{exact:true}).waitFor();
      await page.getByText('AI 鼓励暂未生成完成',{exact:true}).waitFor();
      await page.getByRole('button',{name:'让 AI 重写',exact:true}).click();
      await page.getByText('AI 正在分析复盘资料…',{exact:true}).waitFor();
      write(active,{type:'text_replace',text:'# 回顾',stage:'validated',verified:false});
      write(active,{type:'text_delta',text:'\n临时段落'});
      await page.getByLabel('复盘生成预览').getByText('临时段落',{exact:false}).waitFor();
      await page.getByRole('button',{name:'停止生成',exact:true}).click();
      await page.getByRole('alert').filter({hasText:'已停止生成'}).waitFor();
      await page.getByText('原有复盘草稿',{exact:true}).waitFor();
      await page.getByRole('button',{name:'让 AI 重写',exact:true}).click();
      await page.getByText('AI 正在分析复盘资料…',{exact:true}).waitFor();
      write(active,{type:'text_replace',text:'# 回顾',stage:'validated',verified:false});
      write(active,{type:'text_delta',text:'\n等待修正的临时内容'});
      await page.getByLabel('复盘生成预览').getByText('等待修正的临时内容',{exact:false}).waitFor();
      write(active,{type:'text_replace',text:'# 回顾',stage:'repair',verified:false});
      await page.getByText('正在核对并修正当前段落…',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('复盘生成预览').getByText('等待修正的临时内容',{exact:false}).count(),0);
      write(active,{type:'text_delta',text:'\n正确草稿'});
      await page.getByLabel('复盘生成预览').getByText('正确草稿',{exact:false}).waitFor();
      candidate = {...candidate,draft:'# 回顾\n正确草稿',draftUpdatedAt:'2026-09-09T00:01:00Z'};
      write(active,{type:'terminal',status:'success',result:{content:candidate.draft,updatedAt:candidate.draftUpdatedAt}});
      active.end(); active = null;
      await page.getByRole('button',{name:'确认保存',exact:true}).waitFor();
      await page.getByText('正确草稿',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('复盘生成预览').count(), 0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth + 1),true);
      assert.deepEqual(errors,[]);
      console.log(`PASS ${width}px ${domain}: live analysis status, text, cancellation preserving old draft, repair replacement, final editor, encouragement failure fallback`);
      await context.close();
    }
  } finally {
    active?.end(); encouragement?.end(); await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error);process.exitCode=1});
