#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Gets the one certificate that covers <Domain> and every clinic's address under it (*.<Domain>).

.DESCRIPTION
    Let's Encrypt gives a wildcard certificate only against a DNS check. win-acme writes the TXT record it asks
    for in Cloudflare, with an API token, and removes it afterwards.

    It changes only this:
      - a certificate for <Domain> and *.<Domain> in LocalMachine\My;
      - https on MediCore's own site for those names, with that certificate;
      - a win-acme renewal, run by its daily task. The token is kept for it, encrypted by Windows.
    No other site, binding or certificate is touched, and no site is restarted.

    The token: Cloudflare > My Profile > API Tokens > Create Token > "Edit zone DNS", for the zone <Domain> only.
    It is asked for here, typed or pasted, and never shown.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File infra\iis\Get-MediCoreWildcardCertificate.ps1 -Domain medzivo.net
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [ValidatePattern('^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$')] [string] $Domain,
    [string] $SiteName = 'MediCore',
    [string] $WinAcme = (Join-Path $env:ProgramFiles 'win-acme'),
    # Wait for the token to be copied: start this first, then press Copy in Cloudflare. Anything copied that does not
    # look like a token is left alone and sent nowhere.
    [switch] $FromClipboard
)
$ErrorActionPreference = 'Stop'

$wacs = Join-Path $WinAcme 'wacs.exe'
foreach ($file in $wacs, (Join-Path $WinAcme 'PKISharp.WACS.Plugins.ValidationPlugins.Cloudflare.dll')) {
    if (-not (Test-Path $file)) { throw "$file is missing. Nothing was changed." }
}

Add-Type -Path (Join-Path $env:windir 'System32\inetsrv\Microsoft.Web.Administration.dll')
$manager = New-Object Microsoft.Web.Administration.ServerManager
$site = $manager.Sites[$SiteName]
if (-not $site) { throw "IIS has no site '$SiteName'. Nothing was changed." }
foreach ($other in $manager.Sites) {
    if ($other.Name -eq $SiteName) { continue }
    foreach ($binding in $other.Bindings) {
        $name = ([string] $binding.Host).ToLowerInvariant()
        if ($name -eq $Domain -or $name.EndsWith(".$Domain")) { throw "IIS site '$($other.Name)' answers on $name. Nothing was changed." }
    }
}

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
function Get-Refusal([string] $token) {
    # Ask Cloudflare first, so a wrong or cut-short token fails here, before win-acme starts an order.
    try {
        $answer = Invoke-RestMethod -Uri "https://api.cloudflare.com/client/v4/zones?name=$Domain" -Headers @{ Authorization = "Bearer $token" } -UseBasicParsing -TimeoutSec 30
    }
    catch {
        if (-not $_.Exception.Response) { return "Cloudflare could not be reached: $($_.Exception.Message)" }
        return "Cloudflare did not accept the token ($($token.Length) characters; a whole one is 40 or more)."
    }
    $zone = @($answer.result) | Where-Object { $_ } | Select-Object -First 1
    if (-not $zone) { return "The token works but cannot see $Domain. Create it with 'Edit zone DNS' for $Domain." }
    Write-Host "Cloudflare accepts the token. $Domain is '$($zone.status)' there." -ForegroundColor Green
}

$token = $null
try {
    if ($FromClipboard) {
        Write-Host "Waiting for the token. In Cloudflare, press Copy beside it now. Nothing else is needed here." -ForegroundColor Yellow
        $until = (Get-Date).AddMinutes(30)
        $refused = @()
        while (-not $token) {
            if ((Get-Date) -gt $until) { throw 'No token was copied in 30 minutes. Nothing was changed.' }
            $copied = try { "$(Get-Clipboard -Raw)".Trim() } catch { '' }
            # The token by itself, or inside the curl command Cloudflare shows under it.
            if ($copied -match '^([A-Za-z0-9_-]{40,200})$' -or $copied -match 'Bearer ([A-Za-z0-9_-]{40,200})\b') {
                $found = $Matches[1]
                if ($refused -notcontains $found) {
                    $why = Get-Refusal $found
                    if (-not $why) { $token = $found }
                    elseif ($why -like '*could not be reached*') { Write-Host "$why Trying again." -ForegroundColor Yellow; Start-Sleep -Seconds 10 }
                    else { $refused += $found; Write-Host "$why Still waiting: copy the token again." -ForegroundColor Yellow }
                }
            }
            if (-not $token) { Start-Sleep -Seconds 1 }
        }
    }
    else {
        $secure = Read-Host -AsSecureString "Cloudflare API token for $Domain (nothing shows while you paste it)"
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
        try { $token = ([string] [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)).Trim() }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        if (-not $token) { throw 'No token was given. Nothing was changed.' }
        $why = Get-Refusal $token
        if ($why) { throw "$why Nothing was changed." }
    }

    & $wacs --source manual --host "$Domain,*.$Domain" --friendlyname "MediCore *.$Domain" `
        --validationmode dns-01 --validation cloudflare --cloudflareapitoken $token `
        --store certificatestore --certificatestore My `
        --installation iis --installationsiteid ([string] $site.Id) --closeonfinish | Out-Host
    if ($LASTEXITCODE) { throw "win-acme stopped with code $LASTEXITCODE. Its log is under $env:ProgramData\win-acme." }
}
finally { $token = $found = $refused = $copied = $null }

$certificate = Get-ChildItem Cert:\LocalMachine\My | Where-Object {
    $names = @($_.DnsNameList | ForEach-Object { $_.Unicode })
    $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) -and ($names -contains $Domain) -and ($names -contains "*.$Domain")
} | Sort-Object NotAfter -Descending | Select-Object -First 1
if (-not $certificate) { throw "win-acme finished, but there is no certificate for $Domain and *.$Domain." }
Write-Host "Done. The certificate for $Domain and *.$Domain runs until $($certificate.NotAfter.ToString('yyyy-MM-dd')), and win-acme renews it." -ForegroundColor Green
