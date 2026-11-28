param([Parameter(Mandatory=$true)][string]$HostName,[int]$Port=22,[string]$UserName='Developer',[int]$LocalPort=15400)
$ErrorActionPreference='Stop'
$stageRoot=Split-Path -Parent $PSScriptRoot
$knownHosts=Join-Path $stageRoot 'tools/spark_known_hosts'
if(!(Test-Path -LiteralPath $knownHosts)){throw 'Missing pinned SSH host key file'}
if($LocalPort -lt 1024 -or $LocalPort -gt 65535 -or $Port -lt 1 -or $Port -gt 65535){throw 'Invalid SSH port'}
Write-Host "Private AI Stage: http://127.0.0.1:$LocalPort/#/stage . Keep this SSH session running."
$knownHostsOption='UserKnownHostsFile="'+$knownHosts.Replace('\','/')+'"'
& ssh -N -o $knownHostsOption -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -L "127.0.0.1:${LocalPort}:127.0.0.1:10888" -p $Port "$UserName@$HostName"
if($LASTEXITCODE -ne 0){throw 'AI Stage SSH tunnel stopped; the node application and data remain on the server'}
