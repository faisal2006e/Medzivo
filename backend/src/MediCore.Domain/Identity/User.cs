using MediCore.Domain.Common;
using MediCore.Domain.People;

namespace MediCore.Domain.Identity;

[Audited(Module = "Users")]
public class User : AuditableEntity<int>, ISoftDelete, IHasRowVersion
{
    public const int UsernameMaxLength = 50;
    public const int FullNameMaxLength = 100;
    public const int EmailMaxLength = 256;

    /// <summary>The MediCore Support account's username (docs/27) — unless one of the clinic's own users had it first.</summary>
    public const string SupportUsername = "medicore-support";

    public const string SupportFullName = "Medzivo Support";

    private User()
    {
    }

    public User(string username, string fullName, string? email, string passwordHash, int roleId, int? employeeId, bool mustChangePassword)
    {
        Username = username.Trim();
        FullName = fullName.Trim();
        Email = NormalizeEmail(email);
        PasswordHash = passwordHash;
        RoleId = roleId;
        EmployeeId = employeeId;
        IsActive = true;
        MustChangePassword = mustChangePassword;
        SecurityStamp = NewStamp();
    }

    public string Username { get; private set; } = null!;
    public string FullName { get; private set; } = null!;
    public string? Email { get; private set; }

    [Sensitive]
    public string PasswordHash { get; private set; } = null!;

    public int RoleId { get; private set; }
    public Role Role { get; private set; } = null!;

    public int? EmployeeId { get; private set; }
    public Employee? Employee { get; private set; }

    public bool IsActive { get; private set; }

    /// <summary>Works at every branch; otherwise only at those in <c>UserBranches</c>. Off unless somebody turns it on.</summary>
    public bool AllBranches { get; private set; }
    public bool MustChangePassword { get; private set; }

    /// <summary>
    /// MediCore Support (docs/27): a Super Admin kept by MediCore, not by the clinic. It has no password
    /// anyone knows — each visit is started from the admin portal — the clinic's users cannot change,
    /// switch off or delete it, and it counts towards no plan limit.
    /// </summary>
    public bool IsSupport { get; private set; }

    /// <summary>Rotated on password, role or status change; a mismatch invalidates access and refresh tokens.</summary>
    [Sensitive]
    public string SecurityStamp { get; private set; } = null!;

    // Login bookkeeping is written with atomic set-based updates by the auth service (parallel
    // guesses must all count); only a password reset or re-activation clears it here.
    [NotAudited]
    public int FailedLoginCount { get; private set; }

    [NotAudited]
    public DateTime? LockoutEndAt { get; private set; }

    [NotAudited]
    public DateTime? LastLoginAt { get; private set; }

    /// <summary>The authenticator's secret, encrypted (null: none set up).</summary>
    [Sensitive]
    public string? TotpSecret { get; private set; }

    /// <summary>Offered but not confirmed with a first code yet.</summary>
    [Sensitive]
    public string? PendingTotpSecret { get; private set; }

    /// <summary>The last code's time step: a code works once.</summary>
    [NotAudited]
    public long LastTotpStep { get; private set; }

    public bool HasAuthenticator => TotpSecret is not null;

    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    /// <summary>The clinic's MediCore Support account, with a password hash nothing matches.</summary>
    public static User NewSupport(string username, string unusablePasswordHash, int superAdminRoleId) =>
        new(username, SupportFullName, null, unusablePasswordHash, superAdminRoleId, employeeId: null, mustChangePassword: false) { IsSupport = true, AllBranches = true };

    /// <summary>Puts the support account back as MediCore keeps it: active, a Super Admin, under its own name.</summary>
    public void KeepAsSupport(int superAdminRoleId)
    {
        if (!IsSupport)
        {
            throw new InvalidOperationException("Only the Medzivo Support account is kept as support.");
        }

        FullName = SupportFullName;
        Email = null;
        EmployeeId = null;
        MustChangePassword = false;
        ChangeRole(superAdminRoleId);
        Activate();
    }

    public bool IsLockedOut(DateTime utcNow) => LockoutEndAt is { } end && end > utcNow;

    public void UpdateProfile(string fullName, string? email, int? employeeId)
    {
        FullName = fullName.Trim();
        Email = NormalizeEmail(email);
        EmployeeId = employeeId;
    }

    /// <summary>A change signs the user in afresh, so an open session never keeps a branch it lost.</summary>
    public void SetAllBranches(bool all)
    {
        AllBranches = all;
        RotateSecurityStamp();
    }

    public void OfferAuthenticator(string protectedSecret) => PendingTotpSecret = protectedSecret;

    public void EnableAuthenticator(long step)
    {
        TotpSecret = PendingTotpSecret ?? throw new BusinessRuleException(ErrorCodes.InvalidState, "No authenticator is being set up.");
        PendingTotpSecret = null;
        LastTotpStep = step;
    }

    /// <summary>Taken off by its owner or, for a lost phone, by an administrator; every session ends.</summary>
    public void RemoveAuthenticator()
    {
        TotpSecret = null;
        PendingTotpSecret = null;
        LastTotpStep = 0;
        RotateSecurityStamp();
    }

    public void ChangeRole(int roleId)
    {
        if (RoleId == roleId)
        {
            return;
        }

        RoleId = roleId;
        RotateSecurityStamp();
    }

    public void SetPassword(string passwordHash, bool mustChangePassword)
    {
        PasswordHash = passwordHash;
        MustChangePassword = mustChangePassword;
        FailedLoginCount = 0;
        LockoutEndAt = null;
        RotateSecurityStamp();
    }

    /// <summary>Silent re-hash after the hashing parameters were strengthened; not a password change.</summary>
    public void UpgradePasswordHash(string passwordHash) => PasswordHash = passwordHash;

    public void Activate()
    {
        if (IsActive)
        {
            return;
        }

        IsActive = true;
        FailedLoginCount = 0;
        LockoutEndAt = null;
        RotateSecurityStamp();
    }

    public void Deactivate()
    {
        if (!IsActive)
        {
            return;
        }

        IsActive = false;
        RotateSecurityStamp();
    }

    public void RotateSecurityStamp() => SecurityStamp = NewStamp();

    private static string NewStamp() => Guid.NewGuid().ToString("N");

    private static string? NormalizeEmail(string? email) =>
        string.IsNullOrWhiteSpace(email) ? null : email.Trim();
}
