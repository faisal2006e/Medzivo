using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;
using Permissions = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Application.Features.Audit;

/// <summary>
/// One audit row (docs/16 §4): who did what, when and from where. <see cref="OldValues"/> and
/// <see cref="NewValues"/> are the stored JSON objects — for an update only the fields that
/// changed, for a creation the new record, for a deletion the record as it was; secrets are
/// already "***" when written.
/// </summary>
public sealed record AuditLogDto(
    long Id,
    DateTime Timestamp,
    int? UserId,
    string? UserName,
    string Action,
    string Module,
    string? EntityName,
    string? RecordId,
    JsonElement? OldValues,
    JsonElement? NewValues,
    string? IpAddress,
    string? UserAgent,
    string? CorrelationId);

/// <summary>The values the log's filters offer: the modules, actions and record types that occur.</summary>
public sealed record AuditLogFacetsDto(IReadOnlyList<string> Modules, IReadOnlyList<string> Actions, IReadOnlyList<string> Entities);

/// <summary>A row of grid <c>audit-logs</c>.</summary>
public sealed class AuditLogListRow
{
    public long Id { get; set; }
    public DateTime Timestamp { get; set; }
    public int? UserId { get; set; }
    public string? UserName { get; set; }
    public string Action { get; set; } = string.Empty;
    public string Module { get; set; } = string.Empty;
    public string? EntityName { get; set; }
    public string? RecordId { get; set; }
    public string? IpAddress { get; set; }
    public string? CorrelationId { get; set; }
}

/// <summary>
/// Grid <c>audit-logs</c> (AuditLog.View), newest first. <c>from</c>/<c>to</c> are business dates,
/// turned into the UTC instants of the business's own midnights; <c>userId</c>, <c>module</c>,
/// <c>action</c>, <c>entityName</c> and <c>recordId</c> match exactly.
/// </summary>
public static class AuditLogsGrid
{
    public const string Id = "audit-logs";

    public static GridDefinition<AuditLogListRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.AuditLog.View],
        DefaultSort = new GridSort("id", GridSort.Descending),
        SearchColumns = ["userName", "action", "module", "entityName", "recordId"],
        Params = new Dictionary<string, GridParam>
        {
            ["userId"] = new(GridParamType.Number),
            ["module"] = new(GridParamType.Text),
            ["action"] = new(GridParamType.Text),
            ["entityName"] = new(GridParamType.Text),
            ["recordId"] = new(GridParamType.Text),
            ["from"] = new(GridParamType.Date),
            ["to"] = new(GridParamType.Date),
        },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.DateTime("timestamp", "When"),
            GridColumn.Number("userId", "User id") with { HiddenByDefault = true },
            GridColumn.Text("userName", "User"),
            GridColumn.Text("action", "Action"),
            GridColumn.Text("module", "Module"),
            GridColumn.Text("entityName", "Record type"),
            GridColumn.Text("recordId", "Record"),
            GridColumn.Text("ipAddress", "IP address") with { HiddenByDefault = true },
            GridColumn.Text("correlationId", "Request") with { HiddenByDefault = true },
        ],
        Source = ctx =>
        {
            var rows = ctx.Db.AuditLogs.AsNoTracking();
            if (ctx.Params.ContainsKey("from"))
            {
                var from = BusinessTime.DayStartUtc(ctx.Param<DateOnly>("from"), ctx.BusinessZone);
                rows = rows.Where(a => a.Timestamp >= from);
            }

            if (ctx.Params.ContainsKey("to"))
            {
                var before = BusinessTime.DayStartUtc(ctx.Param<DateOnly>("to").AddDays(1), ctx.BusinessZone);
                rows = rows.Where(a => a.Timestamp < before);
            }

            return rows.Select(a => new AuditLogListRow
            {
                Id = a.Id,
                Timestamp = a.Timestamp,
                UserId = a.UserId,
                UserName = a.UserName,
                Action = a.Action,
                Module = a.Module,
                EntityName = a.EntityName,
                RecordId = a.RecordId,
                IpAddress = a.IpAddress,
                CorrelationId = a.CorrelationId,
            });
        },
    };
}

/// <summary>Reads the audit log (AuditLog.View). The log is append-only: nothing here writes.</summary>
public sealed class AuditLogService(IAppDbContext db)
{
    public async Task<AuditLogDto> GetAsync(long id, CancellationToken cancellationToken = default)
    {
        var row = await db.AuditLogs.AsNoTracking().SingleOrDefaultAsync(a => a.Id == id, cancellationToken)
            ?? throw NotFoundException.For("Audit entry", id);
        return new AuditLogDto(
            row.Id,
            row.Timestamp,
            row.UserId,
            row.UserName,
            row.Action,
            row.Module,
            row.EntityName,
            row.RecordId,
            Parse(row.OldValues),
            Parse(row.NewValues),
            row.IpAddress,
            row.UserAgent,
            row.CorrelationId);
    }

    public async Task<AuditLogFacetsDto> FacetsAsync(CancellationToken cancellationToken = default)
    {
        var modules = await db.AuditLogs.AsNoTracking().Select(a => a.Module).Distinct().OrderBy(m => m).ToListAsync(cancellationToken);
        var actions = await db.AuditLogs.AsNoTracking().Select(a => a.Action).Distinct().OrderBy(a => a).ToListAsync(cancellationToken);
        var entities = await db.AuditLogs.AsNoTracking().Where(a => a.EntityName != null).Select(a => a.EntityName!).Distinct().OrderBy(e => e).ToListAsync(cancellationToken);
        return new AuditLogFacetsDto(modules, actions, entities);
    }

    /// <summary>The stored JSON as a value; anything that is not valid JSON comes back as a string.</summary>
    private static JsonElement? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(json);
            return document.RootElement.Clone();
        }
        catch (JsonException)
        {
            return JsonSerializer.SerializeToElement(json);
        }
    }
}
