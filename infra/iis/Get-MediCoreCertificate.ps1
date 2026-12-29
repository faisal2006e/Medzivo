#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Gets MediCore's https certificate from Let's Encrypt, once the domain points at this server.

.DESCRIPTION
    For <Domain> and www.<Domain>, checked over port 80. win-acme puts it on MediCore's own site, and its daily
    task renews it. No other site's binding or certificate is touched.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [ValidatePattern('^[a-z0-9.-]+$')] [string] $Domain,
    [Parameter(Mandatory = $true)] [string] $ServerAddress,
    [string] $SiteName = 'MediCore',
    [string] $WinAcme = (Join-Path $env:ProgramFiles 'win-acme')
)
$ErrorActionPreference = 'Stop'
Import-Module WebAdministration
# The domain's own name servers, as Let's Encrypt asks them: other resolvers may remember an old address for a while.
$nameServers = @(Resolve-DnsName $Domain -Type NS -Server 1.1.1.1 -DnsOnly | Where-Object { $_.NameHost } | ForEach-Object NameHost)
if (-not $nameServers) { throw "$Domain has no name servers. Nothing was changed." }
foreach ($name in $Domain, "www.$Domain") {
    foreach ($resolver in $nameServers) {
        $found = @(Resolve-DnsName $name -Type A -Server $resolver -DnsOnly | Where-Object { $_.IPAddress } | ForEach-Object IPAddress)
        if (($found -join ',') -ne $ServerAddress) { throw "$name points to $($found -join ', ') according to $resolver, not yet to $ServerAddress alone. Nothing was changed." }
    }
}
$site = Get-Website | Where-Object { $_.Name -eq $SiteName }
if (-not $site) { throw "There is no site $SiteName." }
& (Join-Path $WinAcme 'wacs.exe') --source manual --host "$Domain,www.$Domain" --friendlyname "MediCore $Domain" `
    --validationmode http-01 --validation selfhosting --store certificatestore --certificatestore My `
    --installation iis --installationsiteid ([string] $site.Id) --closeonfinish
if ($LASTEXITCODE) { throw "win-acme stopped with code $LASTEXITCODE." }
Get-WebBinding -Name $SiteName -Protocol https | ForEach-Object { "https $($_.bindingInformation)" }
