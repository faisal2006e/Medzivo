using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Json;
using MediCore.Domain.Audit;
using MediCore.Infrastructure.Persistence;

namespace MediCore.Infrastructure.Audit;

/// <summary>
/// Stages an explicit business-event row on the request's DbContext; it is written by the next
/// SaveChanges, in the same transaction as the change it describes.
/// </summary>
public sealed class AuditWriter(AppDbContext db, ICurrentUser currentUser, TimeProvider time) : IAuditWriter
{
    public void Log(AuditEvent auditEvent)
    {
        db.AuditLogs.Add(new AuditLog(
            time.GetUtcNow().UtcDateTime,
            auditEvent.UserId ?? currentUser.UserId,
            auditEvent.UserName ?? currentUser.UserName,
            auditEvent.Action,
            auditEvent.Module,
            auditEvent.EntityName,
            auditEvent.RecordId,
            Serialize(auditEvent.OldValues),
            Serialize(auditEvent.NewValues),
            currentUser.IpAddress,
            currentUser.UserAgent,
            currentUser.CorrelationId));
    }

    private static string? Serialize(object? value) =>
        value is null ? null : JsonSerializer.Serialize(value, value.GetType(), MediCoreJson.Default);
}
