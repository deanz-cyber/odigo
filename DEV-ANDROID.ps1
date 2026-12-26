param(
    [Parameter(Mandatory, Position = 0)]
    [ValidateSet('Start', 'Pair', 'Stop')][string]$Action,
    [string]$Address,
    [switch]$Usb,
    [switch]$SelectDevice,
    [switch]$LocalApi,
    [ValidateRange(1, 65535)][int]$ApiPort = 18765
)

$ErrorActionPreference = 'Stop'
$state = Join-Path $PSScriptRoot '.odigo-android-dev'
$lockPath = Join-Path $state 'session.lock'
$stopPath = Join-Path $state 'stop'
$devicePath = Join-Path $state 'device.json'
$mobile = Join-Path $PSScriptRoot 'project/mobile'
$android = Join-Path $mobile 'android'
$appId = 'place.run.odigo.mobile.dev'
$port = 'tcp:5173'

function Open-SessionLock {
    try { [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
    catch [IO.IOException] {
        if (($_.Exception.GetBaseException().HResult -band 0xffff) -notin 32, 33) { throw }
    }
}

function Find-Adb {
    $localSdk = Get-Content "$android/local.properties" -ErrorAction SilentlyContinue |
        Where-Object { $_ -match '^sdk\.dir=' } | Select-Object -First 1
    if ($localSdk) { $localSdk = $localSdk.Substring(8).Replace('\:', ':').Replace('\\', '\') }
    $pathAdb = Get-Command adb.exe -ErrorAction SilentlyContinue
    $pathSdk = if ($pathAdb) { Split-Path (Split-Path $pathAdb.Source) }
    foreach ($sdk in @($localSdk, $env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA/Android/Sdk", $pathSdk)) {
        if ($sdk -and (Test-Path "$sdk/platform-tools/adb.exe")) {
            $env:ANDROID_HOME = $env:ANDROID_SDK_ROOT = $sdk
            return (Join-Path $sdk 'platform-tools/adb.exe')
        }
    }
    throw 'Android SDK Platform-Tools nije pronadjen. Podesi ANDROID_HOME.'
}

function Set-AndroidJdk {
    $homes = @($env:JAVA_HOME, "$env:ProgramFiles/Android/Android Studio/jbr")
    $javac = Get-Command javac.exe -ErrorAction SilentlyContinue
    if ($javac) { $homes += Split-Path (Split-Path $javac.Source) }
    foreach ($base in @("$env:LOCALAPPDATA/Programs/Eclipse Adoptium", "$env:ProgramFiles/Eclipse Adoptium",
        "$env:ProgramFiles/Java", "$env:ProgramFiles/Microsoft", "$env:ProgramFiles/OpenJDK", "$env:USERPROFILE/.jdks")) {
        if (Test-Path $base) { $homes += (Get-ChildItem $base -Directory).FullName }
    }
    foreach ($jdk in $homes) {
        if ($jdk -and (Test-Path "$jdk/bin/javac.exe") -and (Test-Path "$jdk/release") -and
            (Select-String -LiteralPath "$jdk/release" -Pattern '^JAVA_VERSION="21[."]' -Quiet)) {
            $env:JAVA_HOME = $jdk
            return
        }
    }
    throw 'JDK 21 nije pronadjen. Podesi JAVA_HOME na instalirani JDK 21.'
}

function Check-Endpoint([string]$Endpoint) {
    $ip = $null
    if ($Endpoint -notmatch '^(\[[0-9a-fA-F:.%]+\]|[0-9.]+):(\d{1,5})$' -or
        [int]$Matches[2] -lt 1 -or [int]$Matches[2] -gt 65535 -or
        ![Net.IPAddress]::TryParse($Matches[1].Trim('[', ']'), [ref]$ip)) {
        throw 'Unesi IP i port, npr. 192.168.1.25:37899.'
    }
}

function Get-Transports {
    foreach ($line in (& $adb devices -l)) {
        if ($line -match '^(\S+)\s+(device|offline|unauthorized)(?:\s|$)') {
            [pscustomobject]@{ Serial = $Matches[1]; State = $Matches[2] }
        }
    }
}

function Get-WirelessServices {
    foreach ($line in (& $adb mdns services)) {
        if ($line -match '^(\S+)\s+_adb-tls-connect\._tcp\.?\s+(\S+:\d+)\s*$') {
            [pscustomobject]@{ Kind = 'wifi'; Name = $Matches[1]; Endpoint = $Matches[2] }
        }
    }
}

function Find-Transport($Target, $Transports) {
    if ($Target.Kind -eq 'usb') {
        return ($Transports | Where-Object { $_.Serial -eq $Target.Name -and $_.State -eq 'device' }).Serial
    }
    $record = Get-WirelessServices | Where-Object Name -eq $Target.Name | Select-Object -First 1
    if ($record) { $Target.Endpoint = $record.Endpoint }
    $named = if ($Target.Name) { "$($Target.Name)._adb-tls-connect._tcp" }
    $matchesTarget = { $_.State -eq 'device' -and ($_.Serial.TrimEnd('.') -eq $named -or $_.Serial -eq $Target.Endpoint) }
    $connected = $Transports | Where-Object $matchesTarget | Select-Object -First 1
    if (!$connected -and $Target.Endpoint) {
        & $adb connect $Target.Endpoint | Out-Host
        $connected = Get-Transports | Where-Object $matchesTarget | Select-Object -First 1
    }
    return $connected.Serial
}

function Select-Target {
    $transports = @(Get-Transports)
    $saved = if ((Test-Path $devicePath) -and !$SelectDevice) { Get-Content $devicePath -Raw | ConvertFrom-Json }
    if ($Usb) {
        $candidates = @(foreach ($item in $transports) {
            if ($item.Serial -notmatch ':|\._adb-tls-|^emulator-' -and $item.State -eq 'device') {
                [pscustomobject]@{ Kind = 'usb'; Name = $item.Serial; Endpoint = $null }
            }
        })
        if (!$candidates) { throw 'Nema autorizovanog USB uredjaja. Proveri kabl i potvrdi USB debugging na telefonu.' }
        if ($saved.Kind -eq 'usb' -and $saved.Name -in $candidates.Name) { return $saved }
    } else {
        $candidates = @(Get-WirelessServices)
        if ($Address) {
            Check-Endpoint $Address
            $record = $candidates | Where-Object Endpoint -eq $Address | Select-Object -First 1
            return [pscustomobject]@{ Kind = 'wifi'; Name = $record.Name; Endpoint = $Address }
        }
        foreach ($item in $transports) {
            if ($item.State -ne 'device') { continue }
            if ($item.Serial -match '^(.+)\._adb-tls-connect\._tcp\.?$') {
                $name = $Matches[1]
                if ($name -notin $candidates.Name) {
                    $candidates += [pscustomobject]@{ Kind = 'wifi'; Name = $name; Endpoint = $null }
                }
            } elseif ($item.Serial -match ':\d+$' -and $item.Serial -notin $candidates.Endpoint) {
                $candidates += [pscustomobject]@{ Kind = 'wifi'; Name = $null; Endpoint = $item.Serial }
            }
        }
        if ($saved.Kind -eq 'wifi') {
            $match = $candidates | Where-Object {
                ($saved.Name -and $_.Name -eq $saved.Name) -or ($saved.Endpoint -and $_.Endpoint -eq $saved.Endpoint)
            } | Select-Object -First 1
            if ($match) { return $match }
            if (!$candidates) { return $saved }
        }
        if (!$candidates) {
            $endpoint = (Read-Host 'IP:port sa glavnog Wireless debugging ekrana (ne pairing port); Enter za izlaz').Trim()
            if (!$endpoint) { throw 'Nema mDNS uredjaja. Koristi DEV-ANDROID-PAIR.bat, -Address IP:port ili -Usb.' }
            Check-Endpoint $endpoint
            return [pscustomobject]@{ Kind = 'wifi'; Name = $null; Endpoint = $endpoint }
        }
    }
    if ($candidates.Count -eq 1) { return $candidates[0] }
    for ($i = 0; $i -lt $candidates.Count; $i++) {
        Write-Host ("[{0}] {1} {2}" -f ($i + 1), $candidates[$i].Name, $candidates[$i].Endpoint)
    }
    $index = 0
    if (![int]::TryParse((Read-Host 'Izaberi uredjaj'), [ref]$index) -or $index -lt 1 -or $index -gt $candidates.Count) {
        throw 'Neispravan izbor uredjaja.'
    }
    return $candidates[$index - 1]
}

function Get-NativeFingerprint {
    $inputs = @(Get-ChildItem $android -File -Filter '*.gradle')
    $inputs += Get-Item "$android/gradle.properties", "$android/app/build.gradle", "$android/app/capacitor.build.gradle",
        "$android/app/proguard-rules.pro", "$mobile/package-lock.json", "$android/app/google-services.json"
    $inputs += Get-ChildItem "$android/gradle", "$android/app/src/main", "$android/app/src/dev" -File -Recurse |
        Where-Object { $_.FullName -notmatch '[\\/]assets[\\/]public[\\/]|[\\/]main[\\/]assets[\\/]capacitor\.config\.json$' }
    $entries = $inputs | Sort-Object FullName | ForEach-Object {
        "$($_.FullName):$((Get-FileHash -LiteralPath $_.FullName).Hash)"
    }
    $digest = [Security.Cryptography.SHA256]::Create()
    try {
        [Convert]::ToBase64String($digest.ComputeHash([Text.Encoding]::UTF8.GetBytes(($entries -join [char]10))))
    } finally { $digest.Dispose() }
}

function Get-DevApk {
    $apk = "$android/app/build/outputs/apk/dev/app-dev.apk"
    $stamp = Join-Path $state 'apk.json'
    $fingerprint = Get-NativeFingerprint
    $cached = if (Test-Path $stamp) { Get-Content $stamp -Raw | ConvertFrom-Json }
    if ((Test-Path $apk) -and $cached.Fingerprint -eq $fingerprint -and
        (Get-FileHash $apk).Hash -eq $cached.Hash) { return $apk }

    Set-AndroidJdk
    if (!(Test-Path "$env:ANDROID_HOME/platforms/android-35/android.jar")) {
        throw 'Android SDK Platform 35 nije instaliran.'
    }
    Remove-Item Env:ODIGO_ANDROID_DISTRIBUTION -ErrorAction SilentlyContinue
    Push-Location $android
    try {
        & .\gradlew.bat --console=plain :app:assembleDev | Out-Host
        if ($LASTEXITCODE -ne 0 -or !(Test-Path $apk)) { throw 'Gradle nije napravio DEV APK.' }
    } finally { Pop-Location }
    @{ Fingerprint = $fingerprint; Hash = (Get-FileHash $apk).Hash } | ConvertTo-Json | Set-Content $stamp
    return $apk
}

function Install-DevApk([string]$Serial, [string]$Apk) {
    $pathLine = & $adb -s $Serial shell pm path $appId | Select-Object -First 1
    if ($pathLine -match '^package:(/[\w./=+~-]+\.apk)\s*$') {
        $remoteHash = & $adb -s $Serial shell sha256sum $Matches[1]
        if (($remoteHash -split '\s+')[0] -eq (Get-FileHash $Apk).Hash) { return }
    }
    $install = & $adb -s $Serial install -r $Apk
    $install | Out-Host
    if ($LASTEXITCODE -ne 0 -or $install -notcontains 'Success') { throw 'Instalacija DEV APK-a nije uspela.' }
}

function Get-Reverse([string]$Serial) {
    (& $adb -s $Serial reverse --list) | Where-Object { $_ -match '\s+tcp:5173\s+\S+\s*$' }
    if ($LASTEXITCODE -ne 0) { throw "ADB reverse nije dostupan na $Serial." }
}

function Enable-Reverse([string]$Serial) {
    $existing = Get-Reverse $Serial
    if ($existing -match '\s+tcp:5173\s+tcp:5173\s*$') { return $false }
    if ($existing) { throw 'Telefon vec koristi reverse tcp:5173 za drugi port.' }
    & $adb -s $Serial reverse --no-rebind $port $port | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'adb reverse nije uspeo.' }
    $ownedReverse[$Serial] = $true
    return $true
}

function Start-DevApp([string]$Serial) {
    & $adb -s $Serial shell am force-stop $appId | Out-Host
    $result = & $adb -s $Serial shell am start -n "$appId/place.run.odigo.mobile.MainActivity"
    $result | Out-Host
    if ($LASTEXITCODE -ne 0 -or ($result -match '^Error')) { throw 'Odigo DEV nije pokrenut.' }
}

function Get-ViteExitMessage([Diagnostics.Process]$Process, [string]$Phase) {
    $Process.WaitForExit()
    $exitCode = $Process.ExitCode
    if ($null -eq $exitCode) { $exitCode = 'nedostupan' }
    $details = foreach ($log in 'vite.log', 'vite-error.log') {
        $tail = (Get-Content (Join-Path $state $log) -Encoding UTF8 -Tail 8) -join [Environment]::NewLine
        if ($tail) { "${log}: ${tail}" -replace '\x1b\[[0-?]*[ -/]*[@-~]', '' }
    }
    "Vite je prekinut $Phase (PID $($Process.Id), izlazni kod $exitCode). Logovi: $state`n$($details -join "`n")"
}

function Wait-ViteReady($Process) {
    # Android DEV uses base '/' and binds only to IPv4 loopback on the host.
    $url = 'http://127.0.0.1:5173/'
    $timeout = [Diagnostics.Stopwatch]::StartNew()
    $lastProbe = 'HTTP provera nije izvrsena'
    while ($timeout.Elapsed.TotalSeconds -lt 30 -and !(Test-Path $stopPath)) {
        if ($Process.HasExited) { throw (Get-ViteExitMessage $Process 'tokom pokretanja') }
        $request = [Net.HttpWebRequest]::CreateHttp($url)
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 1000
        $request.ReadWriteTimeout = 1000
        try {
            $response = $request.GetResponse()
            try {
                $reader = [IO.StreamReader]::new($response.GetResponseStream())
                try { $html = $reader.ReadToEnd() } finally { $reader.Dispose() }
                if ([int]$response.StatusCode -eq 200 -and $html.Contains('/@vite/client') -and
                    $html.Contains('/src/entry.tsx')) {
                    if ($Process.HasExited) { throw (Get-ViteExitMessage $Process 'tokom pokretanja') }
                    $listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue
                    if ($listener.OwningProcess -contains $Process.Id) { return }
                    $lastProbe = 'HTTP odgovor nije stigao od Vite procesa ove sesije'
                } else {
                    $lastProbe = "HTTP $([int]$response.StatusCode), nije pronadjen Odigo DEV HTML"
                }
            } finally { $response.Dispose() }
        } catch [Net.WebException] {
            $lastProbe = $_.Exception.GetBaseException().Message
            if ($_.Exception.Response) { $_.Exception.Response.Dispose() }
        } catch [IO.IOException] {
            $lastProbe = $_.Exception.GetBaseException().Message
        }
        Start-Sleep -Milliseconds 200
    }
    if (Test-Path $stopPath) { return }
    if ($Process.HasExited) { throw (Get-ViteExitMessage $Process 'tokom pokretanja') }
    throw "Vite (PID $($Process.Id)) nije spreman na $url nakon 30 s. Poslednja provera: $lastProbe. Logovi: $state"
}

if ($Action -eq 'Stop') {
    if (!(Test-Path $lockPath)) { Write-Host 'Nema aktivne DEV sesije.'; exit 0 }
    $probe = Open-SessionLock
    if ($probe) { $probe.Dispose(); Write-Host 'Nema aktivne DEV sesije.'; exit 0 }
    New-Item $stopPath -ItemType File -Force | Out-Null
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        $probe = Open-SessionLock
        if ($probe) { $probe.Dispose(); Write-Host 'DEV sesija zaustavljena.'; exit 0 }
    }
    throw 'Zahtev za stop je poslat, ali sesija jos izvrsava prethodni korak.'
}

$adb = Find-Adb
if ($Action -eq 'Pair') {
    if (!$Address) { $Address = (Read-Host 'Wireless debugging > Pair device with pairing code: unesi IP:pairing-port').Trim() }
    Check-Endpoint $Address
    # ADB reads the one-time code directly from the terminal, not from arguments or files.
    & $adb pair $Address
    if ($LASTEXITCODE -ne 0) { throw 'ADB uparivanje nije uspelo.' }
    Write-Host 'Pokreni DEV-ANDROID.bat. Za rucni connect koristi IP:port sa glavnog Wireless debugging ekrana.'
    exit 0
}

if ($Usb -and $Address) { throw 'Izaberi ili -Usb ili -Address.' }
New-Item $state -ItemType Directory -Force | Out-Null
$sessionLock = Open-SessionLock
if (!$sessionLock) { throw 'DEV sesija je vec aktivna. Zaustavi je sa DEV-ANDROID-STOP.bat.' }
$vite = $null
$ownedReverse = @{}
try {
    Remove-Item $stopPath -ErrorAction SilentlyContinue
    $target = Select-Target
    $serial = Find-Transport $target @(Get-Transports)
    if (!$serial) { throw 'ADB nije povezan. Proveri uparivanje ili upotrebi -Address IP:port ili -Usb.' }
    $deviceIdentity = (& $adb -s $serial shell getprop ro.serialno | Out-String).Trim()
    $target | ConvertTo-Json | Set-Content $devicePath
    if (Test-Path $stopPath) { return }

    $node = (Get-Command node.exe).Source
    Push-Location $mobile
    try {
        if (!(Test-Path 'node_modules/@vitejs/plugin-react') -or !(Test-Path 'node_modules/@capacitor/android')) {
            & npm.cmd ci
            if ($LASTEXITCODE -ne 0) { throw 'npm ci nije uspeo.' }
        }
        if (!(Test-Path "$android/capacitor-cordova-android-plugins/build.gradle")) {
            & ".\node_modules\.bin\cap.cmd" update android
            if ($LASTEXITCODE -ne 0) { throw 'Capacitor update nije uspeo.' }
        }
    } finally { Pop-Location }
    $apk = Get-DevApk
    if (Test-Path $stopPath) { return }
    Install-DevApk $serial $apk

    $env:ODIGO_ANDROID_LOCAL_API = if ($LocalApi) { "http://127.0.0.1:$ApiPort" } else { '' }
    $viteArgs = @{
        ArgumentList = 'node_modules/vite/bin/vite.js --mode android-dev --clearScreen false'
        WorkingDirectory = $mobile
        RedirectStandardOutput = "$state/vite.log"
        RedirectStandardError = "$state/vite-error.log"
        WindowStyle = 'Hidden'
        PassThru = $true
    }
    $vite = Start-Process $node @viteArgs
    # Keep a Windows process handle so the exit code survives process termination.
    $null = $vite.Handle
    Wait-ViteReady $vite
    if (Test-Path $stopPath) { return }

    $null = Enable-Reverse $serial
    Start-DevApp $serial
    Write-Host 'Odigo DEV: http://localhost:5173/. Ostavi ovaj prozor otvoren. Stop: DEV-ANDROID-STOP.bat.'
    $active = $serial
    while (!(Test-Path $stopPath) -and !$vite.HasExited) {
        Start-Sleep -Seconds 3
        if (Test-Path $stopPath) { break }
        try {
            $transports = @(Get-Transports)
            if ($active -and ($transports | Where-Object { $_.Serial -eq $active -and $_.State -eq 'device' })) {
                if (Enable-Reverse $active) { Start-DevApp $active }
                continue
            }
            $active = $null
            $serial = Find-Transport $target $transports
            if (!$serial) { continue }
            if ($deviceIdentity -and (& $adb -s $serial shell getprop ro.serialno | Out-String).Trim() -ne $deviceIdentity) {
                continue
            }
            $null = Enable-Reverse $serial
            Start-DevApp $serial
            $active = $serial
            $target | ConvertTo-Json | Set-Content $devicePath
        } catch { $active = $null; Write-Warning "ADB reconnect: $_" }
    }
    if ($vite.HasExited -and !(Test-Path $stopPath)) { throw (Get-ViteExitMessage $vite 'tokom DEV sesije') }
} finally {
    try {
        try {
            if ($vite -and !$vite.HasExited) {
                try { $vite.Kill() } catch { if (!$vite.HasExited) { throw } }
                $vite.WaitForExit()
            }
        } finally {
            if ($ownedReverse.Count) {
                $transports = @(Get-Transports)
                foreach ($serial in $ownedReverse.Keys) {
                    try {
                        if (($transports | Where-Object { $_.Serial -eq $serial -and $_.State -eq 'device' }) -and
                            (Get-Reverse $serial) -match '\s+tcp:5173\s+tcp:5173\s*$') {
                            & $adb -s $serial reverse --remove $port | Out-Host
                        }
                    } catch { Write-Warning "ADB reverse cleanup ($serial): $_" }
                }
            }
        }
    } finally {
        if ($vite) { $vite.Dispose() }
        $sessionLock.Dispose()
    }
}
