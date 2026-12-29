<#
.SYNOPSIS
    Restores a MediCore backup: a .dump file from the admin portal (Backups > Download), or one the
    server keeps in its backup folder.

.DESCRIPTION
    By default it restores into a NEW database beside the live one and changes nothing live. Use it
    once a month to prove that a backup restores:

      .\restore-backup.ps1 -File D:\2027-01-05-0100Z-demo.dump

    To put a backup in place of a live database, after a disaster:

      .\restore-backup.ps1 -File D:\2027-01-05-0100Z-demo.dump -ReplaceLive -Database MediCore_Clinic_demo

    That asks you to type RESTORE, keeps the live database as <name>_before_restore_<time>, and puts
    it back if the restore fails. Everything recorded after the backup was taken is lost from the
    live system. Other databases are not touched.

    A clinic's pictures and documents are in the -files.zip beside its .dump. To restore them too:

      -FilesArchive D:\...-demo-files.zip -Clinic demo -MediaRoot D:\medicore\media -PrivateRoot D:\medicore\private

    With -ReplaceLive the clinic's present folders are kept as <code>_before_restore_<time>. Without
    it, the two roots must be somewhere the clinic has no files yet.

    Stop MediCore first when replacing a live database: with -AppPool this script stops that one IIS
    application pool and starts it again. Migrations newer than the backup are applied at that start.

    It asks for the password of the PostgreSQL user, for this run only, or uses PGPASSWORD if set.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $File,
    # The live database to replace, or the name for the copy.
    [ValidatePattern('^[A-Za-z0-9_-]{1,63}$')] [string] $Database,
    [switch] $ReplaceLive,
    [string] $FilesArchive,
    [ValidatePattern('^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$')] [string] $Clinic,
    [string] $MediaRoot,
    [string] $PrivateRoot,
    # MediCore's own IIS application pool; leave out where MediCore is stopped by hand.
    [string] $AppPool,
    [string] $PgHost = 'localhost',
    [int] $Port = 5432,
    # The user MediCore signs in with, so that it owns what is restored. It must be allowed to create databases.
    [string] $User = 'medicore',
    [string] $PgBin = 'C:\Program Files\PostgreSQL\17\bin'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$psql = Join-Path $PgBin 'psql.exe'
$pgRestore = Join-Path $PgBin 'pg_restore.exe'
foreach ($tool in $psql, $pgRestore) { if (-not (Test-Path -LiteralPath $tool)) { throw "No PostgreSQL tools at $PgBin. Say where they are with -PgBin." } }
if (-not (Test-Path -LiteralPath $File)) { throw "No file at $File." }
$File = (Resolve-Path -LiteralPath $File).ProviderPath
if ($ReplaceLive -and -not $Database) { throw 'Name the live database to replace with -Database.' }

# A backup that cannot be read is refused before anything is touched.
$listing = & $pgRestore --list $File
if ($LASTEXITCODE -ne 0) { throw "pg_restore cannot read $File as a backup. Nothing was changed." }
$tables = @($listing | Where-Object { $_ -match ' TABLE DATA ' }).Count
Write-Host "The backup holds data for $tables tables."

$folders = @()
if ($FilesArchive) {
    if (-not ($Clinic -and $MediaRoot -and $PrivateRoot)) { throw 'With -FilesArchive give -Clinic, -MediaRoot and -PrivateRoot too.' }
    if (-not (Test-Path -LiteralPath $FilesArchive)) { throw "No file at $FilesArchive." }
    $FilesArchive = (Resolve-Path -LiteralPath $FilesArchive).ProviderPath
    $folders = @(
        @{ Entry = 'media/'; Path = [IO.Path]::GetFullPath((Join-Path $MediaRoot $Clinic)) },
        @{ Entry = 'private/'; Path = [IO.Path]::GetFullPath((Join-Path $PrivateRoot $Clinic)) })
    if (-not $ReplaceLive) {
        foreach ($folder in $folders) { if (Test-Path -LiteralPath $folder.Path) { throw "$($folder.Path) already exists. Give roots with no files of this clinic. Nothing was changed." } }
    }

    # Read every entry to its end: a damaged archive is found out here, not half way.
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($FilesArchive)
    try {
        foreach ($entry in $zip.Entries) {
            $stream = $entry.Open()
            try { $stream.CopyTo([IO.Stream]::Null) } finally { $stream.Dispose() }
        }
        Write-Host "The files archive holds $($zip.Entries.Count) files."
    }
    finally { $zip.Dispose() }
}

$ownPassword = -not $env:PGPASSWORD
if ($ownPassword) {
    $secure = Read-Host "Password of the PostgreSQL user '$User'" -AsSecureString
    $env:PGPASSWORD = (New-Object Net.NetworkCredential('', $secure)).Password
}

# Through standard input: Windows PowerShell drops the double quotes of an argument, and a name
# with capitals in it would then be another database.
function Invoke-Sql([string] $database, [string] $query) {
    $answer = $query | & $psql -w -X -q -h $PgHost -p $Port -U $User -d $database -v ON_ERROR_STOP=1 -tA -f -
    if ($LASTEXITCODE -ne 0) { throw "PostgreSQL refused: $query" }
    "$answer".Trim()
}
function Test-Database([string] $name) { (Invoke-Sql 'postgres' "SELECT count(*) FROM pg_database WHERE datname = '$name';") -eq '1' }
function Stop-Connections([string] $name) {
    Invoke-Sql 'postgres' "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '$name' AND pid <> pg_backend_pid();" | Out-Null
}
function Restore-Into([string] $name) {
    Invoke-Sql 'postgres' "CREATE DATABASE `"$name`" ENCODING 'UTF8' TEMPLATE template0;" | Out-Null
    & $pgRestore -w -h $PgHost -p $Port -U $User -d $name --no-owner --no-privileges --exit-on-error $File
    if ($LASTEXITCODE -ne 0) { throw "pg_restore stopped with code $LASTEXITCODE while restoring into $name." }
}
function Expand-Files {
    $zip = [IO.Compression.ZipFile]::OpenRead($FilesArchive)
    try {
        foreach ($entry in $zip.Entries) {
            $folder = $folders | Where-Object { $entry.FullName.StartsWith($_.Entry, [StringComparison]::Ordinal) } | Select-Object -First 1
            if (-not $folder) { throw "The archive holds something unexpected: $($entry.FullName)." }
            $target = [IO.Path]::GetFullPath((Join-Path $folder.Path $entry.FullName.Substring($folder.Entry.Length)))
            if (-not $target.StartsWith($folder.Path + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "The archive points outside its folder: $($entry.FullName)." }
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target)
        }
    }
    finally { $zip.Dispose() }
}
function Set-Pool([string] $verb) {
    if (-not $AppPool) { return }
    & "$env:windir\System32\inetsrv\appcmd.exe" $verb apppool "/apppool.name:$AppPool" | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Warning "IIS could not $verb the application pool '$AppPool'. Check it by hand." }
}
function Show-Counts([string] $name) {
    $isClinic = Invoke-Sql $name "SELECT to_regclass('`"Patients`"') IS NOT NULL;"
    if ($isClinic -eq 't') {
        Write-Host ('It holds {0} patients and {1} consultations.' -f (Invoke-Sql $name 'SELECT count(*) FROM "Patients";'), (Invoke-Sql $name 'SELECT count(*) FROM "Encounters";'))
    }
}

try {
    if (-not $ReplaceLive) {
        $target = if ($Database) { $Database } else { "medicore_restore_$stamp" }
        if (Test-Database $target) { throw "A database named $target already exists. Nothing was changed." }
        Restore-Into $target
        if ($FilesArchive) { Expand-Files }
        Write-Host "`nRestored into '$target'. Nothing live was changed."
        Show-Counts $target
        Write-Host "When you are done with it: DROP DATABASE `"$target`";"
        return
    }

    if (-not (Test-Database $Database)) { throw "There is no database named $Database on port $Port. To restore into a new one, leave out -ReplaceLive." }
    $suffix = "_before_restore_$stamp"
    $kept = $Database.Substring(0, [Math]::Min($Database.Length, 63 - $suffix.Length)) + $suffix
    Write-Host "`nThis replaces the live database '$Database' with the backup. The live one is kept as '$kept'."
    if ((Read-Host 'Type RESTORE to go on') -cne 'RESTORE') { Write-Host 'Nothing was changed.'; return }

    Set-Pool 'stop'
    $renamed = $false
    $moved = @()
    try {
        Stop-Connections $Database
        Invoke-Sql 'postgres' "ALTER DATABASE `"$Database`" RENAME TO `"$kept`";" | Out-Null
        $renamed = $true
        Restore-Into $Database
        foreach ($folder in $folders) {
            if (Test-Path -LiteralPath $folder.Path) {
                Move-Item -LiteralPath $folder.Path -Destination ($folder.Path + $suffix)
            }
            $moved += $folder.Path
        }
        if ($FilesArchive) { Expand-Files }
    }
    catch {
        # Back as it was: what was half restored goes, what was kept returns.
        $why = $_.Exception.Message
        foreach ($path in $moved) {
            if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
            if (Test-Path -LiteralPath ($path + $suffix)) { Move-Item -LiteralPath ($path + $suffix) -Destination $path }
        }
        if ($renamed) {
            Stop-Connections $Database
            Invoke-Sql 'postgres' "DROP DATABASE IF EXISTS `"$Database`";" | Out-Null
            Invoke-Sql 'postgres' "ALTER DATABASE `"$kept`" RENAME TO `"$Database`";" | Out-Null
        }
        throw "The restore failed and everything was put back as it was. $why"
    }
    finally { Set-Pool 'start' }

    Write-Host "`nRestored: '$Database' is the backup now."
    Show-Counts $Database
    Write-Host "What it replaced is kept. Once you are sure: DROP DATABASE `"$kept`";"
    foreach ($path in $moved) { if (Test-Path -LiteralPath ($path + $suffix)) { Write-Host "and delete $path$suffix" } }
}
finally { if ($ownPassword) { $env:PGPASSWORD = $null } }
