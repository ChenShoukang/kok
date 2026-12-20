param(
    [string]$Archive,
    [string[]]$Suites=@(),
    [string[]]$ElectronSuites=@('ui','app-modes','works-navigation','agent-home-layout','agent-research','agent-foundation','agent-coding','agent-reviews','agent-evidence','agent-requirements','agent-requirement-change','agent-project-sources','project-paired-revision','agent-web','agent-vision','agent-browser','spreadsheet','spreadsheet-links','image-projects','image-agent','agent-profile','agent-personal','translation','warehouse','agent-kernel','agent-platform'),
    [string]$MediaToolsDirectory,
    [switch]$AppContainer
)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$version=(Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw|ConvertFrom-Json).version
if(-not $Archive){$Archive=Join-Path $projectRoot ("dist\kok-$version-win-x64.zip")}
$archivePath=(Resolve-Path -LiteralPath $Archive).Path
$hash=(Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
$checksumPath=$archivePath+'.sha256'
if(-not (Test-Path -LiteralPath $checksumPath) -or (Get-Content -LiteralPath $checksumPath -Raw).Trim().Split(' ')[0] -ne $hash){throw 'The package SHA-256 file is missing or does not match.'}
$evidenceRoot=Join-Path $projectRoot ('.tmp\package-'+[guid]::NewGuid().ToString('N'))
$unpacked=Join-Path $evidenceRoot 'unpacked'
New-Item -ItemType Directory -Path $unpacked -Force|Out-Null
$boundary=[IO.Path]::GetFullPath($unpacked).TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($archivePath)
try{
    foreach($entry in $zip.Entries){
        $destination=[IO.Path]::GetFullPath((Join-Path $unpacked $entry.FullName))
        if(-not $destination.StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase)){throw 'Package entry would escape its isolated extraction directory.'}
    }
}finally{$zip.Dispose()}
[IO.Compression.ZipFile]::ExtractToDirectory($archivePath,$unpacked)
$executable=Join-Path $unpacked 'kok\kok.exe'
$nativeRoot=Join-Path $unpacked 'kok\resources\kok'
$nativeExecutable=Join-Path $nativeRoot 'kok-agent.exe'
$runtime=Join-Path $nativeRoot 'runtime\research'
$manifest=Get-Content -LiteralPath (Join-Path $runtime 'manifest.json') -Raw | ConvertFrom-Json
if ($manifest.nodeHost -eq 'electron') {
    if ((Test-Path -LiteralPath (Join-Path $runtime 'node.exe')) -or (Get-FileHash -LiteralPath $executable).Hash -ne $manifest.nodeSha256) {
        throw 'Expected a single verified Electron runtime.'
    }
}
$shellManifest=Get-Content -LiteralPath (Join-Path $unpacked 'kok\resources\app\package.json') -Raw | ConvertFrom-Json
if(-not (Test-Path -LiteralPath $executable) -or -not (Test-Path -LiteralPath $nativeExecutable) -or $shellManifest.version -ne $version -or [Diagnostics.FileVersionInfo]::GetVersionInfo($nativeExecutable).ProductVersion -ne $version){throw 'The packaged Electron app and native host must match package.json.'}
if((Test-Path -LiteralPath (Join-Path $nativeRoot 'kok.exe')) -or (Get-ChildItem -LiteralPath $nativeRoot -File -Filter '*WebView2*')){throw 'The archive contains the retired native desktop entry.'}
if($MediaToolsDirectory -and !$PSBoundParameters.ContainsKey('ElectronSuites')){$ElectronSuites+=@('video-projects')}
$ElectronSuites=@(($ElectronSuites+$Suites) | Select-Object -Unique)
$fingerprintJson=& node (Join-Path $projectRoot 'tools\source-fingerprint.cjs') --runtime $nativeRoot
if($LASTEXITCODE -ne 0){throw 'Unable to fingerprint the extracted package.'}
$record=@{format='kok.package.validation';version=$version;archive=[IO.Path]::GetFileName($archivePath);sha256=$hash;started=[DateTime]::UtcNow.ToString('o');fingerprint=($fingerprintJson|ConvertFrom-Json);electronSuites=$ElectronSuites;passed=$false}
function Get-KokRuntimeAcl {
    foreach($file in 'kok.exe','icudtl.dat','snapshot_blob.bin','v8_context_snapshot.bin'){
        $sddl=(Get-Acl -LiteralPath (Join-Path (Split-Path $executable) $file)).Sddl
        [regex]::Replace($sddl,'(D:[A-Za-z]*)(?=\()',{param($m) $m.Value.Replace('AI','').Replace('AR','')})
    }
}
$originalAcl = @(Get-KokRuntimeAcl)
$oldTemp,$oldTmp,$oldContainer=$env:TEMP,$env:TMP,$env:KOK_TEST_APPCONTAINER
$record.appContainer=[bool]($AppContainer -or $oldContainer -eq '1')
try{
    if($record.appContainer){
        if ($ElectronSuites -notcontains 'agent-foundation') {throw 'AppContainer verification requires agent-foundation.'}
        $env:KOK_TEST_APPCONTAINER='1'
        $env:TEMP=(New-Item -ItemType Directory -Path (Join-Path $evidenceRoot 'temp')).FullName
        $env:TMP=$env:TEMP
    }
    & (Join-Path $PSScriptRoot 'test-electron.ps1') -Executable $executable -Suites $ElectronSuites -AuditDirectory (Join-Path $evidenceRoot 'electron') -MediaToolsDirectory $MediaToolsDirectory
    if($record.appContainer){
        if (Compare-Object $originalAcl @(Get-KokRuntimeAcl) -SyncWindow 0) {throw 'Runtime ACL changed after sandbox jobs.'}
        $record.runtimePermissionsUnchanged=$true
        if(Get-ChildItem -LiteralPath $env:TEMP -Filter 'kok-node-*'){throw 'AppContainer created an unexpected temporary runtime copy.'}
        if(Get-ChildItem -LiteralPath $env:TEMP -Filter 'kok-sandbox-*.json'){throw 'AppContainer left behind a temporary sandbox spec file.'}
        $journal=& (Join-Path $PSScriptRoot 'test-runtime-recovery.ps1') -PackageRoot (Split-Path $executable) -Workspace (Join-Path $evidenceRoot 'electron\agent-foundation\workspace')
        $record.concurrentOwnerExitVerified=$true
        & (Join-Path $PSScriptRoot 'test-electron.ps1') -Executable $executable -Suites @('app-modes') -AuditDirectory (Join-Path $evidenceRoot 'electron-relaunch')
        if((Test-Path -LiteralPath $journal) -or (Compare-Object $originalAcl @(Get-KokRuntimeAcl) -SyncWindow 0)){throw 'Desktop relaunch failed to recover the interrupted ACL transaction.'}
        $record.interruptedRecoveryVerified=$true
        & node (Join-Path $projectRoot 'tests\windows-stability.cjs') $nativeExecutable $evidenceRoot
        if($LASTEXITCODE -ne 0){throw 'Packaged bridge recovery or Windows library resolution failed.'}
        $record.bridgeRecoveryVerified=$true
        $record.runtimeAclSafe=$true
        $record.zeroCopyRuntime=$true
        $record.desktopRelaunchVerified=$true
    }
    $finalFingerprint=& node (Join-Path $projectRoot 'tools\source-fingerprint.cjs') --runtime $nativeRoot
    if($LASTEXITCODE -ne 0 -or $finalFingerprint -ne $fingerprintJson){throw 'Package runtime or source changed during validation.'}
    if((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hash){throw 'Archive changed during package testing.'}
    $record.passed=$true
}finally{
    $env:TEMP,$env:TMP,$env:KOK_TEST_APPCONTAINER=$oldTemp,$oldTmp,$oldContainer
    $record.finished=[DateTime]::UtcNow.ToString('o')
    $record|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $evidenceRoot 'archive.json') -Encoding utf8
}
Write-Output ('Verified package evidence: '+$evidenceRoot)
