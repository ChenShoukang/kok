param(
    [string[]]$Suites = @('ui', 'works-navigation', 'agent-home-layout', 'agent-reviews', 'agent-evidence', 'agent-vision', 'agent-browser', 'spreadsheet', 'spreadsheet-links', 'image-projects', 'image-agent'),
    [string]$AuditDirectory,
    [string]$MediaToolsDirectory,
    [string]$Executable,
    [string]$LegacyProjectHelper,
    [string]$UpgradeFromExecutable,
    [string]$LargeMediaFile,
    [string]$RealFilesFolder
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$shellDir = Join-Path $projectRoot 'shell'
$electronExe = if ($Executable) { (Resolve-Path -LiteralPath $Executable).Path } else { Join-Path $shellDir 'node_modules\electron\dist\electron.exe' }
if (-not (Test-Path -LiteralPath $electronExe)) { throw "Electron binary missing: $electronExe. Run npm ci in shell/." }
$nativeRoot = if ($Executable) { Join-Path (Split-Path -Parent $electronExe) 'resources\kok' } else { Join-Path $projectRoot 'dist\kok' }
$bridgeExe = Join-Path $nativeRoot 'kok-agent.exe'
if (-not (Test-Path -LiteralPath $bridgeExe)) { throw "C# bridge binary missing: $bridgeExe. Run build.ps1 first." }

$auditRoot = if ($AuditDirectory) { [IO.Path]::GetFullPath($AuditDirectory) } else { Join-Path $projectRoot ('.tmp\electron-' + [DateTime]::Now.ToString('yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)) }
New-Item -ItemType Directory -Path $auditRoot -Force | Out-Null

foreach ($suite in $Suites) {
    if ($suite -notmatch '^[a-z0-9-]+$' -or -not (Test-Path -LiteralPath (Join-Path $projectRoot ('tests\' + $suite + '.cjs')))) { throw "Unknown suite: $suite" }
    $profile = Join-Path $auditRoot $suite
    New-Item -ItemType Directory -Path $profile -Force | Out-Null
    $preferences = @{ appMode = 'smart'; smartModeNoticeSeen = $true; theme = 'light'; uiLanguage = 'zh'; startPage = 'overview'; skin = 'graphite' }
    if ($suite -eq 'app-modes') { $preferences = @{} }
    if ($suite -eq 'agent-home-layout' -or $suite -eq 'works-navigation') { $preferences.Remove('startPage') }
    $database = @{ version = 1; items = @(); settings = $preferences; collections = @(); fonts = @(); watchFolders = @(); ignoredAutoPaths = @() }
    [IO.File]::WriteAllText((Join-Path $profile 'library.json'), ($database | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
    if ($suite -in @('agent-legacy-project', 'project-revisions')) {
        if (!$LegacyProjectHelper) { throw 'Pass -LegacyProjectHelper with the kok-agent.exe from an earlier build.' }
        $legacyHelper = (Resolve-Path -LiteralPath $LegacyProjectHelper).Path
        if ($legacyHelper -eq $bridgeExe) { throw 'The old project must be created by an earlier helper.' }
        & node (Join-Path $projectRoot 'tests\agent-legacy-project.cjs') --seed $profile $legacyHelper
        if ($LASTEXITCODE -ne 0) { throw 'Legacy project preparation failed.' }
    }
    if ($suite -in @('agent-weekly-report-skill', 'agent-weekly-report-template')) {
        & node (Join-Path $projectRoot ('tests\' + $suite + '.cjs')) --prepare $profile
        if ($LASTEXITCODE -ne 0) { throw 'Weekly report skill fixture preparation failed.' }
    }
    if ($suite -in @('agent-live-quality', 'agent-live-samples')) {
        if ($env:KOK_LIVE_AI -ne '1' -or !$env:KOK_LIVE_CONFIG) { throw 'Explicit live evaluation source configuration is required.' }
        Copy-Item -LiteralPath $env:KOK_LIVE_CONFIG -Destination (Join-Path $profile 'ai-settings.json')
    }
    if ($suite -eq 'video-projects') {
        $mediaFolder = if ($MediaToolsDirectory) { [IO.Path]::GetFullPath($MediaToolsDirectory) } else {
            $encoder = Get-Command ffmpeg.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($encoder) { Split-Path $encoder.Source -Parent }
        }
        if (!$mediaFolder -or !(Test-Path -LiteralPath (Join-Path $mediaFolder 'ffmpeg.exe') -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $mediaFolder 'ffprobe.exe') -PathType Leaf)) {
            throw 'The video-projects suite needs FFmpeg and FFprobe together on PATH or in -MediaToolsDirectory.'
        }
        [IO.File]::WriteAllText((Join-Path $profile 'downloads.json'), (@{ffmpegFolder=$mediaFolder} | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
    }

    $stages = if ($suite -in @('agent-legacy-project','agent-personal','project-paired-revision')) { @('pause','resume') } else { @('run') }
    $targetExe = $electronExe
    $targetNative = $nativeRoot
    foreach ($stage in $stages) {
        $electronExe = $targetExe
        $nativeRoot = $targetNative
        if ($UpgradeFromExecutable -and $stage -eq 'pause') {
            if (!$Executable) {throw 'Upgrade tests need both packaged executables.'}
            $electronExe = (Resolve-Path -LiteralPath $UpgradeFromExecutable).Path
            $nativeRoot = Join-Path (Split-Path $electronExe) 'resources\kok'
            $from = [Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $nativeRoot 'kok-agent.exe')).ProductVersion
            $to = [Diagnostics.FileVersionInfo]::GetVersionInfo($bridgeExe).ProductVersion
            if ([version]$from -ge [version]$to) {throw 'Expected an earlier package for the pause stage.'}
            Write-Output "Upgrade fixture $suite ($from -> $to)"
        }
        $previousCdpEndpoint = $env:KOK_TEST_CDP_ENDPOINT
        $previousExecutable = $env:KOK_TEST_EXECUTABLE
        $previousNativeRoot = $env:KOK_TEST_NATIVE_ROOT
        $previousFixtureRuntime = $env:KOK_TEST_RUNTIME
        $previousWebFixture = $env:KOK_TEST_ALLOW_LOOPBACK_WEB
        $previousLegacyStage = $env:KOK_TEST_LEGACY_STAGE
        $env:KOK_TEST_LEGACY_STAGE = $stage
        if ($suite -eq 'agent-web') { $env:KOK_TEST_ALLOW_LOOPBACK_WEB = '1' }
        $chromiumProfile = Join-Path $profile ('chromium-' + $stage)
        $portFile = Join-Path $chromiumProfile 'DevToolsActivePort'
        $arguments = @('--remote-debugging-port=0', ('--user-data-dir="' + $chromiumProfile + '"'))
        if (!$Executable) { $arguments += '"' + $shellDir + '"' }
        $arguments += @('--kok-debug', '--test-silent', '--data-dir', ('"' + $profile + '"'))
        $process = Start-Process -FilePath $electronExe -ArgumentList $arguments -PassThru -WindowStyle Hidden
        $env:KOK_TEST_PROFILE = $profile
        $env:KOK_TEST_EXECUTABLE = $electronExe
        $env:KOK_TEST_NATIVE_ROOT = $nativeRoot
        $env:KOK_TEST_RUNTIME = Join-Path $nativeRoot 'runtime\research'
        try {
            $ready = $false
            for ($attempt = 0; $attempt -lt 120; $attempt++) {
                if ($process.HasExited) { break }
                try {
                    if (-not (Test-Path -LiteralPath $portFile)) { Start-Sleep -Milliseconds 250; continue }
                    $port = Get-Content -LiteralPath $portFile -TotalCount 1
                    if ($port -notmatch '^\d{1,5}$') { Start-Sleep -Milliseconds 250; continue }
                    $env:KOK_TEST_CDP_ENDPOINT = "http://127.0.0.1:$port"
                    $targets = Invoke-RestMethod -Uri "$env:KOK_TEST_CDP_ENDPOINT/json/list" -TimeoutSec 1
                    if (@($targets | Where-Object { $_.type -eq 'page' -and $_.url -match 'app\.kok\.local' }).Count -gt 0) { $ready = $true; break }
                } catch {}
                Start-Sleep -Milliseconds 250
            }
            if (-not $ready) { throw "Electron window did not expose app.kok.local for suite: $suite" }
            Push-Location $projectRoot
            try {
                $fixtureArgs = @()
                if ($suite -eq 'large-media') {
                    if (!$LargeMediaFile) { throw 'Large-media checks require -LargeMediaFile.' }
                    $fixtureArgs = @($LargeMediaFile)
                }
                if ($suite -eq 'real-files') {
                    if (!$RealFilesFolder) { throw 'Real-file checks require -RealFilesFolder.' }
                    $fixtureArgs = @($RealFilesFolder)
                }
                & node ('tests/' + $suite + '.cjs') @fixtureArgs
                $code = $LASTEXITCODE
            } finally { Pop-Location }
            if ($code -ne 0) { throw "Electron suite failed: $suite" }
        } finally {
            $env:KOK_TEST_CDP_ENDPOINT = $previousCdpEndpoint
            $env:KOK_TEST_EXECUTABLE = $previousExecutable
            $env:KOK_TEST_NATIVE_ROOT = $previousNativeRoot
            $env:KOK_TEST_RUNTIME = $previousFixtureRuntime
            $env:KOK_TEST_ALLOW_LOOPBACK_WEB = $previousWebFixture
            $env:KOK_TEST_LEGACY_STAGE = $previousLegacyStage
            Remove-Item Env:KOK_TEST_PROFILE -ErrorAction SilentlyContinue
            try {
                $owned = Get-Process -Id $process.Id -ErrorAction SilentlyContinue
                if ($owned) {
                    $null = $owned.CloseMainWindow()
                    if (-not $owned.WaitForExit(3000)) { Stop-Process -Id $owned.Id -Force -ErrorAction SilentlyContinue }
                }
            } catch {}
        }
    }
    Write-Output ("ELECTRON SUITE PASS: " + $suite)
}
Write-Output ("Electron audit completed: " + $auditRoot)
