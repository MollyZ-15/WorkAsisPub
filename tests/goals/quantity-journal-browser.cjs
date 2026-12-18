const http = require("node:http");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const { chromium } = require('../playwright.cjs');

(async () => {
   const bundle = await esbuild.build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import GoalJournal from './components/goals/GoalJournal'; createRoot(document.getElementById('root')).render(<GoalJournal legacy={location.search.includes('legacy') || location.search.includes('full')} goalRel="Personal/Goals/2026/saving.md" metricSource="quantity:q_saving01" fullHistory={location.search.includes('full')} allHref="/goals/saving?year=2026#journal" />);`, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"development"' }, plugins: [{ name: "router", setup(build) { build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "router", namespace: "test" })); build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export const usePathname = () => location.pathname; export const useRouter = () => ({ refresh() {} });", loader: "js" })); } }] });
  const css = await postcss([tailwind()]).process('@import "tailwindcss" source(none); @source "../../components/goals/GoalJournal.tsx"; @source "../../components/goals/TrendChart.tsx"; @source "../../components/goals/ReuseChips.tsx"; @source "../../components/goals/RecordingForm.tsx"; @source "../../components/goals/QuantityProgressForm.tsx"; :root { --border:#ddd; --background:#fff; --card:#fff; --muted:#eee; --primary:#8C7CF0; }', { from: "tests/goals/quantity-journal-browser.css" });
  const server = http.createServer((req, res) => {
    if (req.url === "/bundle.js") return res.end(bundle.outputFiles[0].text);
    if (req.url === "/style.css") { res.setHeader("content-type", "text/css"); return res.end(css.css); }
    res.setHeader("content-type", "text/html"); res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [1280, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = []; page.on("pageerror", error => errors.push(error.message));
      const posts = [], gets = [];
      let failSave = true, failJournalGet = false, syncMode = false;
      const today = new Date().toISOString().slice(0, 10), month = today.slice(0, 7);
      let records = Array.from({ length: 25 }, (_, i) => ({ id: `q-${i}`, date: today, value: i + 1, note: `progress-${i}`, kind: i === 1 ? "legacy-day" : "add", source: "manual", quantity: "q_saving01", editable: true, snapshot: `snapshot-${i}` }));
      let notes = Array.from({ length: 25 }, (_, i) => ({ source: `daily-${i}`, start: i, date: today, excerpt: `note-${i}`, text: `note-${i}`, measurements: [], editable: true, snapshot: "snapshot", blockId: `wa-note-${i}` }));
      await page.route("**/api/**", async route => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/goals/quantity-progress") {
          if (route.request().method() === "POST") {
            const body = route.request().postDataJSON(); posts.push({ path: url.pathname, body });
            if (failSave) { failSave = false; return route.fulfill({ status: 500, json: { error: "offline" } }); }
            if (body.mode === "edit-record") records = records.map(r => r.id === body.recordId ? { ...r, value: body.value, note: body.note, snapshot: "updated" } : r);
            else records.unshift({ id: body.operationId, date: today, createdAt: new Date().toISOString(), value: body.value, note: body.note || "latest-progress", kind: "add", source: "manual", quantity: "q_saving01", editable: true, snapshot: "new" });
          } else gets.push(url.pathname + url.search);
          return route.fulfill({ json: { records: url.searchParams.has("limit") ? records.slice(0, 3) : records, total: 30000, monthTotals: { [month]: 30000 }, unit: "元", allowNegative: false, mode: syncMode ? "sync" : "manual" } });
        }
        if (url.pathname === "/api/goals/journal") {
          if (route.request().method() === "POST") {
            const body = route.request().postDataJSON(); posts.push({ path: url.pathname, body });
            if (body.action === "create") notes.unshift({ ...notes[0], start: 100, excerpt: body.text, text: body.text, measurements: body.measurements });
            if (body.action === "edit") { notes[0] = { ...notes[0], text: body.text, excerpt: body.text }; failJournalGet = true; }
            return route.fulfill({ json: { saved: true } });
          }
          if (failJournalGet) return route.fulfill({ status: 500, json: { error: "refresh failed" } });
          gets.push(url.pathname + url.search);
          const offset = Number(url.searchParams.get("offset") || 0), limit = Math.min(Number(url.searchParams.get("limit")), 10);
          return route.fulfill({ json: { entries: notes.slice(offset, offset + limit), nextOffset: offset + limit < notes.length ? offset + limit : null, series: [{ name: "weight", unit: "kg", points: [{ date: "2026-09-01", value: 1, source: "a", start: 0 }, { date: today, value: 2, source: "b", start: 0 }] }] } });
        }
        return route.fulfill({ json: { goals: [], habits: [], items: [] } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const main = page.locator('#root > section');
      await main.getByRole('heading', { name: '我的碎碎念', exact: true }).waitFor();
      assert.equal(await main.locator(':scope > div > article').count(), 4);
      assert.equal(await main.getByRole('tab', { name: '进度', exact: true }).isVisible(), false);
      await main.getByRole('button', { name: '下一页', exact: true }).click();
      await main.locator(':scope > div > article').filter({ hasText: 'note-4' }).waitFor();
      assert.ok(gets.some(url => url.includes('limit=4&offset=4')));
      await main.getByRole('button', { name: '上一页', exact: true }).click();
      await main.locator(':scope > div > article').filter({ hasText: 'note-0' }).waitFor();
      // The remainder exercises the preserved ledger, not the main journal.
      await page.goto(`http://127.0.0.1:${server.address().port}/?legacy`);
      await page.getByRole("tab", { name: "进度", exact: true }).waitFor();
      assert.equal(await page.getByRole("tab", { name: "随记", exact: true }).getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("article").count(), 3);
      await page.getByLabel("随记文字").fill("draft remains");
      await page.getByRole("tab", { name: "进度", exact: true }).click();
      assert.equal(await page.getByText("数值趋势", { exact: true }).count(), 0);
      await page.getByRole("tab", { name: "随记", exact: true }).click();
      assert.equal(await page.getByLabel("随记文字").inputValue(), "draft remains");
      await page.getByRole("button", { name: "＃数值", exact: true }).click();
      await page.getByLabel("数值名称", { exact: true }).fill("weight");
      await page.getByLabel("数值", { exact: true }).fill("68.2");
      await page.getByLabel("单位", { exact: true }).fill("kg");
      await page.getByRole("button", { name: "保存", exact: true }).click();
      await page.getByText("已保存到日记", { exact: true }).waitFor();
      assert.equal(posts.length, 1); assert.equal(posts[0].path, "/api/goals/journal"); assert.deepEqual(posts[0].body.measurements, [{ name: "weight", value: 68.2, unit: "kg" }]);
      const history = page.getByLabel("历史筛选");
      await history.selectOption("progress");
      assert.equal(await page.locator("article").count(), 3);
      assert.equal(await page.getByText("数值趋势", { exact: true }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "删除原文", exact: true }).count(), 0);
      await page.locator("article").first().getByRole("button", { name: "编辑", exact: true }).click();
      await page.getByLabel("记录数量").fill("30");
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal(await page.getByLabel("记录数量").count(), 0);
      await page.locator("article").first().getByRole("button", { name: "编辑", exact: true }).click();
      await page.getByLabel("记录数量").fill("30");
      await page.locator("article").first().getByLabel("进度备注").fill("corrected record");
      failSave = false;
      await page.locator("article").first().getByRole("button", { name: "保存", exact: true }).click();
      await page.getByLabel("记录数量").waitFor({ state: "detached" });
      assert.equal(posts.at(-1).body.mode, "edit-record");
      assert.equal(posts.at(-1).body.date, today);
      assert((await page.locator("article").first().textContent()).includes("30 元 · corrected record"));
      assert.equal(await page.evaluate(() => document.body.innerText.includes("manual") || document.body.innerText.includes("legacy-day") || document.body.innerText.includes("Personal/")), false);
      posts.pop(); failSave = true;
      await page.getByRole("tab", { name: "进度", exact: true }).click();
      const progressMenu = page.locator("form details[data-menu]").filter({ visible: true });
      await progressMenu.locator("summary").click();
      await page.keyboard.press("Escape"); assert.equal(await progressMenu.getAttribute("open"), null);
      await progressMenu.locator("summary").click();
      await page.getByRole("button", { name: "月度调整", exact: true }).click();
      assert.equal(await progressMenu.getAttribute("open"), null);
      await page.getByLabel("正确月累计").fill("35000");
      await page.getByText("确认差额 +5000 元", { exact: false }).waitFor();
      await page.getByRole("button", { name: "保存", exact: true }).click();
      await page.getByRole("button", { name: "重试保存", exact: true }).waitFor();
      assert.equal(await page.getByRole("tab", { name: "随记", exact: true }).isDisabled(), true);
      await page.getByRole("button", { name: "重试保存", exact: true }).click();
      await page.getByText("已保存进度", { exact: true }).waitFor();
      assert.deepEqual(posts[1], posts[2]); assert.equal(posts[1].path, "/api/goals/quantity-progress"); assert.equal(posts[1].body.expectedTotal, 30000);
      await history.selectOption("all");
      assert((await page.locator("article").first().textContent()).includes("latest-progress"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow ${width}px`);
      await history.selectOption("note");
      const menu = page.locator("article details[data-menu]").first();
      const before = await page.locator("article").first().boundingBox();
      await menu.locator("summary").click();
      assert.equal((await page.locator("article").first().boundingBox()).height, before.height);
      await page.keyboard.press("Escape"); assert.equal(await menu.getAttribute("open"), null);
      await menu.locator("summary").click(); await page.getByRole("heading", { name: "历史记录" }).click(); assert.equal(await menu.getAttribute("open"), null);
      await page.getByRole("tab", { name: "随记", exact: true }).click();
      await page.getByRole("button", { name: "编辑数值 / 文字", exact: true }).first().click();
      await page.getByLabel("随记文字").fill("edit saved refresh failed");
      await page.getByRole("button", { name: "保存修改", exact: true }).click();
      await page.getByRole("button", { name: "仅刷新列表", exact: true }).waitFor();
      const writesAfterEdit = posts.length;
      failJournalGet = false;
      await page.getByRole("button", { name: "仅刷新列表", exact: true }).click();
      await page.getByRole("button", { name: "仅刷新列表", exact: true }).waitFor({ state: "detached" });
      assert.equal(posts.length, writesAfterEdit);
      assert.equal(await page.getByRole("link", { name: "查看全部" }).getAttribute("href"), "/goals/saving?year=2026#journal");
      await page.goto(`http://127.0.0.1:${server.address().port}/?full#journal`);
      await page.getByRole("button", { name: "加载更多记录", exact: true }).waitFor();
      assert.equal(await page.locator("article").count(), 20);
      const fullFilter = page.getByLabel("历史筛选");
      await fullFilter.selectOption("progress");
      assert.equal(await page.locator("article").count(), 20);
      await page.getByRole("button", { name: "加载更多记录", exact: true }).click();
      assert.equal(await page.locator("article").count(), records.length);
      await fullFilter.selectOption("note");
      await page.getByRole("button", { name: "加载更多记录", exact: true }).click();
      assert.equal(await page.locator("article").count(), notes.length);
      assert(gets.some(url => url.includes("offset=20")));
      assert(gets.some(url => url.includes("quantity-progress") && !url.includes("limit=")));
      syncMode = true;
      records = [{ id: "sync:bbdc:q:day", date: today, value: 36, note: "synced", kind: "add", source: "bbdc", quantity: "q_saving01", editable: false, canEditValue: false, canEditNote: true, snapshot: "sync-before", blockedReason: "不背单词同步数量只读，备注可编辑" }];
      await page.reload();
      await page.getByLabel("历史筛选").selectOption("progress");
      await page.locator("article").getByRole("button", { name: "编辑", exact: true }).click();
      assert.equal(await page.getByLabel("记录数量").evaluate(el => el.readOnly), true);
      await page.locator("article").getByLabel("进度备注").fill("personal sync note");
      await page.locator("article").getByRole("button", { name: "保存", exact: true }).click();
      await page.getByLabel("记录数量").waitFor({ state: "detached" });
      assert.equal(posts.at(-1).body.value, 36);
      assert.equal(posts.at(-1).body.note, "personal sync note");
      assert.equal(posts.at(-1).body.expectedSnapshot, "sync-before");
      assert((await page.locator("article").textContent()).includes("personal sync note"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      await page.close(); console.log(`quantity-journal-browser ${width}px: passed`);
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exit(1); });
