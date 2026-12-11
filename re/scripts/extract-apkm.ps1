<#
.SYNOPSIS
    Extract Alight Motion .apkm bundle and selected split APKs into re/extracted/
    and record SHA-256 digests in re/notes/01-artifacts.md.
#>
[CmdletBinding()]
param(
    [string]$WorkspaceRoot = '',
    [string]$ApkmPath = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (-not $WorkspaceRoot) {
    $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $WorkspaceRoot = (Resolve-Path (Join-Path $scriptDir '..\..')).Path
}

if (-not $ApkmPath) {
    $found = Get-ChildItem -Path (Join-Path $WorkspaceRoot 'apk') -Filter '*.apkm' | Select-Object -First 1
    if (-not $found) {
        throw "No .apkm file found in $(Join-Path $WorkspaceRoot 'apk')"
    }
    $ApkmPath = $found.FullName
}

function Expand-ZipClean {
    param(
        [Parameter(Mandatory)][string]$ArchivePath,
        [Parameter(Mandatory)][string]$DestinationDir
    )
    if (Test-Path -LiteralPath $DestinationDir) {
        Remove-Item -LiteralPath $DestinationDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $DestinationDir -Force | Out-Null
    Write-Host "Extracting $(Split-Path -Leaf $ArchivePath) -> $DestinationDir"
    [System.IO.Compression.ZipFile]::ExtractToDirectory($ArchivePath, $DestinationDir)
}

$extractedRoot = Join-Path $WorkspaceRoot 're\extracted'
$apkmDir  = Join-Path $extractedRoot 'apkm'
$baseDir  = Join-Path $extractedRoot 'base'
$arm64Dir = Join-Path $extractedRoot 'arm64'
$enDir    = Join-Path $extractedRoot 'en'

Expand-ZipClean -ArchivePath $ApkmPath -DestinationDir $apkmDir

$baseApk  = Join-Path $apkmDir 'base.apk'
$arm64Apk = Join-Path $apkmDir 'split_config.arm64_v8a.apk'
$enApk    = Join-Path $apkmDir 'split_config.en.apk'

foreach ($p in @($baseApk, $arm64Apk, $enApk)) {
    if (-not (Test-Path -LiteralPath $p)) {
        throw "Expected APK missing after APKM extraction: $p"
    }
}

Expand-ZipClean -ArchivePath $baseApk  -DestinationDir $baseDir
Expand-ZipClean -ArchivePath $arm64Apk -DestinationDir $arm64Dir
Expand-ZipClean -ArchivePath $enApk    -DestinationDir $enDir

$targets = @(
    @{ Name = (Split-Path -Leaf $ApkmPath); Path = $ApkmPath; Role = 'APKM bundle' },
    @{ Name = 'base.apk'; Path = $baseApk; Role = 'Base APK (DEX, assets, shaders, effects, shapes, res)' },
    @{ Name = 'split_config.arm64_v8a.apk'; Path = $arm64Apk; Role = 'ARM64 native libraries (.so)' },
    @{ Name = 'split_config.en.apk'; Path = $enApk; Role = 'English split resources' }
)

$rows = foreach ($t in $targets) {
    $item = Get-Item -LiteralPath $t.Path
    $hash = (Get-FileHash -LiteralPath $t.Path -Algorithm SHA256).Hash.ToLowerInvariant()
    "| ``$($t.Name)`` | $($item.Length) | ``$hash`` | $($t.Role) |"
}

$infoJsonPath = Join-Path $apkmDir 'info.json'
$infoSummary = ''
if (Test-Path -LiteralPath $infoJsonPath) {
    $infoSummary = Get-Content -LiteralPath $infoJsonPath -Raw
}

$artifactsNote = Join-Path $WorkspaceRoot 're\notes\01-artifacts.md'
$content = @"
# Artefak & Baseline Reverse Engineering

## 1. Identitas & SHA-256 Artefak (Observasi)

Diekstrak oleh ``re/scripts/extract-apkm.ps1`` pada $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz').

| File | Ukuran (bytes) | SHA-256 | Peran |
| :--- | ---: | :--- | :--- |
$($rows -join "`r`n")

### Metadata ``info.json`` (APKM)
``````json
$($infoSummary.Trim())
``````

## 2. REA Archive Inventory (``open_binary`` + ``inspect_artifact``)
_Akan diisi pada Tahap B._

## 3. REA Android Package Inspection (``inspect-android-package``)
_Akan diisi pada Tahap B._

## 4. Dekompilasi JADX CLI & Katalog Efek
_Akan diisi pada Tahap B._
"@

Set-Content -LiteralPath $artifactsNote -Value $content -Encoding UTF8
Write-Host "Extraction complete. Wrote SHA-256 digest table to $artifactsNote"
