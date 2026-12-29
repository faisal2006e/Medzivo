#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Backs up the live Medzivo: every database, and its pictures and documents.

.DESCRIPTION
    Writes nightly-<date>.dump and nightly-<date>-files.zip to <DataPath>\backups. With many clinics there is also a
    nightly-<date>.<database>.dump for the platform and for each other clinic. It reads every
    copy back, and only then removes nightly backups older than -KeepDays. Nothing else in that folder is ever removed.
    What happened is added to <DataPath>\logs\backup.log. People can go on working meanwhile.

    -Install copies this script to <DataPath>\bin and schedules it every day at 2 am in Pakistan (21:00 UTC).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File infra\iis\Backup-MediCore.ps1 -Install
#>
[CmdletBinding()]
param(
    [switch] $Install,
    [string] $DataPath = 'C:\MediCore',
    [string] $PgBin = 'C:\Program Files\PostgreSQL\17\bin',
    [int] $PgPort = 5545,
    [ValidatePattern('^[a-z0-9_]+$')] [string] $Database = 'medicore',
    [ValidateRange(1, 3650)] [int] $KeepDays = 30
)
$ErrorActionPreference = 'Stop'

if ($Install) {
    # Its own copy, in a folder only administrators can write to: the task runs with full rights.
    $bin = Join-Path $DataPath 'bin'
    New-Item -ItemType Directory -Force $bin | Out-Null
    $own = Join-Path $bin 'Backup-MediCore.ps1'
    Copy-Item $PSCommandPath $own -Force
    $action = New-ScheduledTaskAction -Execute "$env:windir\System32\WindowsPowerShell\v1.0\powershell.exe" `
        -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$own`" -KeepDays $KeepDays"
    $trigger = New-ScheduledTaskTrigger -Daily -At '21:00'
    # UTC, whatever this server's own time zone does in summer. Pakistan has no summer time.
    $trigger.StartBoundary = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'21:00:00'Z'")
    $options = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 3) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10)
    Register-ScheduledTask -TaskName 'Medzivo nightly backup' -Description "Backs up the live Medzivo to $DataPath\backups and keeps $KeepDays days." `
        -Action $action -Trigger $trigger -Settings $options -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
    Write-Output 'Scheduled every day at 2 am in Pakistan.'
    return
}

$folder = Join-Path $DataPath 'backups'
$log = Join-Path $DataPath 'logs\backup.log'
function Write-Log([string] $text) { Add-Content $log ('{0:yyyy-MM-dd HH:mm:ss} UTC  {1}' -f (Get-Date).ToUniversalTime(), $text) -Encoding utf8 }
function Invoke-Tool([string] $tool, [string[]] $arguments) {
    # In Windows PowerShell a warning on stderr is not a failure: the exit code says.
    $ErrorActionPreference = 'Continue'
    $said = & (Join-Path $PgBin $tool) @arguments 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE) { throw "$tool stopped with code ${LASTEXITCODE}: $(($said | Select-Object -Last 3) -join ' ')" }
    $said
}

$name = 'nightly-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$dumps = @()
$zip = Join-Path $folder "$name-files.zip"
try {
    $secrets = Get-Content -Raw (Join-Path $DataPath 'secrets.json') | ConvertFrom-Json
    $env:PGPASSWORD = $secrets.DatabasePassword
    try {
        # Every database there is now: a clinic that signed up today is in tonight's backup.
        $all = @(Invoke-Tool 'psql.exe' @('-w', '-X', '-q', '-At', '-h', 'localhost', '-p', "$PgPort", '-U', 'medicore', '-d', $Database, '-c', "select datname from pg_database where not datistemplate and datname <> 'postgres' order by 1"))
        if ($all -notcontains $Database) { throw "There is no database $Database." }
        foreach ($one in $all) {
            $dump = Join-Path $folder $(if ($one -eq $Database) { "$name.dump" } else { "$name.$one.dump" })
            $dumps += $dump
            Invoke-Tool 'pg_dump.exe' @('-w', '-h', 'localhost', '-p', "$PgPort", '-U', 'medicore', '-Fc', '-f', "$dump.part", $one) | Out-Null
        }
    }
    finally { Remove-Item Env:\PGPASSWORD }

    # Read every row back before it counts.
    foreach ($dump in $dumps) {
        if (-not (@(Invoke-Tool 'pg_restore.exe' @('--list', "$dump.part")) -match ' TABLE DATA ')) { throw "$(Split-Path $dump -Leaf) holds no data." }
        Invoke-Tool 'pg_restore.exe' @('--file', 'NUL', "$dump.part") | Out-Null
    }

    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $count = 0
    $archive = [IO.Compression.ZipFile]::Open("$zip.part", 'Create')
    try {
        foreach ($part in 'media', 'private') {
            $root = Join-Path $DataPath $part
            foreach ($file in Get-ChildItem $root -Recurse -File) {
                $entry = $part + '/' + $file.FullName.Substring($root.Length + 1).Replace('\', '/')
                [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $entry, 'Fastest') | Out-Null
                $count++
            }
        }
    }
    finally { $archive.Dispose() }
    foreach ($dump in $dumps) { Move-Item "$dump.part" $dump }
    Move-Item "$zip.part" $zip

    # Only now, with a good backup in hand, the old ones; and only this script's own.
    $old = @(Get-ChildItem $folder -File | Where-Object { $_.Name -match '^nightly-\d{8}-\d{6}((\.\w+)?\.dump|-files\.zip)$' -and $_.LastWriteTimeUtc -lt (Get-Date).ToUniversalTime().AddDays(-$KeepDays) })
    $old | Remove-Item
    Write-Log ("OK  {0}: {5} database(s) {1:n0} KB, {2} files {3:n0} KB, {4} old removed" -f $name, ((Get-Item $dumps | Measure-Object Length -Sum).Sum / 1KB), $count, ((Get-Item $zip).Length / 1KB), $old.Count, $dumps.Count)
}
catch {
    Remove-Item @(@($dumps) + $zip | ForEach-Object { "$_.part" }) -ErrorAction SilentlyContinue
    Write-Log "FAILED  ${name}: $($_.Exception.Message)"
    exit 1
}
