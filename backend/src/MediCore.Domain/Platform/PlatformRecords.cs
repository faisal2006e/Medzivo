using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/// <summary>What a clinic pays each month, and the most it may have of each thing (null: no limit).</summary>
public class Plan : Entity<int>, IHasRowVersion
{
    public const int NameMaxLength = 60;
    public const int DescriptionMaxLength = 500;

    private Plan()
    {
    }

    public Plan(string name, decimal monthlyPrice, int? maxBranches, int? maxDoctors, int? maxUsers, string? description, bool isActive, int sortOrder)
    {
        Update(name, monthlyPrice, maxBranches, maxDoctors, maxUsers, description, isActive);
        SortOrder = sortOrder;
    }

    public string Name { get; private set; } = null!;
    public decimal MonthlyPrice { get; private set; }
    public int? MaxBranches { get; private set; }
    public int? MaxDoctors { get; private set; }
    public int? MaxUsers { get; private set; }
    public string? Description { get; private set; }

    /// <summary>Whether new clinics can take it; clinics already on it keep it.</summary>
    public bool IsActive { get; private set; }

    public int SortOrder { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public void Update(string name, decimal monthlyPrice, int? maxBranches, int? maxDoctors, int? maxUsers, string? description, bool isActive)
    {
        Name = name.Trim();
        MonthlyPrice = monthlyPrice;
        MaxBranches = maxBranches;
        MaxDoctors = maxDoctors;
        MaxUsers = maxUsers;
        Description = string.IsNullOrWhiteSpace(description) ? null : description.Trim();
        IsActive = isActive;
    }
}

public enum PaymentMethod
{
    BankTransfer = 0,
    Card = 1,
    Cash = 2,
    Other = 3,
}

/// <summary>A payment recorded by hand (docs/20 §7). A mistaken one is voided with a reason, never deleted.</summary>
public class ClinicPayment : Entity<int>
{
    public const int MaxMonths = 36;
    public const int ReferenceMaxLength = 100;
    public const int NoteMaxLength = 500;

    private ClinicPayment()
    {
    }

    public ClinicPayment(int clinicId, decimal amount, DateOnly paidOn, PaymentMethod method, string? reference, int months, string? note, DateOnly paidUntilAfter, DateTime recordedAt, int? recordedBy, string recordedByEmail)
    {
        ClinicId = clinicId;
        Amount = amount;
        PaidOn = paidOn;
        Method = method;
        Reference = string.IsNullOrWhiteSpace(reference) ? null : reference.Trim();
        Months = months;
        Note = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        PaidUntilAfter = paidUntilAfter;
        RecordedAt = recordedAt;
        RecordedBy = recordedBy;
        RecordedByEmail = recordedByEmail;
    }

    public int ClinicId { get; private set; }
    public decimal Amount { get; private set; }
    public DateOnly PaidOn { get; private set; }
    public PaymentMethod Method { get; private set; }
    public string? Reference { get; private set; }
    public int Months { get; private set; }
    public string? Note { get; private set; }

    /// <summary>The clinic's paid-until date right after this payment was recorded.</summary>
    public DateOnly PaidUntilAfter { get; private set; }

    public DateTime RecordedAt { get; private set; }
    public int? RecordedBy { get; private set; }
    public string RecordedByEmail { get; private set; } = null!;
    public DateTime? VoidedAt { get; private set; }
    public int? VoidedBy { get; private set; }
    public string? VoidReason { get; private set; }

    public bool IsVoided => VoidedAt is not null;

    public void Void(string reason, DateTime now, int? voidedBy)
    {
        if (IsVoided)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This payment is already voided.");
        }

        var trimmed = (reason ?? string.Empty).Trim();
        if (trimmed.Length == 0)
        {
            throw new ValidationFailedException(new Dictionary<string, string[]> { ["reason"] = ["Give a reason."] }, "Give a reason.");
        }

        VoidedAt = now;
        VoidedBy = voidedBy;
        VoidReason = trimmed.Length <= NoteMaxLength ? trimmed : trimmed[..NoteMaxLength];
    }
}

/// <summary>
/// A person who runs MediCore (docs/20 §8): separate from every clinic's users, signing in with a
/// password and an authenticator code.
/// </summary>
public class PlatformUser : Entity<int>, IHasRowVersion
{
    public const int EmailMaxLength = 256;
    public const int FullNameMaxLength = 100;

    private PlatformUser()
    {
    }

    public PlatformUser(string email, string fullName, string passwordHash, bool mustChangePassword, DateTime now)
    {
        Email = NormalizeEmail(email);
        FullName = fullName.Trim();
        PasswordHash = passwordHash;
        MustChangePassword = mustChangePassword;
        IsActive = true;
        SecurityStamp = NewStamp();
        CreatedAt = now;
    }

    public string Email { get; private set; } = null!;
    public string FullName { get; private set; } = null!;
    public string PasswordHash { get; private set; } = null!;
    public bool IsActive { get; private set; }
    public bool MustChangePassword { get; private set; }

    /// <summary>The authenticator's secret, encrypted; null until one is set up.</summary>
    public string? TotpSecret { get; private set; }

    /// <summary>A secret offered at sign-in, kept (encrypted) until its first code proves the app has it.</summary>
    public string? PendingTotpSecret { get; private set; }

    public DateTime? TotpEnabledAt { get; private set; }

    /// <summary>The last authenticator time step accepted: the same code never works twice.</summary>
    public long LastTotpStep { get; private set; }

    public string SecurityStamp { get; private set; } = null!;
    public int FailedLoginCount { get; private set; }
    public DateTime? LockoutEndAt { get; private set; }
    public DateTime? LastLoginAt { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public bool HasAuthenticator => TotpSecret is not null;

    public bool IsLockedOut(DateTime utcNow) => LockoutEndAt is { } end && end > utcNow;

    public void Rename(string fullName) => FullName = fullName.Trim();

    public void SetPassword(string passwordHash, bool mustChangePassword)
    {
        PasswordHash = passwordHash;
        MustChangePassword = mustChangePassword;
        FailedLoginCount = 0;
        LockoutEndAt = null;
        RotateSecurityStamp();
    }

    /// <summary>Silent re-hash after the hashing parameters were strengthened; not a password change.</summary>
    public void SetPasswordHashOnly(string passwordHash) => PasswordHash = passwordHash;

    public void OfferAuthenticator(string encryptedSecret) => PendingTotpSecret = encryptedSecret;

    public void EnableAuthenticator(long step, DateTime now)
    {
        TotpSecret = PendingTotpSecret ?? throw new BusinessRuleException(ErrorCodes.InvalidState, "No authenticator is being set up.");
        PendingTotpSecret = null;
        TotpEnabledAt = now;
        LastTotpStep = step;
    }

    public void AcceptCode(long step) => LastTotpStep = step;

    public void ResetAuthenticator()
    {
        TotpSecret = null;
        PendingTotpSecret = null;
        TotpEnabledAt = null;
        LastTotpStep = 0;
        RotateSecurityStamp();
    }

    public void RecordFailure(DateTime now, int maxAttempts, int lockoutMinutes)
    {
        if (IsLockedOut(now))
        {
            return;
        }

        FailedLoginCount++;
        if (maxAttempts > 0 && FailedLoginCount >= maxAttempts)
        {
            FailedLoginCount = 0;
            LockoutEndAt = now.AddMinutes(lockoutMinutes);
        }
    }

    public void RecordSignIn(DateTime now)
    {
        FailedLoginCount = 0;
        LockoutEndAt = null;
        LastLoginAt = now;
    }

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

    public static string NormalizeEmail(string email) => email.Trim().ToLowerInvariant();

    private static string NewStamp() => Guid.NewGuid().ToString("N");
}

/// <summary>A platform user's refresh token: the same rotation and replay rules as a clinic's (RefreshToken).</summary>
public class PlatformRefreshToken : Entity<long>
{
    private PlatformRefreshToken()
    {
    }

    public PlatformRefreshToken(int userId, string tokenHash, Guid familyId, DateTime createdAt, DateTime expiresAt, string? createdByIp)
    {
        UserId = userId;
        TokenHash = tokenHash;
        FamilyId = familyId;
        CreatedAt = createdAt;
        ExpiresAt = expiresAt;
        CreatedByIp = createdByIp is { Length: > 45 } ? createdByIp[..45] : createdByIp;
    }

    public int UserId { get; private set; }
    public string TokenHash { get; private set; } = null!;
    public Guid FamilyId { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public DateTime ExpiresAt { get; private set; }
    public string? CreatedByIp { get; private set; }
    public DateTime? ConsumedAt { get; private set; }
    public DateTime? RevokedAt { get; private set; }
    public string? RevokedReason { get; private set; }
}

/// <summary>One change made in the admin portal, or by the hourly status check ("system").</summary>
public class PlatformAuditEntry : Entity<long>
{
    public const int ActionMaxLength = 60;

    private PlatformAuditEntry()
    {
    }

    public PlatformAuditEntry(DateTime at, int? userId, string userEmail, string action, int? clinicId, string? clinicCode, string? details, string? ipAddress)
    {
        At = at;
        UserId = userId;
        UserEmail = userEmail;
        Action = action;
        ClinicId = clinicId;
        ClinicCode = clinicCode;
        Details = details;
        IpAddress = ipAddress is { Length: > 45 } ? ipAddress[..45] : ipAddress;
    }

    public DateTime At { get; private set; }
    public int? UserId { get; private set; }
    public string UserEmail { get; private set; } = null!;
    public string Action { get; private set; } = null!;
    public int? ClinicId { get; private set; }
    public string? ClinicCode { get; private set; }

    /// <summary>JSON: what changed, before → after.</summary>
    public string? Details { get; private set; }

    public string? IpAddress { get; private set; }
}

/// <summary>The platform's own settings: one row.</summary>
public class PlatformSettings : Entity<int>, IHasRowVersion
{
    public const int CurrencyLength = 3;
    public const int ContactMaxLength = 300;

    private PlatformSettings()
    {
    }

    public PlatformSettings(string currency, int defaultTrialDays, int graceDays, string? closedClinicContact, bool signUpOpen = false)
    {
        Update(currency, defaultTrialDays, graceDays, closedClinicContact, signUpOpen);
    }

    public string Currency { get; private set; } = "PKR";
    public int DefaultTrialDays { get; private set; } = 14;
    public int GraceDays { get; private set; } = 7;

    /// <summary>Shown on a suspended or cancelled clinic's address: who to contact.</summary>
    public string? ClosedClinicContact { get; private set; }

    /// <summary>
    /// Whether anyone may sign up on the website. Off until Medzivo says otherwise, and useless
    /// without a mailbox: the link could not be sent.
    /// </summary>
    public bool SignUpOpen { get; private set; }

    public byte[] RowVersion { get; private set; } = [];

    public void Update(string currency, int defaultTrialDays, int graceDays, string? closedClinicContact, bool signUpOpen = false)
    {
        Currency = currency.Trim().ToUpperInvariant();
        DefaultTrialDays = defaultTrialDays;
        GraceDays = graceDays;
        ClosedClinicContact = string.IsNullOrWhiteSpace(closedClinicContact) ? null : closedClinicContact.Trim();
        SignUpOpen = signUpOpen;
    }
}

/// <summary>The actions written to the platform audit log.</summary>
public static class PlatformAuditActions
{
    public const string SignedIn = "SignedIn";
    public const string SignInFailed = "SignInFailed";
    public const string LockedOut = "LockedOut";
    public const string SignedOut = "SignedOut";
    public const string AuthenticatorEnabled = "AuthenticatorEnabled";
    public const string PasswordChanged = "PasswordChanged";
    public const string RefreshTokenReuse = "RefreshTokenReuse";
    public const string ClinicCreated = "ClinicCreated";
    public const string ClinicAdopted = "ClinicAdopted";
    public const string ClinicUpdated = "ClinicUpdated";
    public const string ClinicSuspended = "ClinicSuspended";
    public const string ClinicResumed = "ClinicResumed";
    public const string ClinicCancelled = "ClinicCancelled";
    public const string TrialExtended = "TrialExtended";
    public const string ClinicAdminPasswordReset = "ClinicAdminPasswordReset";
    public const string PlanRequested = "PlanRequested";
    public const string PlanRequestApproved = "PlanRequestApproved";
    public const string PlanRequestRefused = "PlanRequestRefused";
    public const string ReceivingAccountCreated = "ReceivingAccountCreated";
    public const string ReceivingAccountUpdated = "ReceivingAccountUpdated";
    public const string ReceivingAccountDeleted = "ReceivingAccountDeleted";
    public const string ReceivingAccountShown = "ReceivingAccountShown";
    public const string ReceivingAccountHidden = "ReceivingAccountHidden";
    public const string TransferClaimed = "TransferClaimed";
    public const string TransferAccepted = "TransferAccepted";
    public const string TransferRefused = "TransferRefused";
    public const string SignUpAsked = "SignUpAsked";
    public const string SignUpLinkFailed = "SignUpLinkFailed";
    public const string SignUpCreated = "SignUpCreated";
    public const string SignUpRefused = "SignUpRefused";
    public const string SupportSessionStarted = "SupportSessionStarted";
    public const string SupportSessionEnded = "SupportSessionEnded";
    public const string StatusChanged = "StatusChanged";
    public const string PaymentRecorded = "PaymentRecorded";
    public const string PaymentVoided = "PaymentVoided";
    public const string PlanCreated = "PlanCreated";
    public const string PlanUpdated = "PlanUpdated";
    public const string UserCreated = "PlatformUserCreated";
    public const string UserActivated = "PlatformUserActivated";
    public const string UserDeactivated = "PlatformUserDeactivated";
    public const string UserPasswordReset = "PlatformUserPasswordReset";
    public const string UserAuthenticatorReset = "PlatformUserAuthenticatorReset";
    public const string SettingsUpdated = "SettingsUpdated";
    public const string BackupSettingsUpdated = "BackupSettingsUpdated";
    public const string BackupDestinationCreated = "BackupDestinationCreated";
    public const string BackupDestinationUpdated = "BackupDestinationUpdated";
    public const string BackupDestinationDeleted = "BackupDestinationDeleted";
    public const string BackupDestinationConnected = "BackupDestinationConnected";
    public const string BackupDestinationConnectFailed = "BackupDestinationConnectFailed";
    public const string BackupDestinationDisconnected = "BackupDestinationDisconnected";
    public const string BackupRequested = "BackupRequested";
    public const string BackupDownloaded = "BackupDownloaded";
    public const string StorageConnectorCreated = "StorageConnectorCreated";
    public const string StorageConnectorUpdated = "StorageConnectorUpdated";
    public const string StorageConnectorDeleted = "StorageConnectorDeleted";
    public const string StorageConnectorMadeDefault = "StorageConnectorMadeDefault";
    public const string StorageConnectorEnabled = "StorageConnectorEnabled";
    public const string StorageConnectorDisabled = "StorageConnectorDisabled";
    public const string CheckoutStarted = "CheckoutStarted";
    public const string SubscriptionCancelled = "SubscriptionCancelled";
    public const string EmailSettingsUpdated = "EmailSettingsUpdated";
    public const string EmailTested = "EmailTested";
    public const string EmailEnabled = "EmailEnabled";
    public const string EmailDisabled = "EmailDisabled";
}
