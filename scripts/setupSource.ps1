param([switch]$InstallDependencies,[switch]$Build)
$ErrorActionPreference='Stop'
$stageRoot=Split-Path -Parent $PSScriptRoot
$bun=Join-Path $stageRoot 'tools/bun143/bun.exe'
if(!(Test-Path -LiteralPath $bun)){
 $installed=Get-Command bun -CommandType Application -ErrorAction Stop
 $version=& $installed.Source --version
 if($version.Trim() -ne '1.4.3'){throw 'Install Bun 1.4.3 first; this source snapshot pins its verified build runtime'}
 New-Item -ItemType Directory -Force (Split-Path -Parent $bun)|Out-Null
 Copy-Item -LiteralPath $installed.Source -Destination $bun
}
if((& $bun --version).Trim() -ne '1.4.3'){throw 'Expected Bun 1.4.3'}
if($InstallDependencies){
 Push-Location (Join-Path $stageRoot 'vendor/Toonflow-app-master')
 try{& $bun install --frozen-lockfile;if($LASTEXITCODE -ne 0){throw 'Locked dependency installation failed'}}finally{Pop-Location}
}
if($Build){
 New-Item -ItemType Directory -Force (Join-Path $stageRoot 'experiments/fullToonflow/data/nodes')|Out-Null
 Push-Location $stageRoot
 try{
  & $bun run scripts/buildSession.ts
  if($LASTEXITCODE -ne 0){throw 'History service build failed'}
  & (Join-Path $PSScriptRoot 'buildStage.ps1')
  & (Join-Path $PSScriptRoot 'buildRemote.ps1')
 }finally{Pop-Location}
}
Write-Host 'Source preparation finished. Models, private credentials and the DGX runtime are configured separately; see submission/sourceGuide.md.'
