param([switch]$Build, [string]$PreviousApk)
$ErrorActionPreference = 'Stop'
$homes = @($env:JAVA_HOME)
foreach ($base in @("$env:LOCALAPPDATA\Programs\Eclipse Adoptium", "$env:ProgramFiles\Eclipse Adoptium",
    "$env:ProgramFiles\Java","$env:ProgramFiles\Microsoft","$env:ProgramFiles\OpenJDK","$env:USERPROFILE\.jdks")) {
    if (Test-Path -LiteralPath $base) { $homes += (Get-ChildItem -LiteralPath $base -Directory).FullName }
}
$homes += "$env:ProgramFiles\Android\Android Studio\jbr"
$jdk = $homes | Where-Object {
    $_ -and (Test-Path -LiteralPath "$_\bin\javac.exe") -and (Test-Path -LiteralPath "$_\release") -and
        (Select-String -LiteralPath "$_\release" -Pattern '^JAVA_VERSION="21[."]' -Quiet)
} | Select-Object -First 1
if (!$jdk) { throw 'JDK 21 missing. Install with winget install -e --id EclipseAdoptium.Temurin.21.JDK' }
$env:JAVA_HOME = $jdk
$env:Path = "$jdk\bin;$env:Path"
Write-Host "Odigo JDK: $jdk"
$sdk = @($env:ANDROID_HOME,$env:ANDROID_SDK_ROOT,"$env:LOCALAPPDATA\Android\Sdk") | Where-Object { $_ } | Select-Object -First 1
if (!(Test-Path -LiteralPath "$sdk\platforms\android-35\android.jar")) { throw 'Install Android SDK Platform 35.' }
$tools = Get-ChildItem -LiteralPath "$sdk\build-tools" -Directory | Where-Object {
    $_.Name -match '^\d+\.\d+\.\d+$' -and (Test-Path -LiteralPath "$($_.FullName)\apksigner.bat")
} | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (!$tools) { throw 'Install Android SDK Build-Tools.' }
if (!$PreviousApk) { $PreviousApk = ([string](Read-Host 'Path to previously distributed APK (Enter if unavailable)')).Trim().Trim('"') }
$prior = $null
if ($PreviousApk) {
    $apk = (Resolve-Path -LiteralPath $PreviousApk).Path
    $report = & "$($tools.FullName)\apksigner.bat" verify --print-certs $apk
    if ($LASTEXITCODE -ne 0) { throw 'Invalid previous APK.' }
    $report | Where-Object { $_ -match 'certificate (DN|SHA-256 digest):' } | ForEach-Object { Write-Host $_ }
    $signer = [regex]::Match(($report -join "`n"), 'Signer #1 certificate SHA-256 digest: ([a-fA-F0-9]{64})')
    if (!$signer.Success) { throw 'Unknown signer.' }
    $prior = $signer.Groups[1].Value
}
$dir = Join-Path $env:USERPROFILE '.odigo-signing'
$file = Join-Path $dir 'odigo-release.p12'
$alias = 'odigo-release'
if ($env:ODIGO_ANDROID_KEYSTORE) {
    $file = $env:ODIGO_ANDROID_KEYSTORE
    $alias = $env:ODIGO_ANDROID_KEY_ALIAS
    if (!$alias -or !(Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Check configured keystore and alias.' }
} elseif (!(Test-Path -LiteralPath $file)) {
    if ($prior -and (($report -join "`n") -notmatch 'certificate DN: .*CN=Android Debug(,|$|\r?\n)')) {
        throw 'Previous signer may be a production key. Recover the original keystore first.'
    }
    Write-Warning 'A new key cannot update an APK signed with another key. Uninstalling can erase local data.'
    if ((Read-Host 'Only for first production signing. Type CREATE to generate a new key') -cne 'CREATE') { exit 1 }
    [void][IO.Directory]::CreateDirectory($dir)
    & "$jdk\bin\keytool.exe" -genkeypair -storetype PKCS12 -keystore $file -alias $alias -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Odigo Android Release'
    if ($LASTEXITCODE -ne 0) { throw 'Key creation failed.' }
    Write-Host "Back up the encrypted keystore outside this computer: $file"
}
$env:ODIGO_ANDROID_KEYSTORE = $file
$env:ODIGO_ANDROID_KEY_ALIAS = $alias
try {
    if (!$env:ODIGO_ANDROID_STORE_PASSWORD) {
        $secure = Read-Host 'Keystore password' -AsSecureString
        $env:ODIGO_ANDROID_STORE_PASSWORD = [Net.NetworkCredential]::new('', $secure).Password
    }
    if (!$env:ODIGO_ANDROID_KEY_PASSWORD) { $env:ODIGO_ANDROID_KEY_PASSWORD = $env:ODIGO_ANDROID_STORE_PASSWORD }
    $hash = & "$jdk\bin\java.exe" "$PSScriptRoot\CheckAndroidKey.java"
    if ($LASTEXITCODE -ne 0 -or !$hash) { throw 'Invalid key, alias or password.' }
    Write-Host "Production certificate SHA-256: $hash"
    if ($prior -and $prior -ne $hash) {
        Write-Warning 'Different APK signer. This is not an in-place update.'
        if ($Build -and (Read-Host 'Type NEW INSTALL for a separate fresh installation') -cne 'NEW INSTALL') { exit 1 }
    }
    if ($Build) { & node "$PSScriptRoot\release-clients.mjs" android }
    else { & node "$PSScriptRoot\release-clients.mjs" android --check }
    exit $LASTEXITCODE
} finally {
    Remove-Item Env:ODIGO_ANDROID_KEY_PASSWORD,Env:ODIGO_ANDROID_STORE_PASSWORD -ErrorAction SilentlyContinue
}
