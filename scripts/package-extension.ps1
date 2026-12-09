param([string]$OutputDirectory = '')
$ErrorActionPreference = 'Stop'
$packageRoot = Split-Path -Parent $PSScriptRoot
if (-not $OutputDirectory) { $OutputDirectory = $packageRoot }
$packageManifest = Get-Content -LiteralPath (Join-Path $packageRoot 'manifest.json') -Raw | ConvertFrom-Json
$packageOutput = Join-Path $OutputDirectory ("udemy-coursera-burmese-subtitles-v{0}.zip" -f $packageManifest.version)
if (Test-Path -LiteralPath $packageOutput) { throw "Archive already exists: $packageOutput" }
$packageFiles = @('manifest.json', 'README.md', 'Setup-Nara.bat', 'Start-Nara.bat', 'scripts/Setup-Nara.ps1', 'scripts/install_nara_model.py', 'scripts/Start-Nara.ps1', 'scripts/nara_bridge.py')
$packageFiles += @(Get-ChildItem -LiteralPath $packageRoot -File | Where-Object { $_.Extension -in @('.js', '.html', '.css') } | ForEach-Object { $_.Name })
$packageFiles += @(Get-ChildItem -LiteralPath (Join-Path $packageRoot 'icons') -File | ForEach-Object { 'icons/' + $_.Name })
$packageFiles = @($packageFiles | Sort-Object -Unique)
$packageRequired = @($packageManifest.background.service_worker, $packageManifest.action.default_popup)
foreach ($contentScript in $packageManifest.content_scripts) { $packageRequired += @($contentScript.js) }
$packageRequired += @($packageManifest.icons.PSObject.Properties | ForEach-Object { $_.Value })
foreach ($packageFile in $packageRequired) {
    if ($packageFile -and $packageFiles -notcontains $packageFile) { throw "Missing manifest file: $packageFile" }
}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$packageArchive = [System.IO.Compression.ZipFile]::Open($packageOutput, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($packageFile in $packageFiles) {
        $packageSource = Join-Path $packageRoot $packageFile
        if (-not (Test-Path -LiteralPath $packageSource -PathType Leaf)) { throw "Missing package source: $packageFile" }
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($packageArchive, $packageSource, $packageFile.Replace('\', '/'), [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $packageArchive.Dispose() }
$packageBuilt = Get-Item -LiteralPath $packageOutput
[pscustomobject]@{
    FullName = $packageBuilt.FullName
    Length = $packageBuilt.Length
    Files = $packageFiles.Count
    SHA256 = (Get-FileHash -LiteralPath $packageOutput -Algorithm SHA256).Hash
}
