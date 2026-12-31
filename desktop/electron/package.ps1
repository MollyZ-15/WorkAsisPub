$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location $repo
if (-not $IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne 'X64') { throw 'Windows x64 host required' }
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$npm = Join-Path (Split-Path $node -Parent) 'npm.cmd'
if ((& $node -p 'process.version') -notmatch '^v24\.') { throw 'Node 24 is required for building' }
$env:NEXT_TELEMETRY_DISABLED = '1'
foreach ($item in @('vault','data','.env','.env.local','.env.production.local')) { if (Test-Path $item) { throw "Refuse packaging checkout containing $item" } }
$dist = Join-Path $repo 'dist-desktop'
$stage = Join-Path $dist 'WorkAsis-Desktop-Windows-x64'
if (Test-Path $stage) { throw 'A clean build directory is required' }
& $npm ci --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
& $node --test desktop/electron/memory-http.test.cjs desktop/electron/credential-storage.test.cjs desktop/electron/display-settings.test.cjs
if ($LASTEXITCODE -ne 0) { throw 'IPC transport unit test failed' }
& $npm exec -- vitest run tests/settings/vault-obsidian-ui.test.ts tests/settings/desktop-obsidian.test.ts tests/settings/desktop-ai-ui.test.ts tests/agent/desktop-health.test.ts tests/agent/ai-health.test.ts tests/settings/weread-ui.test.ts tests/weread/api-key-ui.test.ts tests/settings/extensions-state.test.ts tests/settings/layout.test.ts tests/settings/mode-card.test.ts tests/settings/template-library.test.ts
if ($LASTEXITCODE -ne 0) { throw 'Desktop settings and compatibility tests failed' }
& $node tests/desktop-sdk/sdk-smoke.mjs
if ($LASTEXITCODE -ne 0) { throw 'Pinned SDK MCP smoke failed' }
$env:TZ = 'Asia/Shanghai'
& $npm run typecheck
if ($LASTEXITCODE -ne 0) { throw 'Typecheck failed' }
& $npm run build
if ($LASTEXITCODE -ne 0) { throw 'Next.js build failed' }
& $node desktop/electron/bridge-smoke.cjs
if ($LASTEXITCODE -ne 0) { throw 'Real production build IPC smoke test failed' }
& $node tests/desktop-sdk/app-smoke.cjs
if ($LASTEXITCODE -ne 0) { throw 'Real SDK application IPC smoke failed' }
& $node tests/desktop-sdk/writing-ipc-acceptance.cjs
if ($LASTEXITCODE -ne 0) { throw 'SDK writing flow IPC acceptance failed' }
Push-Location $PSScriptRoot
try {
  & $npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'Electron npm ci failed' }
  # require() downloads Electron if not already materialized by its installer.
  # The dynamic installer may write progress to stdout. Use a dedicated receipt
  # rather than treating command output (possibly multiple lines) as a path.
  $electronPathReceipt = Join-Path ([System.IO.Path]::GetTempPath()) ("workasis-electron-" + [Guid]::NewGuid().ToString('N') + ".txt")
  & $node -e 'require("node:fs").writeFileSync(process.argv[1],require("electron"))' $electronPathReceipt
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $electronPathReceipt -PathType Leaf)) { throw 'Electron path receipt missing' }
  $electron = (Get-Content -LiteralPath $electronPathReceipt -Raw).Trim()
  Remove-Item -LiteralPath $electronPathReceipt -Force
  if ([string]::IsNullOrWhiteSpace($electron) -or -not (Test-Path -LiteralPath $electron -PathType Leaf) -or (Split-Path $electron -Leaf) -ne 'electron.exe') { throw 'Electron executable missing' }
  Write-Host "Electron runtime: $electron"
} finally { Pop-Location }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
Copy-Item (Join-Path (Split-Path $electron -Parent) '*') $stage -Recurse -Force
Rename-Item (Join-Path $stage 'electron.exe') 'WorkAsis.exe'
$resources = Join-Path $stage 'resources'
if (Test-Path (Join-Path $resources 'default_app.asar')) { Remove-Item (Join-Path $resources 'default_app.asar') -Force }
$shell = Join-Path $resources 'app'
$app = Join-Path $resources 'workasis-app'
$runtime = Join-Path $resources 'runtime'
New-Item -ItemType Directory -Path $shell,$app,$runtime -Force | Out-Null
# Electron consumes the local main entry; only code and platform runtime in this folder.
foreach ($file in @('main.cjs','bridge.cjs','worker.cjs','memory-http.cjs','local-origin.cjs','runtime-env.cjs','credential-storage.cjs','display-settings.cjs','display-preload.cjs','settings-smoke.cjs','fusion-smoke.cjs','smoke.cjs','wire.cjs')) { Copy-Item (Join-Path $PSScriptRoot $file) $shell }
Set-Content (Join-Path $shell 'package.json') '{"name":"WorkAsis","version":"1.0.0","main":"main.cjs","private":true}' -Encoding ascii
# Next's standalone tracing can copy runner-specific paths; install pinned production dependencies.
Copy-Item 'package.json','package-lock.json','next.config.ts' -Destination $app
Copy-Item '.next' (Join-Path $app '.next') -Recurse -Force
if (Test-Path (Join-Path $app '.next/cache')) { Remove-Item (Join-Path $app '.next/cache') -Recurse -Force }
Get-ChildItem (Join-Path $app '.next') -Recurse -File -Filter '*.nft.json' | Remove-Item -Force
Copy-Item 'public' (Join-Path $app 'public') -Recurse -Force
New-Item -ItemType Directory -Path (Join-Path $app 'server') -Force | Out-Null
Copy-Item 'server/desktop-sdk' (Join-Path $app 'server/desktop-sdk') -Recurse -Force
Push-Location $app
try {
  & $npm ci --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'Production npm ci failed' }
} finally { Pop-Location }
Copy-Item $node (Join-Path $runtime 'node.exe')
Copy-Item (Join-Path $PSScriptRoot 'README-zh-CN.txt') (Join-Path $stage 'README.txt')
Copy-Item 'LICENSE' (Join-Path $stage 'LICENSE')
$leaks = Get-ChildItem $stage -Recurse -Force -File | Where-Object { $_.Name -match '^(\.env(?:$|\.)|app\.db(?:-wal|-shm)?$|index\.db(?:-wal|-shm)?$)' }
if ($leaks) { throw 'Unexpected app data or secret files in package' }
$archive = Join-Path $dist 'WorkAsis-Desktop-Windows-x64.zip'
& tar.exe -a -c -f $archive -C $dist 'WorkAsis-Desktop-Windows-x64'
if ($LASTEXITCODE -ne 0) { throw 'ZIP creation failed' }
$unpacked = Join-Path $env:RUNNER_TEMP ('WorkAsis 桌面包 ' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $unpacked -Force | Out-Null
[System.IO.Compression.ZipFile]::ExtractToDirectory($archive, $unpacked)
$exe = Join-Path $unpacked 'WorkAsis-Desktop-Windows-x64/WorkAsis.exe'
$extractedApp = Join-Path $unpacked 'WorkAsis-Desktop-Windows-x64/resources/workasis-app'
$extractedNode = Join-Path $unpacked 'WorkAsis-Desktop-Windows-x64/resources/runtime/node.exe'
New-Item -ItemType Directory -Path (Join-Path $extractedApp 'tests') -Force | Out-Null
Copy-Item 'tests/desktop-sdk' (Join-Path $extractedApp 'tests/desktop-sdk') -Recurse -Force
Push-Location $extractedApp
try {
  & $extractedNode tests/desktop-sdk/sdk-smoke.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Extracted pinned SDK MCP smoke failed' }
} finally { Pop-Location }
$p = Start-Process -FilePath $exe -ArgumentList '--self-test' -PassThru -RedirectStandardOutput (Join-Path $dist 'smoke-stdout.txt') -RedirectStandardError (Join-Path $dist 'smoke-stderr.txt')
if (-not $p.WaitForExit(360000)) { Stop-Process -Id $p.Id -Force; throw 'Electron packaged smoke timed out' }
$p.Refresh()
$logs = Get-ChildItem $env:TEMP -Directory -Filter 'WorkAsis 桌面验收 *' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($logs -and (Test-Path (Join-Path $logs.FullName 'electron.log'))) { Copy-Item (Join-Path $logs.FullName 'electron.log') (Join-Path $dist 'electron.log'); Get-Content (Join-Path $dist 'electron.log') }
if ($logs) { Get-ChildItem $logs.FullName -Filter 'settings-*.png' -File | Copy-Item -Destination $dist }
if (Test-Path (Join-Path $dist 'smoke-stdout.txt')) { Get-Content (Join-Path $dist 'smoke-stdout.txt') | Where-Object { $_ -like 'SETTINGS_VISUAL *' } }
if ($p.ExitCode -ne 0) { throw "Electron extracted bundle smoke failed ($($p.ExitCode))" }
if (-not $logs -or -not (Test-Path (Join-Path $logs.FullName 'smoke-receipt.txt'))) { throw 'Missing actual Chromium smoke receipt' }
Get-Content (Join-Path $logs.FullName 'smoke-receipt.txt')
Copy-Item (Join-Path $logs.FullName 'smoke-receipt.txt') (Join-Path $dist 'smoke-receipt.txt')
# Both native EXE and the full unit/integration suite remain mandatory.
# Run the native gate first so a slow independent fixture cannot hide the
# actionable extracted-bundle diagnostics. No verified archive receipt or
# artifact is published unless BOTH gates succeed.
& $npm test
if ($LASTEXITCODE -ne 0) { throw 'Full test suite failed' }
$sum = (Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant()
Set-Content (Join-Path $dist 'WorkAsis-Desktop-Windows-x64.sha256') "$sum  WorkAsis-Desktop-Windows-x64.zip" -Encoding ascii
Write-Host "Verified archive SHA256: $sum"
