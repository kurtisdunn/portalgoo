<#
Installs portalgoo-agent as a Windows service (SPEC.md "Install").

  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server https://portalgoo.example.home -Token hgr_ag_...

Options:
  -Server URL     Portalgoo's address (required unless the config already has one)
  -Token TOKEN    the host's token from Settings > Machines (required unless the config already has one)
  -Ca FILE        a private CA certificate to trust; copied next to the config as ca.crt
  -Binary FILE    the agent binary (default: portalgoo-agent.exe next to this script)
  -NoStart        install, but don't start the service
  -Uninstall      stop and remove the service, binary and config

Run from the unpacked release zip, in an elevated PowerShell. The binary goes to
C:\Program Files\portalgoo-agent, the config to C:\ProgramData\portalgoo-agent\config.yaml (Administrators and
SYSTEM only; only server, token and caFile are touched on a rerun) and the log to portalgoo-agent.log beside it.
The service runs as LocalSystem, starts automatically, and restarts after a crash.
#>
param(
  [string]$Server = '',
  [string]$Token = '',
  [string]$Ca = '',
  [string]$Binary = '',
  [switch]$NoStart,
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
function Die($m) { Write-Error "portalgoo-agent install: $m"; exit 1 }

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Die 'run in an elevated (administrator) PowerShell' }

$name = 'portalgoo-agent'
$binDir = Join-Path $env:ProgramFiles 'portalgoo-agent'
$bin = Join-Path $binDir 'portalgoo-agent.exe'
$confDir = Join-Path $env:ProgramData 'portalgoo-agent'
$conf = Join-Path $confDir 'config.yaml'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

$svc = Get-Service $name -ErrorAction SilentlyContinue
if ($Uninstall) {
  if ($svc) { Stop-Service $name -Force -ErrorAction SilentlyContinue; sc.exe delete $name | Out-Null }
  Remove-Item -Recurse -Force $binDir, $confDir -ErrorAction SilentlyContinue
  Write-Output 'portalgoo-agent removed.'
  exit 0
}

if (-not $Binary) { $Binary = Join-Path $here 'portalgoo-agent.exe' }
if (-not (Test-Path $Binary)) { Die "can't find the agent binary; pass -Binary" }
if ($Token -and $Token -notmatch '^hgr_ag_.{32,}$') { Die 'the token should start with hgr_ag_ (Settings > Machines)' }
if ($Server -and $Server -notmatch '^https?://') { Die '-Server must start with http:// or https://' }
if (-not (Test-Path $conf) -and (-not $Server -or -not $Token)) { Die '-Server and -Token are needed for a new install' }

if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $name -Force }
New-Item -ItemType Directory -Force $binDir, $confDir | Out-Null
Copy-Item -Force $Binary $bin

# Config readable by Administrators and SYSTEM only: it holds the token.
if (-not (Test-Path $conf)) {
  $example = Join-Path $here 'config.example.yaml'
  if (Test-Path $example) { Copy-Item $example $conf } else { Set-Content -Encoding ascii $conf "server: x`ntoken: x" }
}
icacls $confDir /inheritance:r /grant:r 'Administrators:(OI)(CI)F' 'SYSTEM:(OI)(CI)F' | Out-Null
function Set-Key($key, $value) {
  $lines = @(Get-Content $conf)
  $found = $false
  $lines = $lines | ForEach-Object { if ($_ -match "^${key}:") { $found = $true; "${key}: $value" } else { $_ } }
  if (-not $found) { $lines += "${key}: $value" }
  Set-Content -Encoding ascii $conf $lines
}
if ($Server) { Set-Key 'server' $Server.TrimEnd('/') }
if ($Token) { Set-Key 'token' $Token }
if ($Ca) {
  Copy-Item -Force $Ca (Join-Path $confDir 'ca.crt')
  Set-Key 'caFile' ((Join-Path $confDir 'ca.crt') -replace '\\', '/')
}

if (-not $svc) {
  New-Service -Name $name -BinaryPathName "`"$bin`" -config `"$conf`"" -DisplayName 'Portalgoo agent' `
    -Description 'Sends this machine''s metrics to Portalgoo.' -StartupType Automatic | Out-Null
}
sc.exe failure $name reset= 86400 actions= restart/10000/restart/10000/restart/60000 | Out-Null

& $bin -version
if (-not $NoStart) {
  Start-Service $name
  Write-Output "portalgoo-agent is running. Log: $confDir\portalgoo-agent.log"
} else {
  Write-Output 'portalgoo-agent installed (not started).'
}
