param([ValidateSet('hosted','windows-10','windows-11')][string]$Target = 'hosted')
$ErrorActionPreference = 'Stop'
$os = Get-CimInstance Win32_OperatingSystem
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
$admin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
function Report($line) {
    Write-Host $line
    Add-Content -Path $env:GITHUB_STEP_SUMMARY -Value "- $line"
}
Report "$($os.Caption) build $($os.BuildNumber), elevated=$admin"
if ($Target -ne 'hosted') {
    $actual = if ([int]$os.BuildNumber -ge 22000) { 'windows-11' } else { 'windows-10' }
    if ($os.ProductType -ne 1 -or $os.Version -notlike '10.*' -or $actual -ne $Target -or $admin) {
        throw 'Expected a non-elevated desktop Windows test VM'
    }
    if (whoami /groups | Select-String 'S-1-5-32-544\b') { throw 'Use a standard user outside Administrators' }
}
$packages = @(Get-ChildItem installer -Filter '*.exe' -File)
if ($packages.Count -ne 1) { throw 'Expected one installer' }
$setup = $packages[0].FullName
$hash = (Get-FileHash $setup).Hash
if ($hash -ne $env:EXPECTED_HASH) { throw 'Package hash mismatch' }
Report "SHA256 $hash"
$sig = Get-AuthenticodeSignature $setup
Report "Authenticode $($sig.Status)"
if ($sig.Status -notin 'Valid','NotSigned') { throw 'Invalid installer signature' }
$root = Join-Path $env:LOCALAPPDATA 'Odigo QA Install'
$exe = Join-Path $root 'Odigo Desktop.exe'
$log = Join-Path $env:LOCALAPPDATA 'Odigo Desktop\logs\startup.log'
$profileDir = Join-Path $env:APPDATA 'Odigo Desktop'
$marker = Join-Path $profileDir 'qa-setting.txt'
if ((Test-Path $root) -or (Test-Path $log) -or (Test-Path $profileDir) -or (Get-Process 'Odigo Desktop' -ErrorAction Ignore)) {
    throw 'Only use a clean disposable VM'
}
function Get-OdigoEntry {
    if (!(Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall')) { return }
    Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' |
        Where-Object { $_.DisplayName -like 'Odigo Desktop*' }
}
if (Get-OdigoEntry) { throw 'Existing user installation detected' }
function Install-Odigo {
    $proc = Start-Process -FilePath $setup -ArgumentList '/S /currentuser' -PassThru -Wait
    if ($proc.ExitCode -ne 0) { throw "Install failed $($proc.ExitCode)" }
    $entries = @(Get-OdigoEntry)
    if ($entries.Count -ne 1) { throw "Expected one per-user uninstall entry, found $($entries.Count)" }
    $entry = $entries[0]
    $entry | Format-List DisplayName,InstallLocation,DisplayIcon,UninstallString
    $script:root = if ($entry.InstallLocation) { $entry.InstallLocation.Trim('"') }
        else { Split-Path ($entry.UninstallString -replace '^"([^"]+)".*','$1') }
    if (!$root -or !$root.StartsWith("$env:LOCALAPPDATA\", [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected installation location' }
    $files = @(Get-ChildItem -LiteralPath $root -File -Filter '*.exe' | Where-Object Name -like 'Odigo*.exe')
    if ($files.Count -ne 1) { throw 'Expected one Odigo executable' }
    $script:exe = $files[0].FullName
    Report "Application $exe"
    Report "Installed $((Get-Item $exe).VersionInfo.ProductVersion)"
}
function Test-Launch {
    $offset = if (Test-Path $log) { (Get-Content $log -Raw).Length } else { 0 }
    $app = Start-Process -FilePath $exe -PassThru
    try {
        for ($i=0; $i -lt 60; $i++) {
            Start-Sleep 1
            if ($app.HasExited) { throw "Early exit $($app.ExitCode)" }
            if (!(Test-Path $log)) { continue }
            $latest = (Get-Content $log -Raw).Substring($offset)
            if ($latest -match 'loadURL completed' -and $latest -match 'packaged=true') {
                Report 'Packaged client loaded'
                return
            }
        }
        throw 'Client startup timeout'
    } finally {
        if (Test-Path $log) { Get-Content $log -Tail 14 }
        if (!$app.HasExited) {
            [void]$app.CloseMainWindow()
            if (!$app.WaitForExit(8000)) { $app.Kill(); $app.WaitForExit() }
        }
    }
}
function Remove-TestInstall {
    $uninstaller = @(Get-ChildItem $root -Filter 'Uninstall*.exe')
    if ($uninstaller.Count -ne 1) { throw 'Missing uninstaller' }
    $proc = Start-Process $uninstaller[0].FullName -ArgumentList '/S /currentuser' -Wait -PassThru
    for ($i=0; $i -lt 20 -and (Test-Path $exe); $i++) { Start-Sleep 1 }
    if ($proc.ExitCode -ne 0 -or (Test-Path $exe)) { throw 'Uninstall failed' }
    if (Get-OdigoEntry) { throw 'Stale uninstall entry' }
    Report 'Uninstalled'
}
function Test-Profile {
    if ((Get-Content $marker -Raw).Trim() -ne $hash) { throw 'Profile marker changed' }
    Report 'Profile marker preserved'
}
Install-Odigo
Test-Launch
if (!(Test-Path $profileDir)) { throw 'Electron profile missing' }
Set-Content $marker $hash
Install-Odigo
Test-Profile
Remove-TestInstall
Test-Profile
Install-Odigo
Test-Launch
Test-Profile
Remove-TestInstall
