$ErrorActionPreference='Stop'
$stageRoot=Split-Path -Parent $PSScriptRoot
$release=Join-Path $stageRoot 'build/remote'
$studio=Join-Path $stageRoot 'deploy/modelscope'
if(!(Test-Path -LiteralPath (Join-Path $release 'web/assets'))){throw 'Build the remote Web release before preparing Studio assets'}
& tar.exe -czf (Join-Path $studio 'publicAssets.tar.gz') -C (Join-Path $release 'web') assets -C $release licenses
if($LASTEXITCODE -ne 0){throw 'Studio public asset archive failed'}
New-Item -ItemType Directory -Path (Join-Path $stageRoot 'deliverables') -Force | Out-Null
$files=@('Dockerfile','nginx.conf','startGateway.sh','.dockerignore','README.md','publicAssets.tar.gz') | ForEach-Object {Join-Path $studio $_}
Compress-Archive -LiteralPath $files -DestinationPath (Join-Path $stageRoot 'deliverables/modelscopeGateway.zip') -Force
Write-Host 'Studio deployment prepared from public Web assets; credentials and project data are excluded.'
