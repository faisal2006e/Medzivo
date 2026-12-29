using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform;
using MediCore.Infrastructure.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace MediCore.Infrastructure.Tenancy;

/// <summary>
/// The clinic of the current scope (docs/20 §3): set once per request by the tenant resolver, or
/// by a job or the provisioner for the clinic it works on. With one clinic per installation it stays
/// as constructed: no clinic record, an empty scope.
/// </summary>
public sealed class TenantContext(IOptions<PlatformOptions> options) : ITenantContext
{
    private bool _set;

    public bool IsMultiTenant => options.Value.IsMulti;

    public HostKind Kind { get; private set; } = HostKind.Clinic;

    public TenantInfo? Clinic { get; private set; }

    public string Scope => !IsMultiTenant ? string.Empty : Clinic is null ? "host:" + Kind + ":" : "clinic:" + Clinic.Code + ":";

    /// <summary>Sets what this scope is for; once only, so nothing can switch clinics half-way through a request.</summary>
    public void Set(HostKind kind, TenantInfo? clinic)
    {
        if (_set)
        {
            throw new InvalidOperationException("The clinic of this scope is already set.");
        }

        if (kind == HostKind.Clinic && clinic is null && IsMultiTenant)
        {
            throw new ArgumentNullException(nameof(clinic), "A clinic's scope needs its clinic.");
        }

        _set = true;
        Kind = kind;
        Clinic = clinic;
    }
}

/// <summary>Clinics by code, from the platform database, cached for 30 seconds — unknown codes too.</summary>
public sealed class ClinicDirectory(PlatformDbContext db, IMemoryCache cache) : IClinicDirectory
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromSeconds(30);

    public async Task<TenantInfo?> FindAsync(string code, CancellationToken cancellationToken = default)
    {
        if (cache.TryGetValue(Key(code), out Entry? cached) && cached is not null)
        {
            return cached.Clinic;
        }

        var clinic = await db.Clinics.AsNoTracking().Include(s => s.Plan).SingleOrDefaultAsync(s => s.Code == code, cancellationToken);
        TenantInfo? info = null;
        if (clinic is not null)
        {
            var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken)
                ?? new Domain.Platform.PlatformSettings("PKR", 14, 7, null);
            info = ClinicService.ToTenant(clinic, clinic.Plan, settings);
        }

        cache.Set(Key(code), new Entry(info), Lifetime);
        return info;
    }

    public void Forget(string code) => cache.Remove(Key(code));

    private static string Key(string code) => "platform:clinic:" + code;

    private sealed record Entry(TenantInfo? Clinic);
}
