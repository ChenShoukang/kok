# Run only on the private extraction created by test-package.ps1.
param([Parameter(Mandatory=$true)][string]$PackageRoot, [Parameter(Mandatory=$true)][string]$Workspace)
$ErrorActionPreference='Stop'
$bridge=Join-Path $PackageRoot 'resources\kok\kok-agent.exe'
$exe=Join-Path $PackageRoot 'kok.exe'
$hash=[Security.Cryptography.SHA256]::Create()
try {$key=[BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($PackageRoot.ToUpperInvariant()))).Replace('-','')}
finally {$hash.Dispose()}
$journal=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "kok\sandbox\$key.acl"
if(Test-Path -LiteralPath $journal){throw 'Unexpected pre-existing runtime journal for fresh extraction.'}
function Read-RuntimePermissions {
    foreach($asset in 'kok.exe','icudtl.dat','snapshot_blob.bin','v8_context_snapshot.bin'){
        $sddl=(Get-Acl -LiteralPath (Join-Path $PackageRoot $asset)).Sddl
        [regex]::Replace($sddl,'(D:[A-Za-z]*)(?=\()',{param($m) $m.Value.Replace('AI','').Replace('AR','')})
    }
}
# Match the native bridge: no libuv kill-on-close job between owner and guard.
$ownerCode=@'
const {spawn}=require('node:child_process');
const guard=spawn(process.argv[1],['--sandbox-runtime'],{detached:true,windowsHide:true,stdio:['pipe','pipe','inherit']});
guard.stdout.once('data',buf=>{if(buf.toString().trim()==='ready')console.log(guard.pid)});
guard.on('exit',code=>process.exit(code||0));
'@
$owned=@()
function Start-RuntimeOwner {
    $start=New-Object Diagnostics.ProcessStartInfo
    $start.FileName=(Get-Command node.exe).Source
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$true
    $start.RedirectStandardOutput=$true
    $start.Arguments='-e "' + $ownerCode.Replace([Environment]::NewLine,' ').Replace("`n",' ') + '" "' + $bridge + '"'
    $owner=[Diagnostics.Process]::Start($start)
    try {
        $line=$owner.StandardOutput.ReadLineAsync()
        if(!$line.Wait(20000) -or !$line.Result){throw 'Sandbox runtime guard did not become ready.'}
        $guard=[Diagnostics.Process]::GetProcessById([int]$line.Result)
        $null=$guard.Handle
        return @{owner=$owner;guard=$guard}
    } catch {if(!$owner.HasExited){$owner.Kill()};throw}
}
function Stop-RuntimeOwner($pair) {
    if(!$pair.owner.HasExited){$pair.owner.Kill();$null=$pair.owner.WaitForExit(5000)}
    if(!$pair.guard.WaitForExit(15000) -or $pair.guard.ExitCode -ne 0){throw "Runtime guard $($pair.guard.Id) failed to release its lease. Exit $($pair.guard.ExitCode)"}
}
$before=@(Read-RuntimePermissions)
try {
    $owned+=Start-RuntimeOwner
    $during=@(Read-RuntimePermissions)
    $owned+=Start-RuntimeOwner
    Stop-RuntimeOwner $owned[0]
    if($owned[1].guard.HasExited -or !(Test-Path -LiteralPath $journal) -or (Compare-Object $during @(Read-RuntimePermissions) -SyncWindow 0)){throw 'First owner revoked shared access.'}
    # Actually launch the installed host in AppContainer after another owner has died.
    $spec=Join-Path $env:TEMP ('kok-sandbox-'+[guid]::NewGuid().ToString('N')+'.json')
    $nodeMode=$env:ELECTRON_RUN_AS_NODE
    try {
        @{exe=$exe;cwd=$Workspace;args=@('-e','console.log(24681)')}|ConvertTo-Json|Set-Content -LiteralPath $spec -Encoding UTF8
        $env:ELECTRON_RUN_AS_NODE='1'
        $answer=& $bridge --sandbox-exec $spec
        if($LASTEXITCODE -or $answer -ne '24681'){throw 'Surviving AppContainer could not execute.'}
    } finally {$env:ELECTRON_RUN_AS_NODE=$nodeMode}
    Stop-RuntimeOwner $owned[1]
    if((Test-Path -LiteralPath $journal) -or (Compare-Object $before @(Read-RuntimePermissions) -SyncWindow 0)){throw 'Final owner did not restore ACLs.'}
    # Simulate losing the guard too. The caller must relaunch the real desktop and verify recovery.
    $owned+=Start-RuntimeOwner
    $owned[2].guard.Kill()
    if(!$owned[2].guard.WaitForExit(5000) -or !(Test-Path -LiteralPath $journal)){throw 'Missing interrupted recovery record.'}
    Write-Output $journal
} finally {
    foreach($pair in $owned){
        if(!$pair.owner.HasExited){$pair.owner.Kill()}
        $pair.owner.Dispose()
        $pair.guard.Dispose()
    }
}
