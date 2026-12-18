// Real React components with deterministic API fixtures; does not modify the user's vault.
const { chromium } = require('../playwright.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = process.cwd();
(async () => {
  const bundle = await require('esbuild').build({ absWorkingDir: root, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', stdin: { resolveDir: root, loader: 'tsx', contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import TravelPanel,{TravelCard,useTravel} from './components/travel/TravelPanel'; function App(){const {data}=useTravel();return <main className="mx-auto max-w-[1100px] p-4"><TravelPanel/><div style={{width:258}}>{data&&<TravelCard visits={data.visits}/>}</div></main>} createRoot(document.getElementById('root')).render(<App/>);` } });
  const css = await require('postcss')([require('@tailwindcss/postcss')({ base: root })]).process(fs.readFileSync('app/globals.css', 'utf8'), { from: path.join(root, 'app/globals.css') });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    const catalog = JSON.parse(fs.readFileSync('public/travel/catalog.json'));
    let visits = [], nextId = 1;
    await page.route('https://travel.test/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/travel/')) return route.fulfill({ contentType: 'application/json', body: fs.readFileSync(path.join(root, 'public', url.pathname)) });
      if (url.pathname === '/api/travel') {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON();
          if (body.action === 'add') visits.push({ id: String(nextId++), regionId: body.regionId, country: catalog.find(r => r.id === body.regionId).country, date: body.date, note: body.note, recordedAt: new Date().toISOString() });
          if (body.action === 'delete') visits = visits.filter(v => v.id !== body.id);
        }
        const q = url.searchParams.get('q');
        if (!q) return route.fulfill({ json: { visits, candidates: [] } });
        // 译名对不上时服务端会另给一份相近建议:伊斯坦布尔 -> 伊斯坦堡省
        const regions = catalog.filter(r => r.name.includes(q));
        const suggestions = regions.length < 5 && q === '伊斯坦布尔' ? [catalog.find(r => r.id === 'TUR-2265')] : [];
        return route.fulfill({ json: { regions, suggestions } });
      }
      return route.fulfill({ contentType: 'text/html', body: `<style>${css.css}</style><div id="root"></div><script>window.process={env:{NODE_ENV:'development'}};</script><script>${bundle.outputFiles[0].text}</script>` });
    });
    for (const width of [1440, 390, 320]) {
      visits = [];
      await page.setViewportSize({ width, height: 950 });
      await page.goto('https://travel.test/');
      await page.getByRole('button', { name: '+ 记录去过' }).click();
      await page.getByPlaceholder('浙江 / California / Ontario').fill('浙江');
      await page.getByRole('button', { name: /浙江省 · Zhejiang/ }).click();
      await page.getByRole('button', { name: '保存足迹', exact: true }).click();
      // a4fb6f1 起国内展示成「中国-省份」,不再只有省名。
      await page.getByText('最近去过 · 中国-浙江省', { exact: false }).first().waitFor();
      // 有足迹后默认聚焦该国,点亮色为原型主紫
      await page.waitForFunction(() => document.querySelectorAll('path[fill="#8C7CF0"]').length > 0);
      await page.getByRole('button', { name: 'China', exact: true }).click();
      // 内联地图可缩放
      const box0 = await page.locator('svg[role="img"]').first().getAttribute('viewBox');
      await page.getByRole('button', { name: '放大地图' }).first().click();
      const box1 = await page.locator('svg[role="img"]').first().getAttribute('viewBox');
      assert.notEqual(box0, box1, 'inline zoom');
      await page.getByRole('button', { name: '重置', exact: true }).first().click();
      // 点击未去过的省州打开记录弹窗并预选该地区
      await page.locator('svg[role="img"]').first().locator('path[fill="#fff"]').first().click();
      await page.getByText('已选择:', { exact: false }).waitFor();
      await page.getByRole('button', { name: '关闭' }).click();
      // 点击已点亮地区直接打开展开弹窗
      await page.locator('path[fill="#8C7CF0"]').first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('选择地区回忆').waitFor();
      await dialog.getByRole('button', { name: '放大地图' }).click();
      await dialog.getByRole('button', { name: '重置', exact: true }).click();
      await dialog.getByLabel('选择地区回忆').selectOption('CHN-1820');
      await page.getByText('日期未记录', { exact: true }).waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow ${width}`);
      await dialog.getByRole('button', { name: '撤销这次到访' }).click();
      await page.getByText('还没有足迹，点右上角记录第一处', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
    }
    // 用户报的 bug:伊斯坦布尔/巴黎记录过,地图上却几乎看不到紫色。
    // 两处足迹分属两国,顺便验多国时默认是世界地图。
    const visited = (name, date) => {
      const r = catalog.find(x => x.name === name);
      return { id: r.id, regionId: r.id, country: r.country, date, note: '', recordedAt: new Date().toISOString() };
    };
    visits = [visited('伊斯坦堡省', '2025-10-01'), visited('巴黎', '2025-09-01')];
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.goto('https://travel.test/');
    await page.waitForFunction(() => document.querySelectorAll('path[fill="#8C7CF0"]').length > 0);
    const pressed = (name) => page.getByRole('button', { name, exact: true }).getAttribute('aria-pressed');
    assert.equal(await pressed('世界'), 'true', '多国时默认世界地图');
    assert.equal(await pressed('France'), 'false', '默认不聚焦最近去过的国家');
    // 首页卡片没有国家 tab,始终是世界视图,所以测量要限定在面板那张图上
    const map = page.locator('section#travel svg[role="img"]');
    // 切 tab 后边界要重新拉取,等面板那张图离开世界取景(宽 360°)再量
    const countryView = async () => {
      await page.waitForFunction(() => {
        const el = document.querySelector('section#travel svg[role="img"]');
        return el && Number(el.getAttribute('viewBox').split(' ')[2]) < 100;
      });
      return Number((await map.getAttribute('viewBox')).split(' ')[2]);
    };
    const purpleWidth = async () => {
      await page.locator('section#travel path[fill="#8C7CF0"]').first().waitFor();
      return page.locator('section#travel path[fill="#8C7CF0"]').first().evaluate(el => el.getBoundingClientRect().width);
    };
    await page.getByRole('button', { name: 'France', exact: true }).click();
    // 修复前:法国含海外领地,取景跨 121°,本土缩成小点;现在只剩本土+科西嘉
    const france = await countryView();
    assert(france > 5 && france < 30, `法国取景宽度 ${france}°`);
    const paris = await purpleWidth();
    // 巴黎本来就只有 0.247°×0.085°(巴黎省,不是都会区)。修复前取景跨 121°、要素只剩 4 个点,
    // 画出来 0.8px,和背景分不开;现在 3.6px 量级,一眼能看见,想细看还能放大。
    assert(paris >= 3, `巴黎渲染宽度 ${paris}px`);
    await page.getByRole('button', { name: 'Turkey', exact: true }).click();
    const istanbul = await countryView();
    assert(istanbul > 15 && istanbul < 25, `土耳其取景宽度 ${istanbul}°`);
    const province = await purpleWidth();
    assert(province >= 40, `伊斯坦堡省渲染宽度 ${province}px`);
    // 用户的原始诉求:输入「伊斯坦布尔」也要能选中伊斯坦堡省
    await page.getByRole('button', { name: '+ 记录去过' }).click();
    await page.getByPlaceholder('浙江 / California / Ontario').fill('伊斯坦布尔');
    await page.getByText('没有完全匹配，相近的地区').waitFor();
    await page.getByRole('button', { name: /伊斯坦堡省 · Istanbul/ }).click();
    await page.getByText('已选择:伊斯坦堡省', { exact: false }).waitFor();
    await page.getByRole('button', { name: '关闭' }).click();
    visits = [];
    assert.deepEqual(errors, []);
    console.log('PASS real TravelPanel/TravelCard: 1440/390/320, record dialog, country tabs, inline map zoom + region click opens expanded dialog, dialog zoom/reset/memories/deletion, prototype purple, world default with two countries, France/Turkey framing with a visible visited region, 伊斯坦布尔 -> 伊斯坦堡省 suggestion, no overflow or page errors. API fixtures, not live authenticated E2E.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
