$ErrorActionPreference='Stop'
$stageRoot=Split-Path -Parent $PSScriptRoot
$bun=Join-Path $stageRoot 'tools/bun143/bun.exe'
$vendorRoot=Join-Path $stageRoot 'vendor/Toonflow-app-master'
$output=Join-Path $stageRoot 'build/remote'
New-Item -ItemType Directory -Force (Join-Path $output 'server') | Out-Null
Push-Location $vendorRoot
try {
 foreach($entry in @('startWeb','configureWeb','createReviewUser')) {
  & $bun build (Join-Path $stageRoot "deploy/spark/$entry.ts") --target=bun --minify --tsconfig-override apps/server/tsconfig.json --external '@silvia-odwyer/photon-node' --external '@firecrawl/anydoc' --external '@firecrawl/anydoc-wasm' --external 'just-bash' --outdir (Join-Path $output 'server')
  if($LASTEXITCODE -ne 0) {throw "Remote $entry build failed"}
 }
 & $bun build (Join-Path $stageRoot 'deploy/spark/modelBridge.ts') --target=bun --minify --outdir (Join-Path $output 'server')
 if($LASTEXITCODE -ne 0) {throw 'Private transport build failed'}
} finally {Pop-Location}
Copy-Item -LiteralPath (Join-Path $stageRoot 'build/session/server.js') -Destination (Join-Path $output 'server/history.js') -Force
Copy-Item -LiteralPath (Join-Path $stageRoot 'deploy/spark/renderFilm.mjs') -Destination (Join-Path $output 'server/renderFilm.mjs') -Force
Copy-Item -LiteralPath (Join-Path $stageRoot 'deploy/spark/runWeb.sh') -Destination (Join-Path $output 'runWeb.sh') -Force
foreach($entryFile in @('experienceEntry.html','installExperience.py')) {
 Copy-Item -LiteralPath (Join-Path $stageRoot "deploy/spark/$entryFile") -Destination (Join-Path $output $entryFile) -Force
}
New-Item -ItemType Directory -Force (Join-Path $output 'bridges') | Out-Null
foreach($file in @('worldBridge.py','nodeBridge.py','startNodeSage.sh','installFilm.sh')) {
 Copy-Item -LiteralPath (Join-Path $stageRoot "deploy/spark/$file") -Destination (Join-Path $output "bridges/$file") -Force
}
foreach($name in @('web','nodes')) {
 New-Item -ItemType Directory -Force (Join-Path $output $name) | Out-Null
 Copy-Item (Join-Path $vendorRoot "build/$name/*") (Join-Path $output $name) -Recurse -Force
}
New-Item -ItemType Directory -Force (Join-Path $output 'licenses') | Out-Null
Copy-Item -LiteralPath (Join-Path $vendorRoot 'LICENSE') -Destination (Join-Path $output 'licenses/toonflow.txt') -Force
Copy-Item -LiteralPath (Join-Path $vendorRoot 'apps/server/node_modules/compression/LICENSE') -Destination (Join-Path $output 'licenses/compression.txt') -Force
Write-Host "Remote release: $output . No credentials or user history included."
