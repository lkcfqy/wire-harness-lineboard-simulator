param(
  [string]$OutputRoot = "C:\lkc",
  [string]$PackageName = "LineBoardV1-Windows",
  [string]$NodeExecutable = ""
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$templateRoot = Join-Path $PSScriptRoot "windows-bundle"
$target = Join-Path $OutputRoot $PackageName
$zipPath = Join-Path $OutputRoot "$PackageName.zip"
$hashPath = Join-Path $OutputRoot "$PackageName.zip.sha256.txt"
$staging = Join-Path $projectRoot ".package-staging\$PackageName"

if ([string]::IsNullOrWhiteSpace($NodeExecutable)) {
  $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($null -eq $nodeCommand) {
    throw "Node.js was not found. Install Node.js or pass -NodeExecutable with the full path to node.exe."
  }
  $runtimeNode = $nodeCommand.Source
} else {
  $runtimeNode = [System.IO.Path]::GetFullPath($NodeExecutable)
}

if (-not (Test-Path -LiteralPath $runtimeNode)) {
  throw "Node.js executable was not found: $runtimeNode"
}

& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Production build failed" }

$resolvedProject = [System.IO.Path]::GetFullPath($projectRoot)
$resolvedStaging = [System.IO.Path]::GetFullPath($staging)
if (-not $resolvedStaging.StartsWith($resolvedProject, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Staging directory is outside the project"
}

if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
New-Item -ItemType Directory -Path (Join-Path $staging "app") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $staging "runtime") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $staging "data") -Force | Out-Null

Copy-Item -LiteralPath (Join-Path $projectRoot "dist\server") -Destination (Join-Path $staging "app\server") -Recurse
Copy-Item -LiteralPath (Join-Path $projectRoot "dist\client") -Destination (Join-Path $staging "app\client") -Recurse
Copy-Item -LiteralPath $runtimeNode -Destination (Join-Path $staging "runtime\node.exe")
Copy-Item -LiteralPath (Join-Path $templateRoot "server.mjs") -Destination (Join-Path $staging "app\server.mjs")
Copy-Item -LiteralPath (Join-Path $templateRoot "start-simulator.ps1") -Destination (Join-Path $staging "app\start-simulator.ps1")
Copy-Item -LiteralPath (Join-Path $templateRoot "stop-simulator.ps1") -Destination (Join-Path $staging "app\stop-simulator.ps1")
Get-ChildItem -LiteralPath $templateRoot -Filter "*.cmd" | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination $staging
}
Get-ChildItem -LiteralPath $templateRoot -Filter "*.txt" | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination $staging
}

$serverEntry = Join-Path $staging "app\server\index.js"
$serverCode = Get-Content -LiteralPath $serverEntry -Raw -Encoding utf8
$cloudflareImports = ([regex]::Matches($serverCode, 'await import\("cloudflare:workers"\)')).Count
if ($cloudflareImports -ne 2) {
  throw "Unexpected local-storage hook count: $cloudflareImports"
}
$serverCode = $serverCode.Replace(
  'await import("cloudflare:workers")',
  '({ env: globalThis.__LINE_BOARD_ENV__ })'
)
Set-Content -LiteralPath $serverEntry -Value $serverCode -Encoding utf8 -NoNewline

New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$resolvedOutput = [System.IO.Path]::GetFullPath($OutputRoot)
$resolvedTarget = [System.IO.Path]::GetFullPath($target)
if (-not $resolvedTarget.StartsWith($resolvedOutput + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Target directory is outside OutputRoot"
}

if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
Move-Item -LiteralPath $staging -Destination $target

if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
Compress-Archive -LiteralPath $target -DestinationPath $zipPath -CompressionLevel Optimal
$hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
Set-Content -LiteralPath $hashPath -Value "$hash  $PackageName.zip" -Encoding ascii

$folderBytes = (Get-ChildItem -LiteralPath $target -Recurse -File | Measure-Object -Property Length -Sum).Sum
$zipBytes = (Get-Item -LiteralPath $zipPath).Length
[PSCustomObject]@{
  Folder = $target
  FolderMB = [math]::Round($folderBytes / 1MB, 1)
  Zip = $zipPath
  ZipMB = [math]::Round($zipBytes / 1MB, 1)
  SHA256 = $hash
} | Format-List
