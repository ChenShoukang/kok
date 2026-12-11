param(
    [string[]]$Suites,
    [string]$LargeMediaFile,
    [string]$RealFilesFolder,
    [string]$Executable,
    [string]$AuditDirectory
)
$ErrorActionPreference='Stop'
& (Join-Path $PSScriptRoot 'test-electron.ps1') @PSBoundParameters
