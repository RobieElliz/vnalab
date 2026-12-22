# Builds the Windows and macOS binaries and packs the release zip.
$ErrorActionPreference = "Stop"
$env:Path = "C:\Program Files\Go\bin;" + $env:Path
Set-Location $PSScriptRoot

go build -o vnalab.exe .
if ($LASTEXITCODE -ne 0) { throw "windows build failed" }

$env:CGO_ENABLED = "0"
$env:GOOS = "darwin"

$env:GOARCH = "arm64"
go build -o vnalab-macos-arm64 .
if ($LASTEXITCODE -ne 0) { throw "darwin/arm64 build failed" }

$env:GOARCH = "amd64"
go build -o vnalab-macos-x64 .
if ($LASTEXITCODE -ne 0) { throw "darwin/amd64 build failed" }

Remove-Item Env:CGO_ENABLED, Env:GOOS, Env:GOARCH

$stage = Join-Path $PSScriptRoot "dist\vnalab"
if (Test-Path (Join-Path $PSScriptRoot "dist")) { Remove-Item "dist" -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

Copy-Item vnalab.exe, vnalab-macos-arm64, vnalab-macos-x64, start.cmd, start.command, README.md, CHANGELOG.md, LICENSE $stage
Remove-Item (Join-Path $stage "last-port.txt") -ErrorAction SilentlyContinue

$zip = Join-Path $PSScriptRoot "dist\vnalab-portable.zip"
Compress-Archive -Path $stage -DestinationPath $zip -CompressionLevel Optimal
Write-Host ""
Write-Host "built:" (Resolve-Path $zip).Path
Get-ChildItem $stage | Select-Object Name, @{n = 'MB'; e = { [math]::Round($_.Length / 1MB, 2) } } | Format-Table -AutoSize
