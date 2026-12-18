/** work-life 对齐 P1 的浏览器烟测(手动跑):node tests/agent/browser-work-parity.cjs [origin] */
const assert = require('node:assert/strict');
const { chromium } = require('../playwright.cjs');
const ORIGIN = process.argv[2] ?? 'http://localhost:3000';
// 密码不落库:WLA_PASSWORD=... node tests/agent/browser-work-parity.cjs [origin]
const PASSWORD = process.env.WLA_PASSWORD;
if (!PASSWORD) { console.error('需要 WLA_PASSWORD 环境变量'); process.exit(2); }

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));

  // 登录
  await page.goto('' + ORIGIN + '/login');
  await page.fill('input[type=password]', PASSWORD);
  await page.click('button[type=submit]');
  // dev 首次编译较慢;登录 action 的客户端跳转偶尔不落地,兜底显式 goto
  await page.waitForTimeout(8000);
  if (page.url().includes('/login')) await page.goto('' + ORIGIN + '/');
  await page.waitForSelector('text=年度目标', { timeout: 30000 });

  // 工作台(共享仪表盘,work 域)
  await page.goto('' + ORIGIN + '/work');
  await page.waitForSelector('text=年度目标', { timeout: 10000 });
  const dashText = await page.textContent('body');
  assert.ok(dashText.includes('韧性看网'), '工作台应显示 work 目标');
  assert.ok(!dashText.includes('连续记录'), 'work 工作台不应显示 streak');
  assert.ok(!(await page.locator('text=图书馆').count()), 'work 工作台不应有图书馆卡');

  // work 任务书
  await page.goto('' + ORIGIN + '/work/taskbook');
  await page.waitForSelector('text=韧性看网', { timeout: 20000 });
  const tbText = await page.textContent('body');
  assert.ok(!(await page.locator('button:has-text("习惯管理")').count()), 'work 任务书不应有习惯管理页签');

  // work 目标页
  await page.goto('' + ORIGIN + '/work/goals');
  await page.waitForSelector('text=韧性看网', { timeout: 20000 });
  const gText = await page.textContent('body');
  assert.ok(gText.includes('韧性看网') && gText.includes('任职') && gText.includes('业务重保'), 'work 目标页应显示 3 个迁移目标');
  assert.ok(!gText.includes('单词'), 'work 目标页不应显示 life 目标');

  // 新建目标对话框:来源选项受限
  await page.click('text=新建目标');
  await page.waitForTimeout(500);
  assert.ok(await page.locator('button:has-text("计划勾选")').count(), '应有计划勾选来源');
  assert.ok(!(await page.locator('button:has-text("习惯打卡")').count()), '不应有习惯打卡来源');
  assert.ok(!(await page.locator('button:has-text("图书馆读完")').count()), '不应有图书馆来源');
  await page.keyboard.press('Escape');

  // work 时光轴:只有复盘,没有日记入口
  await page.goto(ORIGIN + '/work/timeline');
  await page.waitForSelector('text=时光轴', { timeout: 20000 });
  await page.waitForTimeout(1500);
  assert.ok(!(await page.locator('button:has-text("写今天")').count()), 'work 时光轴不应有「写今天」');
  assert.ok(await page.locator('button:has-text("本周复盘")').first().count() || (await page.textContent('body')).includes('周复盘'), 'work 时光轴应有周复盘');
  assert.ok(!(await page.locator('button:has-text("日记")').count()), 'work 时光轴不应有日记筛选项');
  const wtl = await page.textContent('body');
  assert.ok(!wtl.includes('打卡'), 'work 时光轴复盘模板不应出现打卡');

  // 导航:work 含时光轴,不含图书馆
  const navText = await page.locator('nav').first().textContent().catch(() => '');
  assert.ok((await page.locator('a[href="/work/timeline"]').count()) >= 1, 'work 导航应含时光轴');
  assert.ok(!(await page.locator('a[href="/library"]').count()), 'work 导航不应含图书馆');

  // life 任务书回归:习惯管理页签仍在
  await page.goto('' + ORIGIN + '/taskbook');
  await page.waitForSelector('text=任务书', { timeout: 10000 });
  assert.ok(await page.locator('button:has-text("习惯管理")').count(), 'life 任务书应保留习惯管理页签');

  assert.deepEqual(errors, [], '页面不应有 JS 异常');
  await browser.close();
  console.log('SMOKE OK');
})().catch(e => { console.error('SMOKE FAIL:', e.message); process.exit(1); });
