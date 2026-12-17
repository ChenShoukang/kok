param([switch]$SkipTests,[switch]$Candidate,[switch]$Compact)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$shellDir = Join-Path $root 'shell'
$electronDist = Join-Path $shellDir 'node_modules\electron\dist'
$electronVersion = & node -p "require(process.argv[1]).packages['node_modules/electron'].version" (Join-Path $shellDir 'package-lock.json')
if ($LASTEXITCODE -ne 0 -or !$electronVersion) { throw 'Unable to read the locked Electron version.' }
$electronExe = Join-Path $electronDist 'electron.exe'
$versionFile = Join-Path $electronDist 'version'
if (!(Test-Path -LiteralPath $electronExe) -or !(Test-Path -LiteralPath $versionFile) -or (Get-Content -LiteralPath $versionFile -Raw).Trim() -ne $electronVersion) {
    & npm.cmd --prefix $shellDir ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Unable to install the locked Electron runtime.' }
    # Electron 45+ ships an explicit install-electron script instead of running a postinstall hook.
    & node (Join-Path $shellDir 'node_modules\electron\install.js')
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $electronExe)) { throw 'Unable to download the locked Electron binary.' }
}
& (Join-Path $root 'build.ps1') -Test:(-not $SkipTests)
if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
$source = Join-Path $root 'dist\kok'
$stage = Join-Path $root ('dist\release-' + [guid]::NewGuid().ToString('N') + '\kok')
$shellApp = Join-Path $stage 'resources\app'
$nativeApp = Join-Path $stage 'resources\kok'
New-Item -ItemType Directory -Force $shellApp,$nativeApp | Out-Null
& node (Join-Path $root 'tools\package-icon.mjs') (Join-Path $stage 'kok.exe')
if ($LASTEXITCODE -ne 0) { throw 'Launcher icon packaging failed.' }
foreach ($file in Get-ChildItem -LiteralPath $electronDist -File) {
    if ($file.Name -eq 'electron.exe') { continue }
    $name = if ($file.Name -eq 'LICENSE') { 'ELECTRON-LICENSE.txt' } else { $file.Name }
    Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $stage $name)
}
$locales = New-Item -ItemType Directory -Path (Join-Path $stage 'locales')
foreach ($locale in @('en-US','en-GB','zh-CN','zh-TW')) {
    Copy-Item -LiteralPath (Join-Path $electronDist "locales\$locale.pak") -Destination $locales.FullName
}
foreach ($file in @('main.cjs','preload.cjs','bridge-client.cjs','executors.cjs','image-projects.cjs','agent-browser.cjs','package.json')) {
    Copy-Item -LiteralPath (Join-Path $shellDir $file) -Destination $shellApp
}
# Keep the C# executable and assemblies together. Stage only runtime inputs from the native build.
$nativeFiles = @('kok-agent.exe','kok-agent.exe.config','README.md','README.en.md','TagLibSharp.dll','pdfium.dll','sqlite3.dll')
$nativeFiles += @((Get-Content -LiteralPath (Join-Path $root 'tools\agent-dependencies.json') -Raw | ConvertFrom-Json) | ForEach-Object { $_.id+'.dll' })
foreach ($file in $nativeFiles) { Copy-Item -LiteralPath (Join-Path $source $file) -Destination $nativeApp }
& (Join-Path $root 'tools\copy-runtime-ui.ps1') -Destination (Join-Path $nativeApp 'ui')
& node (Join-Path $root 'tools\stage-runtime.cjs') $nativeApp
if ($LASTEXITCODE -ne 0) { throw 'Runtime staging failed.' }
foreach ($file in @('README.md','README.en.md','ROADMAP.md','ROADMAP.en.md','CHANGELOG.md','CHANGELOG.en.md','SECURITY.md','SECURITY.en.md','LICENSE','THIRD_PARTY_NOTICES.md','SUPPORT.md','CODE_OF_CONDUCT.md','CONTRIBUTING.md')) {
    Copy-Item -LiteralPath (Join-Path $source $file) -Destination $stage
}
Copy-Item -LiteralPath (Join-Path $root 'browser-extension') -Destination $stage -Recurse
# Ship user guides, help center and all third-party licenses/source notices; omit repository-only
# screenshots, marketing banners, archived plans, design prototypes and dev validation ledgers.
$docsTarget = New-Item -ItemType Directory -Path (Join-Path $stage 'docs')
$omitDocDirs = @('screenshots','assets','validation','archive','design')
foreach ($entry in Get-ChildItem -LiteralPath (Join-Path $root 'docs')) {
    if ($entry.PSIsContainer -and $omitDocDirs -contains $entry.Name) { continue }
    Copy-Item -LiteralPath $entry.FullName -Destination $docsTarget.FullName -Recurse
}
# importSamples reads the files directly under resources/kok/samples.
# Keep user-facing exercise folders at the paths linked from the offline guide.
$examples = New-Item -ItemType Directory -Path (Join-Path $stage 'samples')
$bundled = New-Item -ItemType Directory -Path (Join-Path $nativeApp 'samples')
foreach ($item in Get-ChildItem -LiteralPath (Join-Path $root 'samples')) {
    $target = if ($item.PSIsContainer) { $examples } else { $bundled }
    Copy-Item -LiteralPath $item.FullName -Destination $target.FullName -Recurse
}
& (Join-Path $root 'tools\audit-release.ps1') -PackageDirectory $stage
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$destination = Join-Path $root 'dist'
if ($Candidate) {
    $destination = Join-Path $destination ('candidates\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
    New-Item -ItemType Directory -Path $destination -ErrorAction Stop | Out-Null
}
$archive = Join-Path $destination ("kok-$version-win-x64.zip")
Compress-Archive -LiteralPath $stage -DestinationPath $archive -Force
& (Join-Path $root 'tools\audit-release.ps1') -Archive $archive
$hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath ($archive+'.sha256') -Value ($hash+'  '+[IO.Path]::GetFileName($archive)) -Encoding Ascii
$installer = Join-Path $destination "kok-$version-install.ps1"
$template = Get-Content -LiteralPath (Join-Path $root 'tools\install-current-user.ps1') -Encoding UTF8 -Raw
$template.Replace('@@VERSION@@',$version).Replace('@@SHA256@@',$hash.ToLowerInvariant()) | Set-Content -LiteralPath $installer -Encoding Ascii
Write-Output "Optional installer: $installer"
$size = [math]::Round((Get-Item -LiteralPath $archive).Length / 1MB, 2)
Write-Output "Package: $archive ($size MB)"
Write-Output "SHA-256: $hash"
if ($Compact) {
    & (Join-Path $root 'tools\pack-compact.ps1') -PackageDirectory $stage -Archive $archive
}
# Verification passed; drop the GUID staging copy so dist/ does not accumulate full app trees.
$stageRoot=Split-Path -Parent $stage
$distBoundary=[IO.Path]::GetFullPath((Join-Path $root 'dist')).TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
$resolvedStage=[IO.Path]::GetFullPath($stageRoot)
if(-not $resolvedStage.StartsWith($distBoundary,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($resolvedStage) -notmatch '^release-[a-f0-9]{32}$'){throw 'Refusing to remove a staging path outside the release directory.'}
if(Test-Path -LiteralPath $resolvedStage){Remove-Item -LiteralPath $resolvedStage -Recurse -Force}
