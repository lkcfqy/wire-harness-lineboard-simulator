$ErrorActionPreference = "Stop"
$bundleRoot = Split-Path -Parent $PSScriptRoot
$nodePath = [System.IO.Path]::GetFullPath((Join-Path $bundleRoot "runtime\node.exe"))
$pidPath = Join-Path $bundleRoot "data\server.pid"

if (-not (Test-Path -LiteralPath $pidPath)) {
  Write-Host "The line board is not running."
  exit 0
}

$savedPid = 0
if (-not [int]::TryParse((Get-Content -LiteralPath $pidPath -Raw).Trim(), [ref]$savedPid)) {
  Remove-Item -LiteralPath $pidPath -Force
  Write-Host "Stale process record removed."
  exit 0
}

$process = Get-Process -Id $savedPid -ErrorAction SilentlyContinue
if ($process) {
  $actualPath = $null
  try { $actualPath = [System.IO.Path]::GetFullPath($process.Path) } catch {}
  if ($actualPath -eq $nodePath) {
    Stop-Process -Id $savedPid -Force
    $process.WaitForExit(5000) | Out-Null
  }
}

Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue
Write-Host "The line board has been stopped."
