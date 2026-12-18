@echo off
setlocal
set "ODIGO_ARCHIVE_ROOT=%~dp0"

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$root = $env:ODIGO_ARCHIVE_ROOT; $archiveDirectory = Join-Path $root 'arhiva'; New-Item -ItemType Directory -Path $archiveDirectory -Force | Out-Null; $archive = Join-Path $archiveDirectory ('odigo-source-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip'); $excludedDirs = @('node_modules', 'vendor', '.git', '.gradle', 'dist', 'build', 'coverage', '.cache', 'evidence', 'arhiva'); $files = Get-ChildItem -LiteralPath $root -File -Recurse | Where-Object { $relative = $_.FullName.Substring($root.Length); $parts = $relative -split '[\\/]'; -not ($parts | Where-Object { $excludedDirs -contains $_ -or $_ -like '.odigo-source-backup-*' }) -and $_.Name -notlike '*.sqlite*' -and $_.Extension -notin @('.log', '.patch', '.zip', '.apk', '.aab') }; if (-not $files) { throw 'No source files found.' }; Compress-Archive -LiteralPath $files.FullName -DestinationPath $archive -CompressionLevel Optimal; Write-Host ('Archive created: ' + $archive)"
if errorlevel 1 (
    echo Archive creation failed.
    exit /b 1
)