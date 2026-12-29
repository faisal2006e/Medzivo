using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Identity;
using MediCore.Application.Features.Platform;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Persistence;
using MediCore.Infrastructure.Platform;
using MediCore.Infrastructure.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace MediCore.Infrastructure.Jobs;

/// <summary>
/// Deletes refresh tokens that expired more than a day ago (NSS never cleaned them up). Consumed
/// and revoked tokens are kept until then so a late replay is still recognised as one. With many
/// clinics it goes through them one by one, each in its own scope, then the platform's own tokens.
/// </summary>
public sealed class TokenCleanupJob(IServiceScopeFactory scopes, TimeProvider time, IOptions<PlatformOptions> platform, ILogger<TokenCleanupJob> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromHours(6);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval, time);
        do
        {
            try
            {
                if (platform.Value.IsMulti)
                {
                    await CleanClinicsAsync(stoppingToken);
                }
                else
                {
                    await CleanClinicAsync(null, stoppingToken);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Refresh-token cleanup failed; it will retry on the next run");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task CleanClinicsAsync(CancellationToken stoppingToken)
    {
        List<TenantInfo> clinics;
        await using (var scope = scopes.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var cutoff = time.GetUtcNow().UtcDateTime.AddDays(-1);
            await db.PlatformRefreshTokens.Where(t => t.ExpiresAt < cutoff).ExecuteDeleteAsync(stoppingToken);
            var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(stoppingToken) ?? new PlatformSettings("PKR", 14, 7, null);
            clinics = (await db.Clinics.AsNoTracking().Include(s => s.Plan).Where(s => s.Status != ClinicStatus.Cancelled).ToListAsync(stoppingToken))
                .Select(s => ClinicService.ToTenant(s, s.Plan, settings))
                .ToList();
        }

        foreach (var clinic in clinics)
        {
            try
            {
                await CleanClinicAsync(clinic, stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "Refresh-token cleanup failed for the clinic {Code}", clinic.Code);
            }
        }
    }

    private async Task CleanClinicAsync(TenantInfo? clinic, CancellationToken stoppingToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        if (clinic is not null)
        {
            scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Clinic, clinic);
        }

        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var cutoff = time.GetUtcNow().UtcDateTime.AddDays(-1);
        var deleted = await db.RefreshTokens.Where(t => t.ExpiresAt < cutoff).ExecuteDeleteAsync(stoppingToken);
        if (deleted > 0)
        {
            logger.LogInformation("Deleted {Count} expired refresh tokens{Clinic}", deleted, clinic is null ? string.Empty : " of " + clinic.Code);
        }
    }
}

/// <summary>The hourly status check of every open clinic (docs/20 §7); does nothing with one clinic per installation.</summary>
public sealed class ClinicStatusJob(IServiceScopeFactory scopes, TimeProvider time, IOptions<PlatformOptions> platform, ILogger<ClinicStatusJob> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromHours(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!platform.Value.IsMulti)
        {
            return;
        }

        using var timer = new PeriodicTimer(Interval, time);
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Platform, null);
                var changed = await scope.ServiceProvider.GetRequiredService<ClinicStatusChecker>().RunAsync(stoppingToken);
                if (changed > 0)
                {
                    logger.LogInformation("The status check moved {Count} clinic(s) on", changed);
                }

                // Support visits nobody ended (docs/27): over when their hour is up, and the clinics'
                // temporary accounts switched off with them.
                var closed = await scope.ServiceProvider.GetRequiredService<ISupportVisits>().CloseOverdueAsync(stoppingToken);
                if (closed > 0)
                {
                    logger.LogInformation("Closed {Count} support visit(s) whose hour was up", closed);
                }

                // Sign-ups nobody came back for: the link stops working and the address
                // they were holding is free for somebody else.
                var lapsed = await scope.ServiceProvider
                    .GetRequiredService<MediCore.Application.Features.Platform.SignUps.SignUpService>()
                    .CloseOverdueAsync(stoppingToken);
                if (lapsed > 0)
                {
                    logger.LogInformation("Closed {Count} sign-up(s) whose link was never opened", lapsed);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "The clinics' status check failed; it will retry within the hour");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}

/// <summary>
/// Makes the estate's backups (docs/25 §2): looks every minute for one due on the schedule, one to
/// try again, or "Back up now". Only with many clinics — the portal is where backups are managed — and
/// only where Backups:Job is on. The API's pool never idles or recycles, so the schedule holds.
/// </summary>
public sealed class BackupJob(
    IServiceScopeFactory scopes,
    TimeProvider time,
    IOptions<PlatformOptions> platform,
    IOptions<Backups.BackupOptions> options,
    ILogger<BackupJob> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!platform.Value.IsMulti || !options.Value.Job)
        {
            logger.LogInformation("Backups: the backup job does not run in this process");
            return;
        }

        logger.LogInformation("Backups: looking every {Seconds} s", options.Value.PollSeconds);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(Math.Clamp(options.Value.PollSeconds, 5, 3600)), time);
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Platform, null);
                var outcomes = await scope.ServiceProvider.GetRequiredService<Backups.BackupRunner>().TickAsync(stoppingToken);
                foreach (var outcome in outcomes)
                {
                    logger.LogInformation("Backup {RunId}: {Result} {Detail}", outcome.RunId, outcome.Result, outcome.Detail);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "A backup look failed; it will look again");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
