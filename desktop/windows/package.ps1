$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location $repo
# Build ONLY on Windows x64. Native SQLite/sharp binaries must match the bundled Node ABI.
if (-not $IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne 'X64') { throw 'Windows x64 host required' }
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$npm = Join-Path (Split-Path $node -Parent) "npm.cmd"
if (-not (Test-Path $npm)) { throw "npm.cmd missing next to selected Node 24" }
$nodeVersion = & $node -p 'process.version'
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v24\.') { throw 'Installed build-time Node 24 required' }

$stage = Join-Path $repo 'dist-portable/WorkAsis-Windows-x64'
$dist = Split-Path $stage -Parent
if (Test-Path $stage) { throw "Staging directory already exists; use a clean checkout" }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
$app = Join-Path $stage 'app'
$runtime = Join-Path $stage 'runtime'
New-Item -ItemType Directory -Path $app,$runtime -Force | Out-Null
$env:NEXT_TELEMETRY_DISABLED = '1'
# A fresh checkout only; no real data or user config in the build.
foreach ($item in @('vault','data','.env','.env.local','.env.production.local')) { if (Test-Path $item) { throw "Refuse packaging checkout containing $item" } }
& $npm ci --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
& $npm exec -- vitest run tests/settings/vault-obsidian-ui.test.ts
if ($LASTEXITCODE -ne 0) { throw 'Vault/Obsidian compatibility tests failed' }
& $npm run build
if ($LASTEXITCODE -ne 0) { throw 'Next.js build failed' }
# Stage only the app's build output, checked-in assets and production dependencies.
# Do not copy Next's standalone traces: static analysis of macOS-only execFile paths can
# attempt to copy a Windows runner's PATH directories. Install from the checked-in lock instead.
Copy-Item 'package.json','package-lock.json','next.config.ts' -Destination $app
Copy-Item '.next' (Join-Path $app '.next') -Recurse -Force
$buildCache = Join-Path $app '.next/cache'
if (Test-Path $buildCache) { Remove-Item $buildCache -Recurse -Force }
Get-ChildItem (Join-Path $app '.next') -Recurse -File -Filter '*.nft.json' | Remove-Item -Force
Copy-Item 'public' (Join-Path $app 'public') -Recurse -Force
Push-Location $app
try {
  & $npm ci --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'Production dependencies installation failed' }
} finally { Pop-Location }
Copy-Item $node (Join-Path $runtime 'node.exe')
# Record runtime version and hash for reproducibility.
Write-Host "Bundled Node: $nodeVersion"
& (Join-Path $runtime 'node.exe') --version
& dotnet publish (Join-Path $PSScriptRoot 'WorkAsisLauncher.csproj') -c Release -r win-x64 --self-contained true -o (Join-Path $dist 'launcher-build')
if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed' }
Copy-Item (Join-Path $dist 'launcher-build/WorkAsis.exe') (Join-Path $stage 'WorkAsis.exe')
Copy-Item (Join-Path $PSScriptRoot 'README-zh-CN.txt') (Join-Path $stage 'README.txt')
if (Test-Path 'LICENSE') { Copy-Item 'LICENSE' (Join-Path $stage 'LICENSE') }
# Verify exact bundled binary loads native SQLite. No globally installed Node used for this test.
Push-Location $app
try {
  & (Join-Path $runtime 'node.exe') -e 'const DB=require("better-sqlite3");const db=new DB(":memory:");if(db.prepare("SELECT 1 AS n").get().n!==1)process.exit(1);db.close();console.log("Native SQLite verified")'
  if ($LASTEXITCODE -ne 0) { throw 'Bundled SQLite smoke test failed' }
} finally { Pop-Location }
# Disallow accidental data/secrets or local configuration in shipped payload.
$leaks = Get-ChildItem $stage -Recurse -Force -File | Where-Object { $_.Name -match '^(\.env(?:$|\.)|app\.db(?:-wal|-shm)?$|index\.db(?:-wal|-shm)?$)' }
if ($leaks) { throw "Unexpected local data/config in bundle: $($leaks.FullName -join ', ')" }
$archive = Join-Path $dist 'WorkAsis-Windows-x64.zip'
& tar.exe -a -c -f $archive -C $dist 'WorkAsis-Windows-x64'
if ($LASTEXITCODE -ne 0) { throw 'ZIP creation failed' }
# Test the same archive end users will extract, in a path with Unicode and spaces.
$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
$unpacked = Join-Path $tempRoot ("WorkAsis 便携验收 " + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $unpacked | Out-Null
[System.IO.Compression.ZipFile]::ExtractToDirectory($archive, $unpacked)
$exe = Join-Path $unpacked 'WorkAsis-Windows-x64/WorkAsis.exe'
$stdout = Join-Path $dist 'smoke-stdout.txt'
$stderr = Join-Path $dist 'smoke-stderr.txt'
$p = Start-Process -FilePath $exe -ArgumentList '--self-test' -PassThru -Wait -RedirectStandardOutput $stdout -RedirectStandardError $stderr
Get-Content $stdout,$stderr
if ($p.ExitCode -ne 0) { throw "Extracted launcher self-test failed ($($p.ExitCode))" }
$sum = (Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant()
Set-Content (Join-Path $dist 'WorkAsis-Windows-x64.sha256') "$sum  WorkAsis-Windows-x64.zip" -Encoding ascii
Write-Host "Verified archive SHA256: $sum"
