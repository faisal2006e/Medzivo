#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Puts a release of Medzivo on this server's IIS: the first time, and each update after it.

.DESCRIPTION
    Medzivo has a site and an application pool of its own; no other site is touched and IIS is not restarted.
    IIS's configuration is backed up first, and so is every Medzivo database. Passwords and the signing key are read
    from <DataPath>\secrets.json, which administrators alone can open.

    One clinic, or many: an update keeps whichever the site has now.

    -ManyClinics changes one clinic into many. <Domain> becomes the public website, admin.<Domain> the admin portal,
    app.<Domain> the clinic finder, and every clinic has <code>.<Domain>. The clinic there is now keeps its database and
    becomes <ClinicCode>.<Domain>; its files are copied to a folder of its own. It needs the certificate for *.<Domain>
    (Get-MediCoreWildcardCertificate.ps1). The portal's first password is written to <DataPath>\portal-owner.txt.

    -OneClinic goes back: <Domain> is again the clinic whose database is <Database>. Other clinics' databases are kept.

    Everything that can be checked is checked before anything changes. If a later step fails, the version, settings and
    addresses from before are put back. Databases are not put back: their copies are in <DataPath>\backups.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File infra\iis\Deploy-MediCore.ps1 -Domain medzivo.net

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File infra\iis\Deploy-MediCore.ps1 -Domain medzivo.net -ManyClinics -ClinicCode nsic -ClinicName "Nawaz Sharif Institute of Cardiology" -OwnerEmail you@example.com
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [ValidatePattern('^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$')] [string] $Domain,
    # A release already built; empty builds one.
    [string] $Release,
    [switch] $ManyClinics,
    [ValidatePattern('^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$')] [string] $ClinicCode,
    [string] $ClinicName,
    [string] $OwnerEmail,
    [string] $OwnerName = 'Medzivo owner',
    [switch] $OneClinic,
    [ValidatePattern('^[A-Za-z0-9_-]+$')] [string] $SiteName = 'MediCore',
    [ValidatePattern('^[A-Za-z0-9_-]+$')] [string] $AppPool = 'medicore',
    [string] $DeployRoot = 'C:\inetpub\medicore',
    [string] $DataPath = 'C:\MediCore',
    [string] $PgBin = 'C:\Program Files\PostgreSQL\17\bin',
    [int] $PgPort = 5545,
    [ValidatePattern('^[a-z0-9_]+$')] [string] $Database = 'medicore',
    [ValidatePattern('^[a-z0-9_]+$')] [string] $PlatformDatabase = 'medicore_platform',
    # This computer's own way in, for checks.
    [int] $LocalPort = 8095
)
$ErrorActionPreference = 'Stop'
$appcmd = Join-Path $env:windir 'System32\inetsrv\appcmd.exe'
$psql = Join-Path $PgBin 'psql.exe'
$account = "IIS AppPool\$AppPool"
$secrets = Get-Content -Raw (Join-Path $DataPath 'secrets.json') | ConvertFrom-Json
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$previous = Join-Path $DataPath 'previous'
Add-Type -Path (Join-Path $env:windir 'System32\inetsrv\Microsoft.Web.Administration.dll')

function Get-Manager { New-Object Microsoft.Web.Administration.ServerManager }

function Invoke-Sql([string] $sql, [string] $on = 'postgres', [switch] $AsPostgres) {
    # The statement goes in on stdin and the password in the environment: neither is on a command line.
    $user, $env:PGPASSWORD = if ($AsPostgres) { 'postgres', $secrets.PostgresPassword } else { 'medicore', $secrets.DatabasePassword }
    try {
        $rows = $sql | & $psql -w -h localhost -p $PgPort -U $user -d $on -X -q -At -v ON_ERROR_STOP=1 -f -
        if ($LASTEXITCODE) { throw "The database on port $PgPort refused a statement." }
        $rows
    }
    finally { Remove-Item Env:\PGPASSWORD }
}

function Copy-Missing([string] $from, [string] $to, [string[]] $except = @()) {
    if (-not (Test-Path $from)) { return }
    $options = @($from, $to, '/S', '/XC', '/XN', '/XO', '/R:3', '/W:2', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
    if ($except) { $options += '/XD'; $options += $except }
    & robocopy.exe @options | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "$from could not be copied (robocopy $LASTEXITCODE)." }
}

function Set-Pool($settings) {
    $manager = Get-Manager
    $pool = $manager.ApplicationPools[$AppPool]
    if (-not $pool) { $pool = $manager.ApplicationPools.Add($AppPool) }
    # Its own account, always running, not recycled in the middle of a clinic.
    $pool.ManagedRuntimeVersion = ''
    $pool.AutoStart = $true
    $pool.StartMode = 'AlwaysRunning'
    $pool.ProcessModel.IdleTimeout = [TimeSpan]::Zero
    $pool.Recycling.PeriodicRestart.Time = [TimeSpan]::Zero
    $variables = $pool.GetCollection('environmentVariables')
    $variables.Clear()
    foreach ($name in $settings.Keys) {
        $one = $variables.CreateElement('add'); $one['name'] = [string] $name; $one['value'] = [string] $settings[$name]
        [void] $variables.Add($one)
    }
    $manager.CommitChanges()
}

function Wait-Ready([int] $seconds) {
    $until = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $until) {
        try { if ((Invoke-WebRequest "http://127.0.0.1:$LocalPort/health/ready" -UseBasicParsing -TimeoutSec 10).Content -eq 'Healthy') { return $true } } catch { }
        Start-Sleep -Seconds 1
    }
    $false
}

# -- What there is now ---------------------------------------------------------
$manager = Get-Manager
$site = $manager.Sites[$SiteName]
$pool = $manager.ApplicationPools[$AppPool]
$before = [ordered]@{}
if ($pool) { foreach ($one in $pool.GetCollection('environmentVariables')) { $before[[string] $one['name']] = [string] $one['value'] } }
$wasMany = $before['Platform__Mode'] -eq 'Multi'
if ($ManyClinics -and $OneClinic) { throw 'Choose -ManyClinics or -OneClinic, not both. Nothing was changed.' }
$many = ($ManyClinics -or $wasMany) -and -not $OneClinic
$changing = $many -and -not $wasMany
$addresses = if ($many) { $Domain, "www.$Domain", "*.$Domain" } else { $Domain, "www.$Domain" }

# -- Checks, before anything changes -------------------------------------------
if (-not (Test-Path (Join-Path $PSScriptRoot 'web.config'))) { throw 'web.config is not next to this script. Nothing was changed.' }
foreach ($other in $manager.Sites) {
    if ($other.Name -eq $SiteName) { continue }
    foreach ($binding in $other.Bindings) {
        if ($binding.Protocol -notin 'http', 'https') { continue }
        $name = ([string] $binding.Host).ToLowerInvariant()
        if ($name -and ($addresses -contains $name -or ($many -and $name.EndsWith(".$Domain")))) { throw "IIS site '$($other.Name)' answers on $name. Nothing was changed." }
        if (-not $site -and ($binding.BindingInformation -split ':')[-2] -eq "$LocalPort") { throw "IIS site '$($other.Name)' uses port $LocalPort. Nothing was changed." }
    }
}
$databases = @(Invoke-Sql 'select datname from pg_database where not datistemplate')
if ($databases -notcontains $Database) { throw "There is no database $Database on port $PgPort. Nothing was changed." }
$hasOwner = $false
$clinics = @()
if ($databases -contains $PlatformDatabase) {
    if (Invoke-Sql "select to_regclass('platform.""Clinics""')" $PlatformDatabase) {
        $hasOwner = [int] (Invoke-Sql 'select count(*) from platform."Users"' $PlatformDatabase) -gt 0
        $clinics = @(Invoke-Sql 'select "Code" || ''|'' || "DatabaseName" from platform."Clinics"' $PlatformDatabase | ForEach-Object { $code, $name = $_ -split '\|', 2; [pscustomobject]@{ Code = $code; Database = $name } })
    }
}
$own = $clinics | Where-Object { $_.Database -eq $Database } | Select-Object -First 1
$certificate = $null
if ($many) {
    $certificate = Get-ChildItem Cert:\LocalMachine\My | Where-Object {
        $names = @($_.DnsNameList | ForEach-Object { $_.Unicode })
        $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date).AddDays(1) -and ($names -contains $Domain) -and ($names -contains "*.$Domain")
    } | Sort-Object NotAfter -Descending | Select-Object -First 1
    if (-not $certificate) { throw "There is no certificate here for $Domain and *.$Domain. Get it first with Get-MediCoreWildcardCertificate.ps1. Nothing was changed." }
}
if ($changing) {
    if (-not $own -and (-not $ClinicCode -or -not $ClinicName)) { throw 'Give -ClinicCode and -ClinicName: the address and name of the clinic there is now. Nothing was changed.' }
    if ($own) { $ClinicCode = $own.Code }
    if (-not $hasOwner -and $OwnerEmail -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { throw 'Give -OwnerEmail: the first person to sign in to the admin portal. Nothing was changed.' }
}
elseif ($ClinicCode -or $OwnerEmail) { throw '-ClinicCode and -OwnerEmail are for the first time with -ManyClinics. Nothing was changed.' }

if (-not $Release) {
    $Release = Join-Path $env:TEMP "medicore-$stamp"
    & dotnet publish (Join-Path $PSScriptRoot '..\..\backend\src\MediCore.Api') -c Release -p:BuildSpa=true -o $Release
    if ($LASTEXITCODE) { throw 'The release did not build. Nothing was changed.' }
    Remove-Item (Join-Path $Release 'appsettings.Development.json') -ErrorAction SilentlyContinue
}
$Release = (Resolve-Path $Release).Path
foreach ($file in 'wwwroot\index.html', 'MediCore.Api.exe') { if (-not (Test-Path (Join-Path $Release $file))) { throw "$Release has no $file. Nothing was changed." } }

# -- Copies of what there is now -----------------------------------------------
& $appcmd add backup "$AppPool-$stamp" | Out-Null
if ($LASTEXITCODE) { throw 'IIS''s configuration could not be backed up. Nothing was changed.' }
$backups = Join-Path $DataPath 'backups'
$env:PGPASSWORD = $secrets.DatabasePassword
try {
    foreach ($name in @($Database) + @($databases | Where-Object { $_ -eq $PlatformDatabase -or $clinics.Database -contains $_ }) | Select-Object -Unique) {
        & (Join-Path $PgBin 'pg_dump.exe') -w -h localhost -p $PgPort -U medicore -Fc -f (Join-Path $backups "before-$stamp.$name.dump") $name
        if ($LASTEXITCODE) { throw "The database $name could not be backed up. Nothing was changed." }
    }
}
finally { Remove-Item Env:\PGPASSWORD }
$hadFiles = Test-Path (Join-Path $DeployRoot 'MediCore.Api.exe')
if ($hadFiles) {
    & robocopy.exe $DeployRoot $previous /MIR /R:3 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw 'The version there is now could not be kept. Nothing was changed.' }
    & icacls.exe $previous /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
}
$bindingsBefore = @()
if ($site) { $bindingsBefore = @($site.Bindings | ForEach-Object { [pscustomobject]@{ Protocol = $_.Protocol; Information = $_.BindingInformation; Hash = $_.CertificateHash } }) }

$settings = [ordered]@{
    'ASPNETCORE_ENVIRONMENT'          = 'Production'
    'AllowedHosts'                    = "$Domain;www.$Domain;localhost;127.0.0.1"
    'ConnectionStrings__Default'      = "Host=localhost;Port=$PgPort;Database=$Database;Username=medicore;Password=$($secrets.DatabasePassword)"
    'Jwt__SigningKey'                 = $secrets.SigningKey
    'Storage__Root'                   = Join-Path $DataPath 'media'
    'Storage__PrivateRoot'            = Join-Path $DataPath 'private'
    'Backups__Folder'                 = $backups
    'Backups__PgBin'                  = $PgBin
    'Serilog__WriteTo__1__Args__path' = Join-Path $DataPath 'logs\medicore-.log'
}
if ($many) {
    $settings['AllowedHosts'] = "$Domain;*.$Domain;localhost;127.0.0.1"
    $settings['Platform__Mode'] = 'Multi'
    $settings['Platform__BaseDomain'] = $Domain
    $settings['ConnectionStrings__Platform'] = "Host=localhost;Port=$PgPort;Database=$PlatformDatabase;Username=medicore;Password=$($secrets.DatabasePassword)"
    # The portal's own backups are made in a folder of their own: the site cannot reach the nightly ones.
    $settings['Backups__Folder'] = Join-Path $DataPath 'portal-backups'
}
# Set by hand on the pool (a proxy in front, or the authenticator switched on): kept.
foreach ($name in @($before.Keys | Where-Object { $_ -like 'ForwardedHeaders__*' -or $_ -like 'Security__*' })) { $settings[$name] = $before[$name] }

$offline = Join-Path $DeployRoot 'app_offline.htm'
$started = Get-Date
try {
    # -- Offline: this application only ----------------------------------------
    New-Item -ItemType Directory -Force $DeployRoot | Out-Null
    Set-Content $offline '<!doctype html><title>Medzivo</title><p style="font:18px sans-serif;margin:3em">Medzivo is being updated. Try again in a minute.</p>' -Encoding utf8
    Start-Sleep -Seconds 4

    # -- The clinic's files: its own folder with many clinics, the top one with one. Copied, never moved.
    if ($changing) {
        foreach ($part in 'media', 'private') {
            $root = Join-Path $DataPath $part
            $folders = @(@($clinics.Code) + $ClinicCode | Where-Object { $_ } | Select-Object -Unique | ForEach-Object { Join-Path $root $_ })
            Copy-Missing $root (Join-Path $root $ClinicCode) $folders
        }
    }
    elseif ($wasMany -and -not $many -and $own) {
        foreach ($part in 'media', 'private') { Copy-Missing (Join-Path $DataPath "$part\$($own.Code)") (Join-Path $DataPath $part) }
    }

    # -- The databases, before the new version answers anybody --------------------
    if ($many) {
        # Each new clinic has a database of its own, which this account must be able to create.
        if ((Invoke-Sql "select rolcreatedb from pg_roles where rolname = 'medicore'") -ne 't') { Invoke-Sql 'alter role medicore createdb' -AsPostgres }
        $once = [ordered]@{}
        foreach ($name in $settings.Keys) { $once[$name] = $settings[$name] }
        if ($changing) {
            $once['Platform__Adopt__Database'] = $Database
            $once['Platform__Adopt__Code'] = $ClinicCode
            $once['Platform__Adopt__Name'] = $ClinicName
            if (-not $hasOwner) {
                $letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
                $random = New-Object byte[] 20
                $generator = [Security.Cryptography.RandomNumberGenerator]::Create(); $generator.GetBytes($random)
                $password = 'Mz7-' + (-join ($random | ForEach-Object { $letters[$_ % $letters.Length] }))
                $once['Platform__SeedAdmin__Email'] = $OwnerEmail
                $once['Platform__SeedAdmin__FullName'] = $OwnerName
                $once['Platform__SeedAdmin__Password'] = $password
                $ownerFile = Join-Path $DataPath 'portal-owner.txt'
                Set-Content $ownerFile '' -Encoding utf8
                & icacls.exe $ownerFile /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
                Set-Content $ownerFile "https://admin.$Domain`r`n$OwnerEmail`r`n$password`r`n`r`nThis password works once. Delete this file after the first sign-in." -Encoding utf8
            }
        }
        $kept = @{}
        foreach ($name in $once.Keys) { $kept[$name] = [Environment]::GetEnvironmentVariable($name); [Environment]::SetEnvironmentVariable($name, [string] $once[$name]) }
        try {
            $report = Join-Path $DataPath "logs\prepare-$stamp.txt"
            $process = Start-Process (Join-Path $Release 'MediCore.Api.exe') '--Database:InitializeOnly=true' -WorkingDirectory $Release -NoNewWindow -PassThru -RedirectStandardOutput $report -RedirectStandardError "$report.err"
            # Reading Handle now is what makes ExitCode known afterwards.
            $null = $process.Handle
            if (-not $process.WaitForExit(600000)) { $process.Kill(); throw "The databases were not ready after 10 minutes: see $report." }
            if ($process.ExitCode) { throw "The databases could not be prepared (code $($process.ExitCode)): see $report." }
        }
        finally { foreach ($name in $once.Keys) { [Environment]::SetEnvironmentVariable($name, $kept[$name]) } }
        # The first person exists from here on, whatever happens next.
    }

    # -- The pool, its folders and the files -----------------------------------
    Set-Pool $settings
    & icacls.exe $DataPath /grant "${account}:(X,RA)" | Out-Null
    $writable = @('media', 'private', 'logs')
    if ($many) { $writable += 'portal-backups' }
    foreach ($folder in $writable) {
        New-Item -ItemType Directory -Force (Join-Path $DataPath $folder) | Out-Null
        & icacls.exe (Join-Path $DataPath $folder) /grant "${account}:(OI)(CI)M" | Out-Null
        if ($LASTEXITCODE) { throw "$account could not be let into $folder." }
    }
    & icacls.exe $DeployRoot /grant "${account}:(OI)(CI)RX" | Out-Null
    & robocopy.exe $Release $DeployRoot /MIR /XF app_offline.htm web.config /R:10 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "The files could not be copied (robocopy $LASTEXITCODE)." }
    # Pages open now still ask for the parts of the version they came from: kept beside the new ones for 30 days.
    $parts = 'wwwroot\assets'
    if (Test-Path (Join-Path $previous $parts)) {
        & robocopy.exe (Join-Path $previous $parts) (Join-Path $DeployRoot $parts) /S /XC /XN /XO /MAXAGE:30 /R:3 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "The parts of the version before could not be kept (robocopy $LASTEXITCODE)." }
    }
    $name = [regex]::Escape($Domain)
    # Its own address over https; www goes to the bare domain.
    $under = if ($many) { '([a-z0-9-]+\.)?' } else { '' }
    $rules = @"
<rewrite>
        <rules>
          <rule name="www to the bare domain" stopProcessing="true">
            <match url="(.*)" />
            <conditions>
              <add input="{HTTP_HOST}" pattern="^www\.$name$" />
            </conditions>
            <action type="Redirect" url="https://$Domain/{R:1}" redirectType="Permanent" />
          </rule>
          <rule name="https only" stopProcessing="true">
            <match url="(.*)" />
            <conditions>
              <add input="{HTTPS}:{HTTP_HOST}" pattern="^off:$under$name$" />
            </conditions>
            <action type="Redirect" url="https://{HTTP_HOST}/{R:1}" redirectType="Permanent" />
          </rule>
        </rules>
      </rewrite>
"@
    (Get-Content -Raw (Join-Path $PSScriptRoot 'web.config')).Replace('<!-- {{PUBLIC_ADDRESS}} -->', $rules) | Set-Content (Join-Path $DeployRoot 'web.config') -Encoding utf8

    # -- The site and its addresses --------------------------------------------
    $manager = Get-Manager
    $site = $manager.Sites[$SiteName]
    if (-not $site) {
        $site = $manager.Sites.Add($SiteName, 'http', "127.0.0.1:${LocalPort}:", $DeployRoot)
        $site.Applications['/'].ApplicationPoolName = $AppPool
    }
    $site.Applications['/'].SetAttributeValue('preloadEnabled', $true)
    foreach ($address in $addresses) {
        if (-not @($site.Bindings | Where-Object { $_.Protocol -eq 'http' -and $_.Host -eq $address })) { [void] $site.Bindings.Add("*:80:$address", 'http') }
        if ($many) {
            $https = $site.Bindings | Where-Object { $_.Protocol -eq 'https' -and $_.Host -eq $address } | Select-Object -First 1
            if ($https) {
                if ([BitConverter]::ToString($https.CertificateHash) -ne [BitConverter]::ToString($certificate.GetCertHash())) { $https.CertificateHash = $certificate.GetCertHash(); $https.CertificateStoreName = 'My' }
            }
            else { [void] $site.Bindings.Add("*:443:$address", $certificate.GetCertHash(), 'My', [Microsoft.Web.Administration.SslFlags]::Sni) }
        }
    }
    if (-not $many) { foreach ($binding in @($site.Bindings | Where-Object { $_.Host -eq "*.$Domain" })) { $site.Bindings.Remove($binding) } }
    $manager.CommitChanges()

    Remove-Item $offline
    $manager = Get-Manager
    if ([string] $manager.ApplicationPools[$AppPool].State -eq 'Stopped') { [void] $manager.ApplicationPools[$AppPool].Start() }
    if ([string] $manager.Sites[$SiteName].State -eq 'Stopped') { [void] $manager.Sites[$SiteName].Start() }
    if (-not (Wait-Ready 90)) { throw "Medzivo did not start: see $DataPath\logs and the Application event log." }
}
catch {
    $why = $_.Exception.Message
    if (-not $hadFiles) { throw "$why There was no version before it to put back." }
    Write-Warning "$why Putting back what was there."
    Set-Content $offline 'Medzivo is being updated. Try again in a minute.' -Encoding utf8
    Start-Sleep -Seconds 4
    Set-Pool $before
    & robocopy.exe $previous $DeployRoot /MIR /XF app_offline.htm /R:10 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    $copied = $LASTEXITCODE -lt 8
    $manager = Get-Manager
    $site = $manager.Sites[$SiteName]
    foreach ($binding in @($site.Bindings)) {
        $was = $bindingsBefore | Where-Object { $_.Protocol -eq $binding.Protocol -and $_.Information -eq $binding.BindingInformation } | Select-Object -First 1
        if (-not $was) { $site.Bindings.Remove($binding) }
        elseif ($was.Hash -and [BitConverter]::ToString($was.Hash) -ne [BitConverter]::ToString($binding.CertificateHash)) { $binding.CertificateHash = $was.Hash }
    }
    foreach ($was in $bindingsBefore) {
        if (@($site.Bindings | Where-Object { $_.Protocol -eq $was.Protocol -and $_.BindingInformation -eq $was.Information })) { continue }
        if ($was.Hash) { [void] $site.Bindings.Add($was.Information, $was.Hash, 'My', [Microsoft.Web.Administration.SslFlags]::Sni) } else { [void] $site.Bindings.Add($was.Information, $was.Protocol) }
    }
    $manager.CommitChanges()
    Remove-Item $offline
    if ($copied -and (Wait-Ready 90)) { throw "Not updated: $why The version from before is running again." }
    throw "Not updated: $why The version from before did NOT start again. Its files are in $previous, and the databases as they were in $backups (before-$stamp)."
}
$seconds = [int] ((Get-Date) - $started).TotalSeconds

# The nightly backup runs a copy of its script: the one that knows this version.
$nightly = Join-Path $DataPath 'bin\Backup-MediCore.ps1'
if (Test-Path $nightly) { Copy-Item (Join-Path $PSScriptRoot 'Backup-MediCore.ps1') $nightly -Force }

Write-Output "Medzivo is running. It was offline for about $seconds seconds. From before: the databases in $backups (before-$stamp), the version in $previous, IIS's configuration as the backup $AppPool-$stamp."
if ($changing) {
    Write-Output "The website is https://$Domain, the admin portal https://admin.$Domain, and the clinic https://$ClinicCode.$Domain. DNS must send *.$Domain here."
    Write-Output "The clinic started on the first plan with a trial. In the portal, choose its plan and the date it is paid until: when a trial ends, a clinic can only be read."
    if (Test-Path (Join-Path $DataPath 'portal-owner.txt')) { Write-Output "The portal's first password is in $DataPath\portal-owner.txt." }
}
