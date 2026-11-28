$ErrorActionPreference = 'Stop'
$stageRoot = Split-Path -Parent $PSScriptRoot
$bun = Join-Path $stageRoot 'tools/bun143/bun.exe'
$previousStageBuild = $env:VITE_AI_STAGE
try {
  $env:VITE_AI_STAGE = '1'
  Push-Location (Join-Path $stageRoot 'vendor/Toonflow-app-master/packages/nodes/trumanMap')
  try { & $bun run build; if ($LASTEXITCODE -ne 0) { throw 'AI Stage scene build failed' } } finally { Pop-Location }
  Push-Location (Join-Path $stageRoot 'vendor/Toonflow-app-master/apps/web')
  try { & $bun run build; if ($LASTEXITCODE -ne 0) { throw 'AI Stage web build failed' } } finally { Pop-Location }
  Copy-Item -LiteralPath (Join-Path $stageRoot 'vendor/Toonflow-app-master/build/nodes/trumanMap.umd.js') -Destination (Join-Path $stageRoot 'experiments/fullToonflow/data/nodes/trumanMap.umd.js')
} finally { $env:VITE_AI_STAGE = $previousStageBuild }
