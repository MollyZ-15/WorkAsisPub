const http = require("node:http");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const { chromium } = require("../playwright.cjs");

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ["tests/achievements/browser-pending-domain.tsx"],
    bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  });
  const css = await require("../taskbook/browser-styles.cjs")();
  const server = http.createServer((req, res) => {
    if (req.url === "/bundle.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(bundle.outputFiles[0].text); }
    if (req.url === "/style.css") { res.setHeader("Content-Type", "text/css"); return res.end(css.css); }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH,args:["--no-sandbox"] } : {}) });
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const [width, domain, target] of [[390, "life", "work"], [1280, "work", "life"]]) {
      const page = await browser.newPage({ viewport: { width, height: 850 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const candidate = id => ({ id, kind: "ai", domain, title: `候选${id}`, date: "2026-12-30", note: "小记", source: "原日记" });
      let items = [candidate("1"), candidate("2")];
      let writes = [], fail = true;
      await page.route("**/api/**", async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.pathname === "/api/achievements/pending") {
          assert.equal(url.searchParams.get("domain"), domain);
          return route.fulfill({ json: { items } });
        }
        if (url.pathname === "/api/achievements/pending/confirm") {
          const body = req.postDataJSON();
          writes.push(body);
          if (fail) { fail = false; return route.fulfill({ status: 409, json: { error: "临时保存失败" } }); }
          items = items.filter(item => item.id !== body.id);
          return route.fulfill({ json: { items, confirmedDomain: body.targetDomain } });
        }
        if (url.searchParams.get("preview") === "true") return route.fulfill({ json: { nextColor: "purple" } });
        return route.fulfill({ json: { items: [] } });
      });
      await page.goto(origin + (domain === "work" ? "/work" : "/"));
      await page.getByRole("button", { name: "预览" }).first().click();
      const dialog = page.getByRole("dialog");
      const life = dialog.getByRole("radio", { name: "生活成就" });
      const work = dialog.getByRole("radio", { name: "工作成就" });
      const current = domain === "life" ? life : work;
      const other = target === "life" ? life : work;
      assert.equal(await current.isChecked(), true);
      await other.check();
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal(writes.length, 0);
      await page.getByRole("button", { name: "预览" }).first().click();
      assert.equal(await current.isChecked(), true, "取消不能提前改变候选");
      await other.check();
      const targetLabel = target === "work" ? "工作" : "生活";
      const confirm = dialog.getByRole("button", { name: "确认上墙 · " + targetLabel });
      await confirm.click();
      await dialog.getByRole("alert").waitFor();
      assert.equal(await other.isChecked(), true, "失败重试保留选择");
      await confirm.click();
      await dialog.waitFor({ state: "detached" });
      await page.getByRole("status").filter({ hasText: "已上墙至" + targetLabel + "成就墙" }).waitFor();
      assert.deepEqual(writes.map(({ id, domain, targetDomain }) => ({ id, domain, targetDomain })), [
        { id: "1", domain, targetDomain: target }, { id: "1", domain, targetDomain: target },
      ]);
      assert.equal(await page.getByRole("link", { name: "前往查看" }).getAttribute("href"), target === "work" ? "/work/achievements" : "/achievements");
      await page.getByRole("button", { name: "预览" }).click();
      assert.equal(await current.isChecked(), true, "下一条候选不继承上一次选择");
      await other.check();
      await confirm.click();
      await dialog.waitFor({ state: "detached" });
      await page.getByRole("status").filter({ hasText: "已上墙至" + targetLabel + "成就墙" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "预览" }).count(), 0);
      assert.deepEqual(errors, []);
      console.log(`PASS: ${width}px ${domain}->${target}, cancel/error/retry/next candidate/last-result link`);
      await page.close();
    }
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
