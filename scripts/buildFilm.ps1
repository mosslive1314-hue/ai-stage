$ErrorActionPreference='Stop'
$stageRoot=Split-Path -Parent $PSScriptRoot
$bun=Join-Path $stageRoot 'tools/bun143/bun.exe'
$source=Join-Path $stageRoot 'vendor/openfilm/packages/openfilm'
$core=& $bun -e 'console.log(Bun.resolveSync("playwright-core/package.json",process.argv[1]))' $source
if($LASTEXITCODE -ne 0){throw 'Missing installed Playwright core'}
if((Get-Content -Raw -LiteralPath $core | ConvertFrom-Json).version -ne '1.61.1'){throw 'Expected verified Playwright core 1.61.1'}
$target=Join-Path $stageRoot 'build/filmRuntime/vendor/openfilm/packages/openfilm'
New-Item -ItemType Directory -Force (Join-Path $target 'node_modules') | Out-Null
foreach($directory in @('bin','src')){Copy-Item -LiteralPath (Join-Path $source $directory) -Destination $target -Recurse -Force}
New-Item -ItemType Directory -Force (Join-Path $target 'studio') | Out-Null
Copy-Item -LiteralPath (Join-Path $source 'studio/server') -Destination (Join-Path $target 'studio') -Recurse -Force
foreach($file in @('package.json','LICENSE','THIRD_PARTY_NOTICES.md','product.json')){
 if(Test-Path -LiteralPath (Join-Path $source $file)){Copy-Item -LiteralPath (Join-Path $source $file) -Destination $target -Force}
}
Copy-Item -LiteralPath (Split-Path -Parent $core) -Destination (Join-Path $target 'node_modules/playwright-core') -Recurse -Force
Write-Host 'Render runtime and its shared server utilities staged. No Studio UI/service or vision dependencies are started by the renderer.'
