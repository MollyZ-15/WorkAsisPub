'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { HOST } = require('./local-origin.cjs');
function prepareEnvironment(dataRoot, nodePath) {
  for (const dir of ['vault', 'data']) fs.mkdirSync(path.join(dataRoot, dir), { recursive: true });
  const env = {};
  for (const key of ['SystemRoot','WINDIR','ComSpec','TEMP','TMP','TMPDIR','USERPROFILE','HOME','LOCALAPPDATA','APPDATA','ProgramData','USERNAME','USERDOMAIN','OS','SystemDrive','LANG','TZ','WORKASIS_DEEPSEEK_API_KEY','HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','NO_PROXY','no_proxy','ALL_PROXY','all_proxy']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  Object.assign(env, {
    PATH: [path.dirname(nodePath), process.platform === 'win32' ? path.join(env.SystemRoot || 'C:\\Windows','System32') : '/usr/bin:/bin'].join(path.delimiter),
    HOSTNAME: HOST, PORT: '443', NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
    REVIEW_AUTO: 'off', WORKASIS_PORTABLE: '1', WORKASIS_DESKTOP: '1', WORKASIS_PORTABLE_INSTANCE: randomBytes(32).toString('hex'),
    VAULT_PATH: path.join(dataRoot,'vault'), DATABASE_PATH: path.join(dataRoot,'data','index.db'),
    APP_DB_PATH: path.join(dataRoot,'data','app.db'), AGENT_BACKEND: 'desktop-sdk', DSH_HOME: path.join(dataRoot,'data','dsh'),
  });
  for (const name of ['WEREAD','BBDC','CALDAV','XUNJI','LIBRARY_PROGRESS','QUANTITY_SYNC']) env[name + '_SCHEDULER_DISABLED'] = '1';
  return env;
}
module.exports = { prepareEnvironment };
