param(
    [string]$Archive,
    [string[]]$Suites=@('ui','features','agent','agent-interactions','agent-reliable','agent-runtime','agent-kernel','mcp','agent-platform','agent-quality','library-services','flat-design','interface-usage','interface-audit','creative-artifacts','creative-e2e','agent-output-recovery','presentation-design','presentation-editing','works-navigation','agent-home-layout','agent-workflow','pi-agent-ui','agent-document-edit','agent-presentations','presentation-save'),
    [string[]]$ElectronSuites=@('ui','app-modes','works-navigation','agent-home-layout','agent-reviews','agent-evidence','agent-web','agent-vision','agent-browser','spreadsheet','spreadsheet-links','image-projects','image-agent'),
    [string]$MediaToolsDirectory
)
$ErrorActionPreference='Stop'
if(-not $PSBoundParameters.ContainsKey('Suites')){$Suites=@('agent-research','agent-foundation','agent-coding','agent-reviews','agent-evidence','agent-requirements','agent-requirement-change')+$Suites}
$projectRoot=Split-Path $PSScriptRoot -Parent
$version=(Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw|ConvertFrom-Json).version
if(-not $Archive){$Archive=Join-Path $projectRoot ("dist\kok-$version-win-x64.zip")}
$archivePath=(Resolve-Path -LiteralPath $Archive).Path
$hash=(Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
$checksumPath=$archivePath+'.sha256'
if(-not (Test-Path -LiteralPath $checksumPath) -or (Get-Content -LiteralPath $checksumPath -Raw).Trim().Split(' ')[0] -ne $hash){throw 'The package SHA-256 file is missing or does not match.'}
$evidenceRoot=Join-Path $projectRoot ('test-output\package-'+[guid]::NewGuid().ToString('N'))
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
$nativeExecutable=Join-Path $nativeRoot 'kok.exe'
$shellManifest=Get-Content -LiteralPath (Join-Path $unpacked 'kok\resources\app\package.json') -Raw | ConvertFrom-Json
if(-not (Test-Path -LiteralPath $executable) -or $shellManifest.version -ne $version -or [Diagnostics.FileVersionInfo]::GetVersionInfo($nativeExecutable).ProductVersion -ne $version){throw 'The packaged Electron app and native host must match package.json.'}
if($MediaToolsDirectory -and !$PSBoundParameters.ContainsKey('ElectronSuites')){$ElectronSuites+=@('video-projects')}
# Probe/install the CI runtime only after extracting the exact release artifact.
if($env:CI -eq 'true'){
    & (Join-Path $PSScriptRoot 'ensure-test-webview.ps1') -CoreAssembly (Join-Path $nativeRoot 'Microsoft.Web.WebView2.Core.dll')
}
$fingerprintJson=& node (Join-Path $projectRoot 'tools\source-fingerprint.cjs') --runtime $nativeRoot
if($LASTEXITCODE -ne 0){throw 'Unable to fingerprint the extracted package.'}
$record=@{format='kok.package.validation';version=$version;archive=[IO.Path]::GetFileName($archivePath);sha256=$hash;started=[DateTime]::UtcNow.ToString('o');fingerprint=($fingerprintJson|ConvertFrom-Json);suites=$Suites;electronSuites=$ElectronSuites;passed=$false}
try{
    & (Join-Path $PSScriptRoot 'test-electron.ps1') -Executable $executable -Suites $ElectronSuites -AuditDirectory (Join-Path $evidenceRoot 'electron') -MediaToolsDirectory $MediaToolsDirectory
    & (Join-Path $PSScriptRoot 'test-desktop.ps1') -Executable $nativeExecutable -Suites $Suites -AuditDirectory (Join-Path $evidenceRoot 'desktop')
    $run=Get-Content -LiteralPath (Join-Path $evidenceRoot 'desktop\run.json') -Raw|ConvertFrom-Json
    if(-not $run.passed -or $run.fingerprint.runtime.sha256 -ne $record.fingerprint.runtime.sha256 -or $run.fingerprint.source.sha256 -ne $record.fingerprint.source.sha256){throw 'Desktop evidence does not validate this exact package and source.'}
    if((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hash){throw 'Archive changed during package testing.'}
    $record.passed=$true
}finally{
    $record.finished=[DateTime]::UtcNow.ToString('o')
    $record|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $evidenceRoot 'archive.json') -Encoding utf8
}
Write-Output ('Verified package evidence: '+$evidenceRoot)
