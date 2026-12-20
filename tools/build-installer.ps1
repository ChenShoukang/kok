# Build a per-user Windows x64 Inno Setup installer from an audited kok release ZIP.
# Preserves user library data under %LOCALAPPDATA%\kok\Library on upgrade and uninstall.
param(
    [string]$Archive,
    [string]$OutputDirectory,
    [string]$InnoCompiler,
    [string]$SignCommand,
    [switch]$ValidateOnly
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$version = (Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "Invalid version in package.json: $version" }
$issFile = Join-Path $PSScriptRoot 'kok-installer.iss'
if (-not (Test-Path -LiteralPath $issFile -PathType Leaf)) { throw "Missing Inno Setup template: $issFile" }

if (-not $Archive) { $Archive = Join-Path $projectRoot ("dist\kok-$version-win-x64.zip") }
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$hash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
$checksumPath = $archivePath + '.sha256'
if (-not (Test-Path -LiteralPath $checksumPath -PathType Leaf) -or (Get-Content -LiteralPath $checksumPath -Raw).Trim().Split(' ')[0] -ine $hash) {
    throw "Archive checksum file is missing or does not match: $checksumPath"
}

$outDir = if ($OutputDirectory) { [IO.Path]::GetFullPath($OutputDirectory) } else { Split-Path -Parent $archivePath }
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

$issText = Get-Content -LiteralPath $issFile -Raw -Encoding UTF8
foreach ($required in @('PrivilegesRequired=lowest', 'uninsneveruninstall', 'CloseApplications=yes', 'ArchitecturesAllowed=x64compatible')) {
    if (-not $issText.Contains($required)) { throw "Inno Setup template is missing required directive: $required" }
}
if ($ValidateOnly) {
    Write-Output "Verified Inno Setup template and archive ($version, sha256=$hash)."
    return
}

if (-not $InnoCompiler) {
    $cmd = Get-Command iscc.exe -ErrorAction SilentlyContinue
    if ($cmd) { $InnoCompiler = $cmd.Source }
    else {
        foreach ($candidate in @(
            (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
            (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe'),
            (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe')
        )) {
            if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { $InnoCompiler = $candidate; break }
        }
    }
}
if (-not $InnoCompiler -or -not (Test-Path -LiteralPath $InnoCompiler -PathType Leaf)) {
    throw 'Inno Setup 6 (ISCC.exe) was not found. Install Inno Setup 6 or pass -InnoCompiler <path>.'
}

$stageRoot = Join-Path $projectRoot ('.tmp\installer-' + [guid]::NewGuid().ToString('N'))
$boundary = [IO.Path]::GetFullPath($stageRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
    try {
        foreach ($entry in $zip.Entries) {
            $dest = [IO.Path]::GetFullPath((Join-Path $stageRoot $entry.FullName))
            if (-not $dest.StartsWith($boundary, [StringComparison]::OrdinalIgnoreCase)) {
                throw 'Archive entry escapes staging directory.'
            }
        }
    } finally { $zip.Dispose() }
    [IO.Compression.ZipFile]::ExtractToDirectory($archivePath, $stageRoot)

    $sourceDir = Join-Path $stageRoot 'kok'
    foreach ($file in @('kok.exe', 'resources\kok\kok-agent.exe', 'resources\kok\ui\kok.ico')) {
        if (-not (Test-Path -LiteralPath (Join-Path $sourceDir $file) -PathType Leaf)) {
            throw "Extracted package is missing required file: $file"
        }
    }

    $effectiveSign = if ($SignCommand) { $SignCommand } else { $env:KOK_SIGN_COMMAND }
    $isccArgs = @(
        "/DAppVersion=$version",
        "/DSourceDir=$sourceDir",
        "/DOutputDir=$outDir"
    )
    if ($effectiveSign) {
        foreach ($bin in @('kok.exe', 'resources\kok\kok-agent.exe')) {
            $binPath = Join-Path $sourceDir $bin
            $cmdLine = $effectiveSign.Replace('$f', "`"$binPath`"")
            & cmd.exe /d /c $cmdLine
            if ($LASTEXITCODE -ne 0) { throw "Authenticode signing failed for $bin" }
        }
        $isccArgs += '/DSignToolCommand=1'
        $isccArgs += ('/Skoksign=' + $effectiveSign)
    }
    $isccArgs += $issFile

    & $InnoCompiler $isccArgs
    if ($LASTEXITCODE -ne 0) { throw "ISCC failed with exit code $LASTEXITCODE." }

    $setupExe = Join-Path $outDir ("kok-$version-win-x64-setup.exe")
    if (-not (Test-Path -LiteralPath $setupExe -PathType Leaf)) { throw "Expected installer was not produced: $setupExe" }
    $setupHash = (Get-FileHash -LiteralPath $setupExe -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath ($setupExe + '.sha256') -Value ($setupHash + '  ' + [IO.Path]::GetFileName($setupExe)) -Encoding Ascii
    $sizeMb = [math]::Round((Get-Item -LiteralPath $setupExe).Length / 1MB, 2)
    Write-Output "Installer: $setupExe ($sizeMb MB)"
    Write-Output "SHA-256: $setupHash"
} finally {
    if (Test-Path -LiteralPath $stageRoot) { Remove-Item -LiteralPath $stageRoot -Recurse -Force }
}
