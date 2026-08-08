param([switch]$NoBrowser)

$ErrorActionPreference = "Stop"
$bundleRoot = Split-Path -Parent $PSScriptRoot
$nodePath = Join-Path $bundleRoot "runtime\node.exe"
$serverPath = "app\server.mjs"
$dataDirectory = Join-Path $bundleRoot "data"
$pidPath = Join-Path $dataDirectory "server.pid"
$url = "http://127.0.0.1:18765/"
$healthUrl = "http://127.0.0.1:18765/__health"

New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null

function Test-LineBoardService {
  try {
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1
    return $health.ok -eq $true -and $health.app -eq "automotive-line-board-v1"
  } catch {
    return $false
  }
}

if (Test-LineBoardService) {
  if (-not $NoBrowser) { Start-Process $url }
  exit 0
}

if (-not (Test-Path -LiteralPath $nodePath)) {
  Write-Host "Runtime file is missing. Please extract the complete package again." -ForegroundColor Red
  exit 1
}

$occupied = Get-NetTCPConnection -State Listen -LocalPort 18765 -ErrorAction SilentlyContinue
if ($occupied) {
  Write-Host "Port 18765 is already used by another program." -ForegroundColor Red
  exit 1
}

$process = Start-Process -FilePath $nodePath `
  -ArgumentList @($serverPath, "--port", "18765") `
  -WorkingDirectory $bundleRoot `
  -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $dataDirectory "server-output.log") `
  -RedirectStandardError (Join-Path $dataDirectory "server-stderr.log") `
  -PassThru

Set-Content -LiteralPath $pidPath -Value $process.Id -Encoding ascii

for ($attempt = 0; $attempt -lt 80; $attempt += 1) {
  if (Test-LineBoardService) {
    if (-not $NoBrowser) { Start-Process $url }
    exit 0
  }
  if ($process.HasExited) { break }
  Start-Sleep -Milliseconds 250
}

Write-Host "Startup failed. See data\server-stderr.log for details." -ForegroundColor Red
exit 1
