# Generated beside the portable ZIP by package.ps1. No elevation, download or automatic launch.
param()
$ErrorActionPreference = 'Stop'
$version = '@@VERSION@@'
$expected = '@@SHA256@@'
if ($expected -notmatch '^[a-f0-9]{64}$' -or $version -notmatch '^\d+\.\d+\.\d+$') {
    throw 'Use the installer generated next to the release ZIP.'
}
if (-not [Environment]::Is64BitOperatingSystem) { throw 'kok requires 64-bit Windows.' }
$archive = Join-Path $PSScriptRoot "kok-$version-win-x64.zip"
$base = [Environment]::GetFolderPath('LocalApplicationData')
$build = $version + '-' + $expected.Substring(0,12)
$destination = Join-Path $base "Programs\kok\$build"
$data = Join-Path $base 'kok\Library'
$programs = [Environment]::GetFolderPath('Programs')
$shortcut = Join-Path $programs "kok $build.lnk"
if (Test-Path -LiteralPath $shortcut) { throw "Already installed. Open $shortcut" }
Add-Type -AssemblyName System.IO.Compression.FileSystem
# Hold a read lock from hash verification through extraction. Never merge into an old tree.
$stage = Join-Path (Split-Path -Parent $destination) ('stage-' + [guid]::NewGuid().ToString('N'))
$created = $false
$stream = [IO.File]::OpenRead($archive)
try {
    $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
    if ($hash -ine $expected) { throw 'This ZIP does not match the installer. Download both from the same release.' }
    if (Test-Path -LiteralPath $destination) { throw "Install directory already exists. Check $destination" }
    New-Item -ItemType Directory -Path $stage -ErrorAction Stop | Out-Null
    $created = $true
    [IO.Compression.ZipFile]::ExtractToDirectory($archive,$stage)
    foreach ($file in 'kok\kok.exe','kok\resources\kok\kok-agent.exe','kok\resources\app\package.json') {
        if (!(Test-Path -LiteralPath (Join-Path $stage $file) -PathType Leaf)) { throw "Missing package file: $file" }
    }
    [IO.Directory]::Move($stage,$destination)
    $created = $false
} finally {
    $stream.Dispose()
    if ($created -and (Test-Path -LiteralPath $stage)) {
        $item = Get-Item -LiteralPath $stage -Force
        if ($item.FullName -eq $stage -and $item.Parent.FullName -eq (Split-Path -Parent $destination) -and
            $item.Name -match '^stage-[a-f0-9]{32}$' -and !($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
            !(Get-ChildItem -LiteralPath $stage -Recurse -Force -Attributes ReparsePoint)) {
            Remove-Item -LiteralPath $item.FullName -Recurse -Force
        }
    }
}
$folder = Join-Path $destination 'kok'
$exe = Join-Path $folder 'kok.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'The package is missing kok.exe.' }
[IO.Directory]::CreateDirectory($data) | Out-Null
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($shortcut)
$link.TargetPath = $exe
$link.WorkingDirectory = $folder
$link.Arguments = '--data-dir "' + $data + '"'
$link.IconLocation = $exe + ',0'
$link.Save()
Write-Output "Start menu: kok $build"
Write-Output "Library: $data"
Write-Output "To uninstall this build, remove $shortcut and $destination. Keep your library."
