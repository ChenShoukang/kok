# Produce an optional, byte-for-byte equivalent portable archive from the audited staging directory.
# The regular ZIP and its installer remain independent of the build machine's libarchive support.
param(
    [Parameter(Mandatory=$true)][string]$PackageDirectory,
    [Parameter(Mandatory=$true)][string]$Archive
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source=(Resolve-Path -LiteralPath $PackageDirectory).Path
$zipPath=(Resolve-Path -LiteralPath $Archive).Path
$tar=Join-Path $env:SystemRoot 'System32\tar.exe'
if (!(Test-Path -LiteralPath $tar) -or [IO.Path]::GetFileName($source) -ne 'kok') {
    throw 'A Windows bsdtar build with 7zip/LZMA2 support and a staged kok directory are required.'
}
$destination=[IO.Path]::ChangeExtension($zipPath,'.7z')
$root=Split-Path -Parent $source
$temporary=Join-Path $root ('compact-'+[guid]::NewGuid().ToString('N'))
$compressed=Join-Path $temporary 'portable.7z'
$unpacked=Join-Path $temporary 'check'
New-Item -ItemType Directory -Path $unpacked -ErrorAction Stop | Out-Null
& $tar --format 7zip --options '7zip:compression=lzma2,7zip:compression-level=6' -cf $compressed -C $root kok
if ($LASTEXITCODE -ne 0) { throw 'Optional 7z compression failed. The ZIP is still available.' }
& $tar -xf $compressed -C $unpacked
if ($LASTEXITCODE -ne 0) { throw 'The new 7z archive could not be extracted.' }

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
