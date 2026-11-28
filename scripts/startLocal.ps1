param([switch]$BuildSession)
$ErrorActionPreference = 'Stop'
$stageRoot = Split-Path -Parent $PSScriptRoot
$bun = Join-Path $stageRoot 'tools/bun143/bun.exe'
if (!(Test-Path -LiteralPath $bun)) { throw "Missing project Bun: $bun" }
foreach($relativeDirectory in @('logs','experiments/sessionHistory/data','experiments/fullToonflow/data/workspaces','experiments/unifiedTake')) {
  New-Item -ItemType Directory -Force (Join-Path $stageRoot $relativeDirectory) | Out-Null
}
if ($BuildSession) {
  Push-Location $stageRoot
  try { & $bun run scripts/buildSession.ts; if ($LASTEXITCODE -ne 0) {throw 'Session build failed'} }
  finally { Pop-Location }
}
$env:AI_STAGE_DATA=Join-Path $stageRoot 'experiments/sessionHistory/data'
$env:AI_STAGE_ROOT=$stageRoot
$env:AI_STAGE_WORKSPACE_ROOTS=(Join-Path $stageRoot 'experiments/fullToonflow/data/workspaces')+';'+(Join-Path $stageRoot 'experiments/unifiedTake')
function Start-StageService($port,$entry,$logName,$serviceDirectory=$stageRoot,$serviceArguments=@($entry)) {
  $listener=Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if ($listener) {
    $running=Get-CimInstance Win32_Process -Filter "ProcessId=$($listener[0].OwningProcess)"
    if ($running.CommandLine.Replace('\','/') -notlike ('*'+$entry.Replace('\','/')+'*')) {throw "Port $port belongs to another program"}
    Write-Host "Already running: $port"
    return
  }
  Start-Process -FilePath $bun -ArgumentList $serviceArguments -WorkingDirectory $serviceDirectory -WindowStyle Hidden -RedirectStandardOutput (Join-Path $stageRoot "logs/$logName.out.log") -RedirectStandardError (Join-Path $stageRoot "logs/$logName.err.log") | Out-Null
  for($attempt=0;$attempt -lt 40;$attempt++) {
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {Write-Host "Ready: $port";return}
    Start-Sleep -Milliseconds 250
  }
  throw "Service $port did not start; see logs/$logName.err.log"
}
Start-StageService 5311 'build/session/server.js' 'sessionHistory'
$webEntry=Join-Path $stageRoot 'experiments/fullToonflow/start.ts'
Start-StageService 5300 $webEntry 'fullToonflow' (Join-Path $stageRoot 'vendor/Toonflow-app-master') @('--tsconfig-override','apps/server/tsconfig.json',('"'+$webEntry+'"'))
Write-Host 'Open AI Stage: http://127.0.0.1:5300/#/stage .'
if (Test-Path -LiteralPath (Join-Path $env:AI_STAGE_DATA 'reasonerConnection.json')) { Write-Host 'Private actor model connection configured; its SSH tunnel must be running.' }
else { Write-Host 'Private actor model connection is not configured.' }
if (Test-Path -LiteralPath (Join-Path $env:AI_STAGE_DATA 'sageConnection.json')) { Write-Host 'Sage world tasks configured; native Sage, the private callback relay and SSH tunnels must also be ready.' }
