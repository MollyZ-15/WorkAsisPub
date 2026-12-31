import {writeFileSync} from 'node:fs';
import path from 'node:path';
// All capability-bearing base/SDK rows are explicitly disabled. A second
// independent call guard is required by the SDK server's startup dependency.
const disabled = [
  'tool-plugin-manager','plugin-manager','tool-working-directory','tool-bash','tool-pwsh','tool-jobs',
  'tool-fs','tool-fs-search','tool-skill','skill-filesystem','agent-instructions','tool-agent-team',
  'tool-subagent-control','tool-subagent','tool-subagent-fork','tool-workflow','tool-todo','tool-goal',
  'mcp-resources','tool-web','tool-office','tool-schedule','tool-ask-user','present','workspace-dependencies','skill-office',
  'schedule','office-kit','web','web-search-deepseek','web-deepseek-api','web-fetch-http',
  'session-telemetry-otel','otel','llm-pi-ai','llm-deepseek-account','command-goal','goal-round-driver',
  'plan-mode','command-compact','tool-executor-ptc'
];
export function writeProfile(directory, snapshotPath, nodePath, scriptDir, writing=false) {
  const patch = disabled.map(id => ({id,disabled:true}));
  patch.push({id:'llm-deepseek',config:{baseURL:'https://api.deepseek.com/anthropic',models:[{id:'deepseek-flash',inputModalities:['text']},{id:'deepseek-v4-pro',inputModalities:['text']}],thinking:'disabled',reasoningEffort:'off'}});
  patch.push({id:'sdk-jsonrpc-server',inject:['sdkAppStartup','loader','workasisSdkGuard','workasisSdkStream']});
  // JSON is valid YAML and does not interpret values as YAML expressions.
  patch.push({insert:[
    {id:'workasis-guard',name:path.join(scriptDir,'guard.mjs'),config:{writing}},
    {id:'workasis-stream',name:path.join(scriptDir,'stream.mjs')},
    ...writing?[]:[{id:'workasis-history',name:'@deepseek-ai/dsh-mcp-client',config:{
      serverName:'workasis',transport:'stdio',command:nodePath,
      args:['--require',path.join(scriptDir,'no-listen.cjs'),path.join(scriptDir,'history-server.mjs'),snapshotPath],
      cwd:directory, startupTimeoutMs:15000,failOnStartupError:true,reconnect:{enabled:false}
    }}]
  ]});
  const file=path.join(directory,'profile.patch.yml');
  writeFileSync(file,JSON.stringify(patch),{mode:0o600});
  return file;
}
