# Produce an optional, byte-for-byte equivalent portable archive from the audited staging directory.
# Prefer native 7-Zip (UTF-16 wide paths + multi-threaded LZMA2) and fall back to Windows bsdtar.
param(
    [Parameter(Mandatory=$true)][string]$PackageDirectory,
    [Parameter(Mandatory=$true)][string]$Archive
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source=(Resolve-Path -LiteralPath $PackageDirectory).Path
$zipPath=(Resolve-Path -LiteralPath $Archive).Path
if ([IO.Path]::GetFileName($source) -ne 'kok') {
    throw 'A staged kok directory is required.'
}
$sevenZipCmd=Get-Command 7z.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$sevenZip=if ($sevenZipCmd) { $sevenZipCmd.Source } elseif (Test-Path -LiteralPath 'C:\Program Files\7-Zip\7z.exe') { 'C:\Program Files\7-Zip\7z.exe' } else { $null }
$tar=Join-Path $env:SystemRoot 'System32\tar.exe'
if (!$sevenZip -and !(Test-Path -LiteralPath $tar)) {
    throw '7z.exe or a Windows bsdtar build with 7zip/LZMA2 support is required.'
}
$destination=[IO.Path]::ChangeExtension($zipPath,'.7z')
$root=Split-Path -Parent $source
$temporary=Join-Path $root ('compact-'+[guid]::NewGuid().ToString('N'))
$compressed=Join-Path $temporary 'portable.7z'
$unpacked=Join-Path $temporary 'check'
New-Item -ItemType Directory -Path $unpacked -ErrorAction Stop | Out-Null
try {
    if ($sevenZip) {
        Push-Location $root
        try {
            & $sevenZip a -t7z -m0=lzma2 -mx=6 -mmt=on -bd -y -- $compressed kok | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Optional 7z compression failed (7z exit $LASTEXITCODE). The ZIP is still available." }
        } finally { Pop-Location }
        & $sevenZip x -bd -y "-o$unpacked" -- $compressed | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "The new 7z archive could not be extracted (7z exit $LASTEXITCODE)." }
    } else {
        & $tar --format 7zip --options '7zip:compression=lzma2,7zip:compression-level=6' -cf $compressed -C $root kok
        if ($LASTEXITCODE -ne 0) { throw "Optional 7z compression failed (tar exit $LASTEXITCODE). The ZIP is still available." }
        & $tar -xf $compressed -C $unpacked
        if ($LASTEXITCODE -ne 0) { throw "The new 7z archive could not be extracted (tar exit $LASTEXITCODE)." }
    }

    # Compare against the actual ZIP. A missing or extra file, including a runtime dependency, is a failure.
    $actual=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
    foreach ($file in Get-ChildItem -LiteralPath $unpacked -Recurse -Force -File) {
        $name=$file.FullName.Substring($unpacked.Length+1).Replace('\','/')
        $actual.Add($name,(Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash)
    }
    $count=$actual.Count
    $zip=[IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        foreach ($entry in $zip.Entries) {
            if (!$entry.Name) { continue }
            $name=$entry.FullName.Replace('\','/')
            $stream=$entry.Open()
            try { $expected=(Get-FileHash -Algorithm SHA256 -InputStream $stream).Hash }
            finally { $stream.Dispose() }
            if (!$actual.ContainsKey($name) -or $expected -ne $actual[$name]) { throw "7z content mismatch: $name" }
            [void]$actual.Remove($name)
        }
        if (!$count -or $actual.Count) { throw 'The compact archive has unexpected contents.' }
    } finally { $zip.Dispose() }
    $hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $compressed).Hash.ToLowerInvariant()
    Copy-Item -LiteralPath $compressed -Destination $destination -Force
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $destination).Hash -ne $hash) { throw '7z copy verification failed.' }
    Set-Content -LiteralPath ($destination+'.sha256') -Value ($hash+'  '+[IO.Path]::GetFileName($destination)) -Encoding Ascii
    $size=[math]::Round((Get-Item -LiteralPath $destination).Length / 1MB,2)
    Write-Output "Compact archive: $destination ($size MiB). Verified $count files against the ZIP."
} finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue }
}
