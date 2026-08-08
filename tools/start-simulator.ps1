$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
if (-not $npm) {
  Write-Host "Node.js/npm was not found. Install Node.js 22 or newer first." -ForegroundColor Red
  exit 1
}

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot "node_modules"))) {
  Write-Host "First run: installing dependencies..." -ForegroundColor Cyan
  & $npm install --ignore-scripts --no-audit --no-fund
}

$existing = Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue
if ($existing) {
  Start-Process "http://localhost:3000/"
  Write-Host "The V1 simulator is already running. Browser opened." -ForegroundColor Green
  exit 0
}

$waitScript = @'
for ($attempt = 0; $attempt -lt 120; $attempt++) {
  try {
    $response = Invoke-WebRequest -Uri "http://localhost:3000/" -UseBasicParsing -TimeoutSec 1
    if ($response.StatusCode -eq 200) {
      Start-Process "http://localhost:3000/"
      exit 0
    }
  } catch {}
  Start-Sleep -Milliseconds 500
}
'@

Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @(
  "-NoProfile",
  "-ExecutionPolicy", "Bypass",
  "-Command", $waitScript
)

Write-Host "Starting the V1 simulator. Close this window to stop the service." -ForegroundColor Cyan
& $npm run dev
