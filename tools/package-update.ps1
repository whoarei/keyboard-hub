# Sign the exact NSIS file staged for publication. Run from the repository root.
param(
    [string]$Directory = 'release',
    [string]$Notes
)
$ErrorActionPreference = 'Stop'
if (-not ($env:TAURI_SIGNING_PRIVATE_KEY -or $env:TAURI_SIGNING_PRIVATE_KEY_PATH)) {
    throw 'Missing TAURI_SIGNING_PRIVATE_KEY or TAURI_SIGNING_PRIVATE_KEY_PATH'
}
$config = Get-Content -Raw -LiteralPath 'src-tauri/tauri.conf.json' | ConvertFrom-Json
$version = $config.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Only stable versions have an update manifest' }
$installer = Get-Item -LiteralPath (Join-Path $Directory 'Keyboard-Hub-windows-x64-setup.exe')
if ($installer.VersionInfo.ProductName -cne $config.productName -or $installer.VersionInfo.ProductVersion -cne $version) {
    throw 'Installer identity does not match tauri.conf.json'
}
$notesFile = "releases/$version.md"
if (-not $Notes -and (Test-Path -LiteralPath $notesFile)) {
    $Notes = (Get-Content -Raw -LiteralPath $notesFile).Trim()
}
if (-not $Notes) {
    $previous = git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' 'HEAD^' 2>$null
    $range = if ($previous) { "$previous..HEAD" } else { 'HEAD' }
    $Notes = (git log --no-merges -n 20 '--format=- %s' $range) -join "`n"
    if ($LASTEXITCODE -ne 0) { throw 'Could not generate release notes' }
}
& .\node_modules\.bin\tauri.cmd signer sign --app-version $version $installer.FullName
if ($LASTEXITCODE -ne 0) { throw 'Failed to sign Windows installer' }
$releaseUrl = 'https://github.com/whoarei/keyboard-hub/releases'
$manifest = [ordered]@{
    version = $version
    notes = $Notes
    pub_date = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
    size = $installer.Length
    platforms = @{
        'windows-x86_64' = @{
            url = "$releaseUrl/download/v$version/$($installer.Name)"
            signature = (Get-Content -Raw -LiteralPath "$($installer.FullName).sig").Trim()
        }
    }
}
$manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $Directory 'latest.json') -Encoding utf8NoBOM
