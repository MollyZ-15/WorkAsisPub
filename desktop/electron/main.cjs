'use strict';
const { app, BrowserWindow, session, shell, dialog, Menu, safeStorage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startBridge } = require('./bridge.cjs');
const { createCredentialStorage } = require('./credential-storage.cjs');
const { installDisplaySettings } = require('./display-settings.cjs');
const { prepareEnvironment } = require('./runtime-env.cjs');
const { ORIGIN, localUrl, isObsidianOpen, officialBrowserUrl } = require('./local-origin.cjs');
const selfTest = process.argv.includes('--self-test');
const dataRoot = selfTest
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'WorkAsis 桌面验收 '))
  : process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'WorkAsisPub')
    : path.join(app.getPath('appData'), 'WorkAsisPub');
fs.mkdirSync(dataRoot, { recursive: true });
app.setPath('userData', path.join(dataRoot, 'electron-profile'));
app.setName('WorkAsis');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
let win, backend;
let backendExited = false;
const logFile = selfTest ? path.join(dataRoot, 'electron.log') : path.join(dataRoot,'launcher.log');
function log(data) { try { fs.appendFileSync(logFile, String(data) + '\n'); } catch {} }
function block() { return new Response('Local WorkAsis only', { status: 403 }); }
function startBackend() {
  const appDir = path.join(process.resourcesPath, 'workasis-app');
  const nodePath = path.join(process.resourcesPath, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
  const env = prepareEnvironment(dataRoot, nodePath);
  // A packaged self-test must never read or update the actual user's registry.
  if (selfTest) { env.APPDATA = path.join(dataRoot, 'test-appdata'); env.HOME = path.join(dataRoot, 'test-home'); env.WORKASIS_SDK_SELFTEST='1'; delete env.WORKASIS_DEEPSEEK_API_KEY; for(const n of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy']) delete env[n]; }
  backend = startBridge({
    appDir, nodePath, workerPath: path.join(__dirname,'worker.cjs'),
    env, credentialStorage:createCredentialStorage({safeStorage,dataRoot}), log,
  });
  backendExited = false;
  return backend.ready;
}
async function stopBackend() { if (backend && !backendExited) { backendExited = true; await backend.stop(); } }
async function openObsidian(target) {
  // Exercise the real Electron navigation boundary in the packaged smoke test,
  // but leave the OS association and any real Obsidian installation untouched.
  if (selfTest) { fs.appendFileSync(path.join(dataRoot, 'obsidian-open-receipt.txt'), target + '\n'); return; }
  await shell.openExternal(target);
}
async function openOfficialBrowser(target) {
  // Exact allowlist re-validation at the native boundary. The self-test records
  // the same handoff without actually opening a browser or account session.
  const url = officialBrowserUrl(target);
  if (!url) throw new Error('不支持的外部链接');
  if (selfTest) { fs.appendFileSync(path.join(dataRoot, 'official-browser-open-receipt.txt'), url + '\n'); return; }
  await shell.openExternal(url);
}
function route(event) {
  const target = event.url;
  if (localUrl(target)) return;
  event.preventDefault();
  if (event.isMainFrame && isObsidianOpen(target)) void openObsidian(target).catch(err => dialog.showErrorBox('无法打开 Obsidian', String(err)));
}
async function run() {
  await startBackend();
  const ses = session.fromPartition('persist:workasis');
  // These are virtual resource requests dispatched via Electron/Node IPC.
  // There is intentionally no DNS lookup, TCP listener, or proxy setting change.
  ses.protocol.handle('https', async request => {
    if (!localUrl(request.url) || (request.initiatorOrigin && request.initiatorOrigin !== ORIGIN) ||
        request.headers.get('sec-fetch-site') === 'cross-site') return block();
    try {
      const response = await backend.request(request, { initiatorOrigin: request.initiatorOrigin });
      // Only the isolated synthetic self-test emits transport metadata; never
      // log a prompt, credential, URL query, body or a real user's activity.
      if (selfTest && request.method === 'POST' && new URL(request.url).pathname === '/api/work/performance') {
        const classify = value => !value ? 'missing' : value === ORIGIN ? 'local' : 'other';
        log(JSON.stringify({test: 'writing-ipc', origin: classify(request.headers.get('origin')), initiator: classify(request.initiatorOrigin), fetchSite:request.headers.get('sec-fetch-site'), status:response.status, contentType:response.headers.get('content-type')}));
      }
      return response;
    }
    catch (err) { log(err); return new Response('本地请求失败，请查看 launcher.log', { status: 502 }); }
  });
  ses.protocol.handle('http', block);
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*','ws://*/*','wss://*/*'] }, (details, callback) => callback({ cancel: !localUrl(details.url) }));
  ses.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  ses.setPermissionCheckHandler(() => false);
  // No external frames or navigation in the renderer. Explicitly requested
  // allowlisted public authorization links and Obsidian are handed to the OS.
  win = new BrowserWindow({
    width: 1350, height: 900, minWidth: 800, minHeight: 600, show: !selfTest,
    title: 'WorkAsis', webPreferences: {
      session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false,
      preload: path.join(__dirname,'display-preload.cjs'),
      webSecurity: true, webviewTag: false, safeDialogs: true,
    },
  });
  const displaySettings=installDisplaySettings({win,dataRoot,selfTest});
  win.webContents.on('will-frame-navigate', route);
  win.webContents.on('will-redirect', route);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isObsidianOpen(url)) void openObsidian(url).catch(err => log(err));
    else if (officialBrowserUrl(url)) void openOfficialBrowser(url).catch(() =>
      dialog.showErrorBox('无法打开系统浏览器', '请复制设置页的微信读书官方授权链接，在浏览器中手动打开。'));
    return { action: 'deny' };
  });
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'WorkAsis', submenu: [
      { label: '打开数据目录', click: () => void shell.openPath(dataRoot) },
      { label: '工作台', click: () => void win.loadURL(ORIGIN + '/work') },
      { type: 'separator' }, { role: 'quit', label: '退出' },
    ] },
    { label: '编辑', submenu: [{ role: 'undo' },{ role: 'redo' },{ type: 'separator' },{ role: 'cut' },{ role: 'copy' },{ role: 'paste' },{ role:'selectAll' }] },
    { label: '视图', submenu: [{ role: 'reload' },...displaySettings.menuItems,{ role:'togglefullscreen' }] },
  ]));
  if (selfTest) {
    // An intentionally unreachable proxy in the test session only. The virtual
    // resource path must still work without a local server or network access.
    await ses.setProxy({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
    await require('./smoke.cjs').smoke({ win, dataRoot, startBackend, stopBackend, backend: () => backend });
    app.exit(0);
  } else {
    await win.loadURL(ORIGIN + '/work');
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => { if (!backendExited && backend) { event.preventDefault(); void stopBackend().finally(() => app.quit()); } });
  app.whenReady().then(run).catch(async error => {
    log(error.stack || error);
    if (!selfTest) dialog.showErrorBox('WorkAsis 无法启动', '请完整解压并查看 launcher.log。\n' + error.message);
    await stopBackend();
    app.exit(1);
  });
}
