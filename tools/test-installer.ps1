param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$zip=(Resolve-Path -LiteralPath $Archive).Path
$hash=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
$installer=Join-Path (Split-Path $zip) "kok-$version-install.ps1"
$template=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'install-current-user.ps1') -Raw -Encoding UTF8
$expected=$template.Replace('@@VERSION@@',$version).Replace('@@SHA256@@',$hash)
if ((Get-Content -LiteralPath $installer -Raw).TrimEnd() -cne $expected.TrimEnd()) { throw 'Installer and ZIP do not match the source template.' }

# Exercise the generated installer with both Windows known folders redirected to a fresh test tree.
# Never execute the downloaded script or write shortcuts to the real Start menu.
$sandbox=Join-Path $root ('.tmp\install-'+[guid]::NewGuid().ToString('N'))
$local=Join-Path $sandbox ('Local App Data [1] ' + [char]0x4e2d + [char]0x6587)
$menu=Join-Path $sandbox 'Start Menu'
New-Item -ItemType Directory -Path $local,$menu | Out-Null
$script=$expected.Replace("[Environment]::GetFolderPath('LocalApplicationData')",'$local').Replace("[Environment]::GetFolderPath('Programs')",'$menu')
if ($script.Contains('GetFolderPath') -or !$script.Contains('$base = $local') -or !$script.Contains('$programs = $menu')) { throw 'Installer isolation incomplete.' }
$script=$script.Replace('Join-Path $PSScriptRoot "kok-$version-win-x64.zip"','$zip')
if ($script.Contains('$PSScriptRoot')) { throw 'Unexpected archive location.' }
# Interrupt a real extraction immediately before the atomic rename. Retrying must succeed.
$failure=$script.Replace('[IO.Directory]::Move($stage,$destination)',"throw 'fixture interruption'")
if ($failure -eq $script) {throw 'Installer staging test was not inserted.'}
try { & ([scriptblock]::Create($failure)) | Out-Null; throw 'Interrupted extraction succeeded.' }
catch { if ($_.Exception.Message -ne 'fixture interruption') {throw} }
if (Get-ChildItem -LiteralPath (Join-Path $local 'Programs\kok') -Force) {throw 'Interrupted installation left a partial build.'}
$run=[scriptblock]::Create($script)
& $run | Out-Null
$build=$version+'-'+$hash.Substring(0,12)
$folder=Join-Path $local "Programs\kok\$build\kok"
$shortcut=Join-Path $menu "kok $build.lnk"
$library=Join-Path $local 'kok\Library'
$link=(New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if ($link.TargetPath -ne (Join-Path $folder 'kok.exe') -or $link.WorkingDirectory -ne $folder -or
    $link.Arguments -ne ('--data-dir "'+$library+'"') -or !(Test-Path -LiteralPath $library -PathType Container)) { throw 'Incorrect shortcut or library path.' }
try { & $run | Out-Null; throw 'Repeated installation was accepted.' }
catch { if (!$_.Exception.Message.StartsWith('Already installed.')) { throw } }
Write-Output "Isolated installer and repeat-install checks passed: $sandbox"
