using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/// <summary>Where a support visit stands; worked out from its times, never stored.</summary>
public enum SupportSessionStatus : byte
{
    /// <summary>Started in the admin portal; its link has not been opened yet and still works.</summary>
    Waiting = 1,

    /// <summary>MediCore Support is signed in to the clinic.</summary>
    Active = 2,

    /// <summary>Support signed out, or someone ended the visit.</summary>
    Ended = 3,

    /// <summary>The link was never opened in time, or the hour ran out.</summary>
    Expired = 4,
}

/// <summary>
/// One visit of MediCore Support to a clinic (docs/27), kept in the <b>platform</b> database — MediCore's
/// own record of who went in, why and when. A named member of MediCore's staff starts it from the admin
/// portal; it is entered once, through a link that works for two minutes, and it is over an hour after
/// it was started — sooner when support signs out or the clinic ends it. Opening the link makes the
/// clinic's support account (<see cref="ClinicUserId"/>) for as long as the visit lasts, and ending the
/// visit switches that account off again. Only the SHA-256 of the link's code is kept.
/// </summary>
public class SupportSession : Entity<long>
{
    public const int StaffEmailMaxLength = 256;
    public const int StaffNameMaxLength = 100;
    public const int ReasonMinLength = 10;
    public const int ReasonMaxLength = 500;
    public const int CodeHashLength = 64;
    public const int IpMaxLength = 45;
    public const int EndedByMaxLength = 150;

    /// <summary>How long the link waits to be opened.</summary>
    public static readonly TimeSpan LinkLifetime = TimeSpan.FromMinutes(2);

    /// <summary>How long a visit may last, counted from when it was started.</summary>
    public static readonly TimeSpan Duration = TimeSpan.FromHours(1);

    private SupportSession()
    {
    }

    public SupportSession(int clinicId, int staffId, string staffEmail, string staffName, string reason, string codeHash, DateTime utcNow)
    {
        var why = reason?.Trim() ?? string.Empty;
        if (why.Length is < ReasonMinLength or > ReasonMaxLength)
        {
            throw ValidationFailedException.ForField("reason", $"Say why support is needed, in {ReasonMinLength} to {ReasonMaxLength} characters.");
        }

        ClinicId = clinicId;
        StaffId = staffId;
        StaffEmail = Truncate(staffEmail.Trim(), StaffEmailMaxLength);
        StaffName = Truncate(staffName.Trim(), StaffNameMaxLength);
        Reason = why;
        CodeHash = codeHash;
        CreatedAt = utcNow;
        CodeExpiresAt = utcNow + LinkLifetime;
        EndsAt = utcNow + Duration;
    }

    public int ClinicId { get; private set; }

    /// <summary>The platform user who started the visit.</summary>
    public int StaffId { get; private set; }

    public string StaffEmail { get; private set; } = null!;
    public string StaffName { get; private set; } = null!;
    public string Reason { get; private set; } = null!;
    public string CodeHash { get; private set; } = null!;
    public DateTime CreatedAt { get; private set; }
    public DateTime CodeExpiresAt { get; private set; }
    public DateTime EndsAt { get; private set; }

    // Entering is an atomic set-based claim by the auth service: two opens of one link, one visit.
    public DateTime? EnteredAt { get; private set; }
    public string? EnteredFromIp { get; private set; }

    /// <summary>The sign-in (refresh-token family) the visit became; ending the visit signs it out.</summary>
    public Guid? SessionId { get; private set; }

    /// <summary>The temporary support account this visit made in the clinic, switched off when it ends.</summary>
    public int? ClinicUserId { get; private set; }

    public DateTime? EndedAt { get; private set; }

    /// <summary>Who ended it: support signing out, one of the clinic's users, someone in the admin portal, or time.</summary>
    public string? EndedBy { get; private set; }

    public SupportSessionStatus StatusAt(DateTime utcNow) =>
        EndedAt is not null ? SupportSessionStatus.Ended
        : EnteredAt is null ? (CodeExpiresAt > utcNow && EndsAt > utcNow ? SupportSessionStatus.Waiting : SupportSessionStatus.Expired)
        : EndsAt > utcNow ? SupportSessionStatus.Active
        : SupportSessionStatus.Expired;

    /// <summary>Whether support is signed in on this visit right now.</summary>
    public bool IsUnderWay(DateTime utcNow) => StatusAt(utcNow) == SupportSessionStatus.Active;

    /// <summary>Ends a visit that is waiting or under way: its link stops working and its sign-in is signed out.</summary>
    public void End(DateTime utcNow, string endedBy)
    {
        if (StatusAt(utcNow) is not (SupportSessionStatus.Waiting or SupportSessionStatus.Active))
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This support visit is already over.");
        }

        EndedAt = utcNow;
        EndedBy = Truncate(endedBy.Trim(), EndedByMaxLength);
    }

    /// <summary>The hour ran out with nobody ending it: closed by the clock (the hourly check).</summary>
    public void EndByTime(DateTime utcNow)
    {
        EndedAt = EndsAt <= utcNow ? EndsAt : utcNow;
        EndedBy = "time";
    }

    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];
}
