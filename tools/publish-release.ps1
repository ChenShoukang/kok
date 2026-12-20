param([switch]$ValidateOnly, [string]$Directory = (Join-Path $PSScriptRoot '..\dist'))
$ErrorActionPreference = 'Stop'
$package = Get-Content (Join-Path $PSScriptRoot '..\package.json') -Raw | ConvertFrom-Json
if (!$ValidateOnly -and $PSBoundParameters.ContainsKey('Directory')) { throw 'Custom directory is only for validation.' }
if (!$ValidateOnly -and !($package.release.publish -is [bool] -and $package.release.publish)) { Write-Output 'Release publishing disabled.'; exit 0 }
$version = $package.version
$channel = $package.release.channel
if ($channel -cnotin @('stable','preview')) { throw 'Invalid release channel.' }
$preview = $channel -ceq 'preview'
$tag = 'v' + $version
$revision = if($package.release -and $package.release.revision){[int]$package.release.revision}else{1}
if($revision -lt 1 -or $revision -gt 99){throw 'Release revision must be between 1 and 99.'}
if($revision -gt 1){$tag += '-r' + $revision}
function Test-ReleaseArchive([string]$name) {
    $path = Join-Path $Directory $name
    $parts = (Get-Content -LiteralPath ($path+'.sha256') -Raw).Trim() -split '\s+'
    if ($parts.Count -ne 2 -or $parts[1] -cne $name -or $parts[0] -ine (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash) {
        throw "Release checksum verification failed: $name"
    }
    return $parts[0].ToLowerInvariant()
}
$archiveName = "kok-$version-win-x64.zip"
$compactName = "kok-$version-win-x64.7z"
$zipHash = Test-ReleaseArchive $archiveName
$null = Test-ReleaseArchive $compactName
$installerName = "kok-$version-install.ps1"
$installer = Get-Content -LiteralPath (Join-Path $Directory $installerName) -Raw
if (!$installer.Contains($zipHash)) { throw 'Installer does not match the release archive.' }
$assetNames = @($compactName, ($compactName+'.sha256'), $archiveName, ($archiveName+'.sha256'), $installerName)
if ($ValidateOnly) { Write-Output "Verified $channel assets for $tag - $assetNames"; return }
if ($env:GITHUB_EVENT_NAME -ne 'push' -or $env:GITHUB_REF -cne "refs/tags/$tag") { throw "Expected an explicit push of $tag." }
$repo = $env:GITHUB_REPOSITORY
if ($repo -ne 'ChenShoukang/kok' -or !$env:GITHUB_TOKEN) { throw 'Expected the kok release workflow.' }
$headers = @{ Authorization = 'Bearer ' + $env:GITHUB_TOKEN; Accept = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28' }
$base = 'https://api.github.com/repos/' + $repo
$existing = $null
try { $existing = Invoke-RestMethod -Uri ($base + '/releases/tags/' + $tag) -Headers $headers }
catch { if ([int]$_.Exception.Response.StatusCode -ne 404) { throw } }
if ($existing -and -not $existing.draft) {
    Write-Output ('Already published: ' + $existing.html_url)
    exit 0
}
$notes = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\docs\RELEASE_NOTES.md') -Raw -Encoding UTF8
# Package docs keep relative links; the GitHub release body links to this exact source commit.
$notes = [regex]::Replace($notes, '(?<=\]\()(?!(?:[a-z]+:|#|/))[^\s)]+(?=\))', {
    param($match)
    ([Uri]::new([Uri]("https://github.com/$repo/blob/$env:GITHUB_SHA/docs/"), $match.Value)).AbsoluteUri
})

$notes = "[Download portable kok ($compactName)](https://github.com/$repo/releases/download/$tag/$compactName)" + "`n`n" + $notes
$title = 'kok ' + $version + $(if($preview){' Preview'}else{''}) + $(if($revision -gt 1){' (Revision '+$revision+')'})
$body = @{ tag_name = $tag; target_commitish = $env:GITHUB_SHA; name = $title; body = $notes; draft = $true; prerelease = $preview } | ConvertTo-Json
if ($existing) {
    if ($existing.target_commitish -ne $env:GITHUB_SHA) { throw 'The release draft targets a different commit.' }
    $release = Invoke-RestMethod -Method Patch -Uri ($base + '/releases/' + $existing.id) -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    foreach ($asset in @($existing.assets)) {
        if ($assetNames -contains $asset.name) { Invoke-RestMethod -Method Delete -Uri ($base + '/releases/assets/' + $asset.id) -Headers $headers | Out-Null }
    }
} else {
    $release = Invoke-RestMethod -Method Post -Uri ($base + '/releases') -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
}
$upload = $release.upload_url -replace '\{.*$', ''
foreach ($name in $assetNames) {
    $file = Join-Path $PSScriptRoot ('..\dist\' + $name)
    if (-not (Test-Path -LiteralPath $file)) { throw "Missing release asset: $name" }
    Invoke-RestMethod -Method Post -Uri ($upload + '?name=' + [Uri]::EscapeDataString($name)) -Headers $headers -ContentType 'application/octet-stream' -InFile $file | Out-Null
}
$publish = @{ draft = $false; make_latest = $(if ($preview) {'false'} else {'true'}) } | ConvertTo-Json
$release = Invoke-RestMethod -Method Patch -Uri ($base + '/releases/' + $release.id) -Headers $headers -ContentType 'application/json' -Body $publish
Write-Output ('Published: ' + $release.html_url)
