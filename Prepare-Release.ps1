param([ValidateSet('all','desktop','android')][string]$Target = 'all', [switch]$Build)
$ErrorActionPreference = 'Stop'
$added = @()
function Read-Setting([string]$Name, [string]$Label, [switch]$Secret) {
    if ([Environment]::GetEnvironmentVariable($Name)) { return }
    if ($Secret) {
        $secure = Read-Host $Label -AsSecureString
        $value = [System.Net.NetworkCredential]::new('', $secure).Password
    } else {
        $value = (Read-Host $Label).Trim().Trim('"')
    }
    if ($value) {
        $script:added += $Name
        [Environment]::SetEnvironmentVariable($Name, $value, 'Process')
    }
}
try {
    if ($Target -ne 'android') {
        Read-Setting CSC_LINK 'Windows code signing PFX/P12 (absolute path)'
        Read-Setting CSC_KEY_PASSWORD 'Windows certificate password' -Secret
    }
    if ($Target -ne 'desktop') {
        Read-Setting ODIGO_ANDROID_KEYSTORE 'Existing Android release keystore (absolute path)'
        Read-Setting ODIGO_ANDROID_KEY_ALIAS 'Android key alias'
        Read-Setting ODIGO_ANDROID_STORE_PASSWORD 'Keystore password' -Secret
        Read-Setting ODIGO_ANDROID_KEY_PASSWORD 'Android key password' -Secret
    }
    $scriptPath = Join-Path $PSScriptRoot 'release-clients.mjs'
    & node $scriptPath $Target --check
    if ($LASTEXITCODE -ne 0) { exit 1 }
    if ($Build) {
        & node $scriptPath $Target
        exit $LASTEXITCODE
    }
} finally {
    foreach ($name in $added) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
}
