param(
  [Parameter(Mandatory=$true)][uri]$Url,
  [Parameter(Mandatory=$true)][string]$Model,
  [switch]$KeepExistingCredential
)
$ErrorActionPreference='Stop'
$stageRoot=Split-Path -Parent $PSScriptRoot
$path=Join-Path $stageRoot 'experiments/sessionHistory/data/reasonerConnection.json'
if($Url.Scheme -ne 'http' -or $Url.Host -ne '127.0.0.1' -or $Url.UserInfo -or $Url.Query -or $Url.Fragment){throw '当前版本只接受本机私有 HTTP 模型接口；远程模型请通过私有隧道连接。'}
if(!$Model.Trim() -or $Model.Length -gt 160){throw '模型名称无效。'}
if($KeepExistingCredential){
  if(!(Test-Path -LiteralPath $path)){throw '没有可复用的服务端模型凭据。'}
  $modelCredential=(Get-Content -LiteralPath $path -Raw|ConvertFrom-Json).token
}else{
  $secureCredential=Read-Host '输入服务端模型凭据（不会显示或写入日志）' -AsSecureString
  $credentialPointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureCredential)
  try{$modelCredential=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($credentialPointer)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($credentialPointer)}
}
try{
  if(!$modelCredential -or $modelCredential -match '[^\x21-\x7e]'){throw '模型凭据为空或包含无效字符。'}
  try{$response=Invoke-RestMethod -Uri ($Url.AbsoluteUri.TrimEnd('/')+'/models') -Headers @{Authorization=('Bearer '+$modelCredential);Connection='close'} -TimeoutSec 10}catch{throw '模型连接检查失败，原配置未修改。请确认服务、凭据和私有隧道。'}
  if(!@($response.data|Where-Object {$_.id -ceq $Model}).Count){throw '接口未返回指定模型，原配置未修改。'}
  $temporary=$path+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
  [IO.File]::WriteAllText($temporary,(@{url=$Url.AbsoluteUri.TrimEnd('/');model=$Model;token=$modelCredential}|ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $temporary -Destination $path -Force
  Write-Host '模型连接验证成功，配置已保存在服务端。工作台可重新检查连接。'
}finally{$modelCredential=$null;$secureCredential=$null}
