'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomInt } = require('node:crypto');
const { HOST } = require('./local-origin.cjs');
function prepareEnvironment(dataRoot, nodePath) {
  for (const dir of ['vault', 'data']) fs.mkdirSync(path.join(dataRoot, dir), { recursive: true });
  const env = {};
  for (const key of ['SystemRoot','WINDIR','ComSpec','TEMP','TMP','TMPDIR','USERPROFILE','HOME','LOCALAPPDATA','APPDATA','ProgramData','USERNAME','USERDOMAIN','OS','SystemDrive','LANG']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const ports = new Set();
  while (ports.size < 4) ports.add(randomInt(49152,65536));
  const [internal,proxy,control,drain] = ports;
  Object.assign(env, {
    PATH: [path.dirname(nodePath), ...(process.platform === 'win32' ? [path.join(env.SystemRoot || 'C:\\Windows','System32'),path.join(env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0')] : ['/usr/bin','/bin'])].join(path.delimiter),
    HOSTNAME: HOST, PORT: '443', NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
    WORKASIS_PORTABLE: '1', WORKASIS_DESKTOP: '1', WORKASIS_PORTABLE_INSTANCE: randomBytes(32).toString('hex'),
    VAULT_PATH: path.join(dataRoot,'vault'), DATABASE_PATH: path.join(dataRoot,'data','index.db'),
    APP_DB_PATH: path.join(dataRoot,'data','app.db'), AGENT_BACKEND: 'dsh', DSH_INTERNAL_SECRET: randomBytes(32).toString('hex'),
    AUTH_SECRET: randomBytes(32).toString('hex'), WORKASIS_DESKTOP_DSH: '1',
    DSH_INTERNAL_PORT: String(internal), DSH_PROXY_PORT: String(proxy), DSH_CONTROL_PORT: String(control), DSH_DRAIN_PORT: String(drain),
    DSH_HOME: path.join(dataRoot,'data','dsh'),
  });
  for (const name of ['WEREAD','BBDC','CALDAV','XUNJI','LIBRARY_PROGRESS','QUANTITY_SYNC']) env[name + '_SCHEDULER_DISABLED'] = '1';
  return env;
}
module.exports = { prepareEnvironment };
