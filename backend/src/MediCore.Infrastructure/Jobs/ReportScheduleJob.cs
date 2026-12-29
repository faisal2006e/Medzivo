using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform;
using MediCore.Application.Features.Reports.Schedules;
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
/// Sends the reports that are due (docs/32 §6), a minute at a time.
///
/// <para>
/// Every minute, because a schedule set for nine o'clock should arrive at nine o'clock; the work in
/// a minute where nothing is due is one indexed query per clinic. With many clinics it goes through them
/// one by one, each in its own scope, and a clinic whose turn throws does not stop the others — an
/// unreachable mail server in one clinic is not an outage for the rest.
/// </para>
/// </summary>
public sealed class ReportScheduleJob(
    IServiceScopeFactory scopes,
    TimeProvider time,
    IOptions<PlatformOptions> platform,
    ILogger<ReportScheduleJob> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval, time);
        do
        {
            try
            {
                if (platform.Value.IsMulti)
                {
                    await EveryClinicAsync(stoppingToken);
                }
                else
                {
                    await OneClinicAsync(null, stoppingToken);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception problem)
            {
                logger.LogError(problem, "Report schedules could not be looked at; they will be again in a minute");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task EveryClinicAsync(CancellationToken stoppingToken)
    {
        List<TenantInfo> clinics;
        await using (var scope = scopes.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(stoppingToken)
                ?? new PlatformSettings("PKR", 14, 7, null);
            clinics = (await db.Clinics.AsNoTracking().Include(clinic => clinic.Plan)
                    .Where(clinic => clinic.Status != ClinicStatus.Cancelled && clinic.Status != ClinicStatus.Suspended)
                    .ToListAsync(stoppingToken))
                .Select(clinic => ClinicService.ToTenant(clinic, clinic.Plan, settings))
                .ToList();
        }

        foreach (var clinic in clinics)
        {
            try
            {
                await OneClinicAsync(clinic, stoppingToken);
            }
            catch (Exception problem) when (problem is not OperationCanceledException)
            {
                logger.LogError(problem, "Report schedules failed for the clinic {Code}", clinic.Code);
            }
        }
    }

    private async Task OneClinicAsync(TenantInfo? clinic, CancellationToken stoppingToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        if (clinic is not null)
        {
            scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Clinic, clinic);
        }

        var tick = await scope.ServiceProvider.GetRequiredService<ReportScheduleRunner>().TickAsync(stoppingToken);
        if (tick.Ran > 0)
        {
            logger.LogInformation(
                "Report schedules{Clinic}: {Ran} due, {Sent} sent, {Failed} failed",
                clinic is null ? string.Empty : " of " + clinic.Code,
                tick.Ran,
                tick.Sent,
                tick.Failed);
        }
    }
}
