param([switch]$IncludeSage,[switch]$IncludeVork,[switch]$ListOnly)
$ErrorActionPreference='Stop'
$stageRoot=Split-Path -Parent $PSScriptRoot
$dependencies=@(@{name='openfilm';url='https://github.com/openfilm/openfilm.git';revision='327ef4c86ceab07122a145c0d6d984045af7c295'})
if($IncludeSage){$dependencies+=@{name='Sage-Interaction';url='https://github.com/InternLM/Sage-Interaction.git';revision='d3bc2703e0e7f4ec357fc3c73153dd9e9332f9d3'}}
if($IncludeVork){$dependencies+=@{name='vork';url='https://github.com/voyager-so/vork.git';revision='bc228cba5b0b3554ef97b50954bdd8f9a0ad0256'}}
if($ListOnly){$dependencies|ConvertTo-Json -Depth 3;return}
foreach($dependency in $dependencies){
 $target=Join-Path $stageRoot ('vendor/'+$dependency.name)
 if(Test-Path -LiteralPath $target){
  $revision=& git -C $target rev-parse HEAD 2>$null
  if($LASTEXITCODE -ne 0 -or $revision -ne $dependency.revision){throw "Existing $target differs; preserved without changes"}
  Write-Host "Pinned source present: $($dependency.name)";continue
 }
 & git init $target
 if($LASTEXITCODE -ne 0){throw 'Source directory initialization failed'}
 & git -C $target remote add origin $dependency.url
 if($LASTEXITCODE -ne 0){throw 'Source remote configuration failed'}
 & git -C $target fetch --depth 1 origin $dependency.revision
 if($LASTEXITCODE -ne 0){throw 'Pinned source download failed; partial directory preserved'}
 & git -C $target checkout --detach FETCH_HEAD
 if($LASTEXITCODE -ne 0){throw 'Pinned source checkout failed'}
 $revision=& git -C $target rev-parse HEAD
 if($revision -ne $dependency.revision){throw 'Pinned source revision mismatch'}
}
