using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace MediCore.Infrastructure.Platform;

/// <summary>
/// The platform database (docs/20 §5): clinics, plans, payments and the people who run MediCore.
/// Its entities are configured here, inline — never as IEntityTypeConfiguration classes, which
/// AppDbContext picks up from this assembly and would put into every clinic's database.
/// </summary>
public sealed class PlatformDbContext(DbContextOptions<PlatformDbContext> options) : DbContext(options), IPlatformDbContext
{
    public const string MigrationsHistoryTable = "__PlatformMigrationsHistory";

    public DbSet<Clinic> Clinics => Set<Clinic>();
    public DbSet<Plan> Plans => Set<Plan>();
    public DbSet<ClinicPayment> ClinicPayments => Set<ClinicPayment>();
    public DbSet<PlatformUser> PlatformUsers => Set<PlatformUser>();
    public DbSet<PlanChangeRequest> PlanChangeRequests => Set<PlanChangeRequest>();
    public DbSet<ReceivingAccount> ReceivingAccounts => Set<ReceivingAccount>();
    public DbSet<PaymentClaim> PaymentClaims => Set<PaymentClaim>();
    public DbSet<SignUp> SignUps => Set<SignUp>();
    public DbSet<PlatformRefreshToken> PlatformRefreshTokens => Set<PlatformRefreshToken>();
    public DbSet<PlatformAuditEntry> PlatformAudit => Set<PlatformAuditEntry>();
    public DbSet<SupportSession> SupportSessions => Set<SupportSession>();
    public DbSet<PlatformSettings> Settings => Set<PlatformSettings>();
    public DbSet<BackupDestination> BackupDestinations => Set<BackupDestination>();
    public DbSet<BackupSettings> BackupSettings => Set<BackupSettings>();
    public DbSet<BackupRun> BackupRuns => Set<BackupRun>();
    public DbSet<BackupItem> BackupItems => Set<BackupItem>();
    public DbSet<StorageConnector> StorageConnectors => Set<StorageConnector>();
    public DbSet<StorageConnectorClinic> StorageConnectorClinics => Set<StorageConnectorClinic>();
    public DbSet<EmailSettings> EmailSettings => Set<EmailSettings>();

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        foreach (var entry in ChangeTracker.Entries<IHasRowVersion>().Where(e => e.State is EntityState.Added or EntityState.Modified))
        {
            entry.Property(nameof(IHasRowVersion.RowVersion)).CurrentValue = System.Security.Cryptography.RandomNumberGenerator.GetBytes(8);
        }

        try
        {
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        }
        catch (DbUpdateConcurrencyException ex)
        {
            throw new ConflictException(ErrorCodes.ConcurrencyConflict, "Someone else changed this record. Reload it and try again.", new Dictionary<string, object?> { ["entity"] = ex.Entries.Count > 0 ? ex.Entries[0].Metadata.ClrType.Name : null });
        }
    }

    public override int SaveChanges(bool acceptAllChangesOnSuccess) =>
        throw new NotSupportedException("Use SaveChangesAsync: the save pipeline is asynchronous.");

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("platform");

        modelBuilder.Entity<Plan>(plan =>
        {
            plan.ToTable("Plans");
            plan.Property(p => p.Name).HasMaxLength(Plan.NameMaxLength).IsRequired();
            plan.HasIndex(p => p.Name).IsUnique();
            plan.Property(p => p.MonthlyPrice).HasPrecision(18, 4);
            plan.Property(p => p.Description).HasMaxLength(Plan.DescriptionMaxLength);
            plan.Property(p => p.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        });

        modelBuilder.Entity<Clinic>(clinic =>
        {
            clinic.ToTable("Clinics");
            clinic.Property(s => s.Code).HasMaxLength(ClinicCode.MaxLength).IsRequired();
            clinic.HasIndex(s => s.Code).IsUnique();
            clinic.Property(s => s.Name).HasMaxLength(Clinic.NameMaxLength).IsRequired();
            clinic.Property(s => s.DatabaseName).HasMaxLength(Clinic.DatabaseNameMaxLength).IsRequired();
            clinic.HasIndex(s => s.DatabaseName).IsUnique();
            clinic.Property(s => s.Status).HasConversion<string>().HasMaxLength(20);
            clinic.HasIndex(s => s.Status);
            clinic.HasOne(s => s.Plan).WithMany().HasForeignKey(s => s.PlanId).OnDelete(DeleteBehavior.Restrict);
            clinic.Property(s => s.StatusReason).HasMaxLength(Clinic.ReasonMaxLength);
            clinic.Property(s => s.ContactName).HasMaxLength(Clinic.ContactMaxLength);
            clinic.Property(s => s.ContactEmail).HasMaxLength(Clinic.ContactMaxLength);
            clinic.Property(s => s.ContactPhone).HasMaxLength(50);
            clinic.Property(s => s.Notes).HasMaxLength(Clinic.NotesMaxLength);
            clinic.Property(s => s.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        });

        // Sign-ups, what clinics ask for, and the transfers they say they sent.
        modelBuilder.Entity<PlanChangeRequest>(request =>
        {
            request.ToTable("PlanChangeRequests");
            request.Property(r => r.AskedBy).HasMaxLength(PlanChangeRequest.AskedByMaxLength).IsRequired();
            request.Property(r => r.Note).HasMaxLength(PlanChangeRequest.NoteMaxLength);
            request.Property(r => r.DecidedBy).HasMaxLength(PlanChangeRequest.DecidedByMaxLength);
            request.Property(r => r.Decision).HasMaxLength(PlanChangeRequest.NoteMaxLength);
            request.HasIndex(r => new { r.ClinicId, r.Id });
            request.HasIndex(r => r.Status);
            request.HasOne<Clinic>().WithMany().HasForeignKey(r => r.ClinicId).OnDelete(DeleteBehavior.Cascade);
            request.HasOne(r => r.Plan).WithMany().HasForeignKey(r => r.PlanId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<SignUp>(signUp =>
        {
            signUp.ToTable("SignUps");
            signUp.Property(s => s.Code).HasMaxLength(ClinicCode.MaxLength).IsRequired();
            signUp.Property(s => s.BusinessName).HasMaxLength(SignUp.BusinessMaxLength).IsRequired();
            signUp.Property(s => s.ContactName).HasMaxLength(SignUp.ContactMaxLength).IsRequired();
            signUp.Property(s => s.Email).HasMaxLength(SignUp.ContactMaxLength).IsRequired();
            signUp.Property(s => s.Phone).HasMaxLength(50);
            signUp.Property(s => s.Reason).HasMaxLength(SignUp.ReasonMaxLength);
            signUp.Property(s => s.FromIp).HasMaxLength(64);

            // The link is looked up by its hash alone, and only one row can hold a given one.
            signUp.Property(s => s.TokenHash).HasMaxLength(64).IsUnicode(false).IsFixedLength().IsRequired();
            signUp.HasIndex(s => s.TokenHash).IsUnique();

            // Who is still holding an address, and how often one person has asked.
            signUp.HasIndex(s => new { s.Status, s.ExpiresAt });
            signUp.HasIndex(s => new { s.Email, s.AskedAt });
            signUp.HasOne<Plan>().WithMany().HasForeignKey(s => s.PlanId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<ReceivingAccount>(account =>
        {
            account.ToTable("ReceivingAccounts");
            account.Property(a => a.AccountName).HasMaxLength(ReceivingAccount.NameMaxLength).IsRequired();
            account.Property(a => a.BankName).HasMaxLength(ReceivingAccount.NameMaxLength).IsRequired();
            account.Property(a => a.AccountNumber).HasMaxLength(ReceivingAccount.NumberMaxLength).IsRequired();
            account.Property(a => a.Instructions).HasMaxLength(ReceivingAccount.InstructionsMaxLength);
            account.Property(a => a.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        });

        modelBuilder.Entity<PaymentClaim>(claim =>
        {
            claim.ToTable("PaymentClaims");
            claim.Property(c => c.Amount).HasPrecision(18, 4);
            claim.Property(c => c.Reference).HasMaxLength(PaymentClaim.ReferenceMaxLength);
            claim.Property(c => c.Note).HasMaxLength(PaymentClaim.NoteMaxLength);
            claim.Property(c => c.ProofPath).HasMaxLength(PaymentClaim.ProofMaxLength).IsRequired();
            claim.Property(c => c.ClaimedBy).HasMaxLength(PaymentClaim.ByMaxLength).IsRequired();
            claim.Property(c => c.DecidedBy).HasMaxLength(PaymentClaim.ByMaxLength);
            claim.Property(c => c.Decision).HasMaxLength(PaymentClaim.NoteMaxLength);
            claim.HasIndex(c => new { c.ClinicId, c.Id });

            // The portal's queue: what is still waiting, oldest first.
            claim.HasIndex(c => new { c.Status, c.ClaimedAt });
            claim.HasOne<Clinic>().WithMany().HasForeignKey(c => c.ClinicId).OnDelete(DeleteBehavior.Cascade);
            claim.HasOne<Plan>().WithMany().HasForeignKey(c => c.PlanId).OnDelete(DeleteBehavior.Restrict);
            claim.HasOne<ReceivingAccount>().WithMany().HasForeignKey(c => c.AccountId).OnDelete(DeleteBehavior.Restrict);
        });

        // MediCore Support's visits (docs/27): MediCore's own record, not the clinics'.
        modelBuilder.Entity<SupportSession>(visit =>
        {
            visit.ToTable("SupportSessions");
            visit.Property(v => v.StaffEmail).HasMaxLength(SupportSession.StaffEmailMaxLength).IsRequired();
            visit.Property(v => v.StaffName).HasMaxLength(SupportSession.StaffNameMaxLength).IsRequired();
            visit.Property(v => v.Reason).HasMaxLength(SupportSession.ReasonMaxLength).IsRequired();
            visit.Property(v => v.CodeHash).HasMaxLength(SupportSession.CodeHashLength).IsFixedLength().IsUnicode(false).IsRequired();
            visit.Property(v => v.EnteredFromIp).HasMaxLength(SupportSession.IpMaxLength).IsUnicode(false);
            visit.Property(v => v.EndedBy).HasMaxLength(SupportSession.EndedByMaxLength);
            visit.HasIndex(v => v.CodeHash).IsUnique();
            visit.HasIndex(v => new { v.ClinicId, v.Id });
            visit.HasOne<Clinic>().WithMany().HasForeignKey(v => v.ClinicId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<ClinicPayment>(payment =>
        {
            payment.ToTable("ClinicPayments");
            payment.HasOne<Clinic>().WithMany().HasForeignKey(p => p.ClinicId).OnDelete(DeleteBehavior.Restrict);
            payment.HasIndex(p => new { p.ClinicId, p.RecordedAt });
            payment.Property(p => p.Amount).HasPrecision(18, 4);
            payment.Property(p => p.Method).HasConversion<string>().HasMaxLength(20);
            payment.Property(p => p.Reference).HasMaxLength(ClinicPayment.ReferenceMaxLength);
            payment.Property(p => p.Note).HasMaxLength(ClinicPayment.NoteMaxLength);
            payment.Property(p => p.RecordedByEmail).HasMaxLength(PlatformUser.EmailMaxLength).IsRequired();
            payment.Property(p => p.VoidReason).HasMaxLength(ClinicPayment.NoteMaxLength);
        });

        modelBuilder.Entity<PlatformUser>(user =>
        {
            user.ToTable("Users");
            user.Property(u => u.Email).HasMaxLength(PlatformUser.EmailMaxLength).IsRequired();
            user.HasIndex(u => u.Email).IsUnique();
            user.Property(u => u.FullName).HasMaxLength(PlatformUser.FullNameMaxLength).IsRequired();
            user.Property(u => u.PasswordHash).HasMaxLength(256).IsRequired();
            user.Property(u => u.TotpSecret).HasMaxLength(256);
            user.Property(u => u.PendingTotpSecret).HasMaxLength(256);
            user.Property(u => u.SecurityStamp).HasMaxLength(64).IsRequired();
            user.Property(u => u.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        });

        modelBuilder.Entity<PlatformRefreshToken>(token =>
        {
            token.ToTable("RefreshTokens");
            token.HasOne<PlatformUser>().WithMany().HasForeignKey(t => t.UserId).OnDelete(DeleteBehavior.Cascade);
            token.Property(t => t.TokenHash).HasMaxLength(64).IsRequired();
            token.HasIndex(t => t.TokenHash).IsUnique();
            token.HasIndex(t => t.FamilyId);
            token.Property(t => t.CreatedByIp).HasMaxLength(45);
            token.Property(t => t.RevokedReason).HasMaxLength(50);
        });

        modelBuilder.Entity<PlatformAuditEntry>(entry =>
        {
            entry.ToTable("AuditLog");
            entry.Property(a => a.UserEmail).HasMaxLength(PlatformUser.EmailMaxLength).IsRequired();
            entry.Property(a => a.Action).HasMaxLength(PlatformAuditEntry.ActionMaxLength).IsRequired();
            entry.Property(a => a.ClinicCode).HasMaxLength(ClinicCode.MaxLength);
            entry.Property(a => a.IpAddress).HasMaxLength(45);
            entry.HasIndex(a => new { a.ClinicId, a.Id });
            entry.HasIndex(a => new { a.Action, a.Id });
        });

        modelBuilder.Entity<PlatformSettings>(settings =>
        {
            settings.ToTable("Settings");
            settings.Property(s => s.Currency).HasMaxLength(PlatformSettings.CurrencyLength).IsFixedLength().IsRequired();
            settings.Property(s => s.ClosedClinicContact).HasMaxLength(PlatformSettings.ContactMaxLength);
            settings.Property(s => s.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        });

        // ── Backups (docs/25) ─────────────────────────────────────────────
        modelBuilder.Entity<BackupDestination>(destination =>
        {
            destination.ToTable("BackupDestinations", t => t.HasCheckConstraint(
                "CK_BackupDestinations_DeleteAfterDays", $"\"DeleteAfterDays\" BETWEEN 0 AND {BackupDestination.MaxDeleteAfterDays}"));
            destination.Property(d => d.Name).HasMaxLength(BackupDestination.NameMaxLength).IsRequired();
            destination.HasIndex(d => d.Name).IsUnique();
            destination.Property(d => d.Folder).HasMaxLength(BackupDestination.FolderMaxLength).IsRequired();

            // A connector backups go to is in use: it cannot be removed while the destination names it.
            destination.HasOne<StorageConnector>().WithMany().HasForeignKey(d => d.ConnectorId).OnDelete(DeleteBehavior.Restrict);
            destination.Property(d => d.KeyId).HasMaxLength(BackupDestination.KeyIdMaxLength);
            destination.Property(d => d.SecretProtected).HasMaxLength(BackupDestination.ProtectedMaxLength);
            destination.Property(d => d.RefreshTokenProtected).HasMaxLength(BackupDestination.ProtectedMaxLength);
            destination.Property(d => d.Account).HasMaxLength(BackupDestination.AccountMaxLength);
            destination.Property(d => d.PendingStateHash).HasMaxLength(64).IsUnicode(false);
            destination.Property(d => d.PendingVerifierProtected).HasMaxLength(BackupDestination.ProtectedMaxLength);
            destination.Property(d => d.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        });

        modelBuilder.Entity<BackupSettings>(settings =>
        {
            settings.ToTable("BackupSettings", t => t.HasCheckConstraint("CK_BackupSettings_EveryHours", "\"EveryHours\" IN (1, 2, 3, 4, 6, 8, 12, 24)"));
            settings.Property(s => s.FirstAtUtc).HasMaxLength(5).IsUnicode(false).IsFixedLength().IsRequired();
            settings.HasOne<BackupDestination>().WithMany().HasForeignKey(s => s.DestinationId).OnDelete(DeleteBehavior.Restrict);
            settings.Property(s => s.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        });

        modelBuilder.Entity<BackupRun>(run =>
        {
            run.ToTable("BackupRuns", t => t.HasCheckConstraint(
                "CK_BackupRuns_Slot", "(\"Trigger\" = 0 AND \"SlotAt\" IS NOT NULL) OR (\"Trigger\" = 1 AND \"SlotAt\" IS NULL)"));

            // One run per time on the schedule: a second node's insert fails, and it leaves the run to the first.
            run.HasIndex(r => r.SlotAt).IsUnique().HasFilter("\"SlotAt\" IS NOT NULL");
            run.HasIndex(r => new { r.Status, r.CreatedAt });
            run.HasIndex(r => new { r.DestinationId, r.FinishedAt });
            run.Property(r => r.DestinationName).HasMaxLength(BackupDestination.NameMaxLength);
            run.Property(r => r.Prefix).HasMaxLength(BackupRun.PrefixMaxLength);
            run.Property(r => r.Error).HasMaxLength(BackupRun.ErrorMaxLength);

            // A destination deleted later leaves its runs — and their names — behind.
            run.HasOne<BackupDestination>().WithMany().HasForeignKey(r => r.DestinationId).OnDelete(DeleteBehavior.SetNull);

            // The bucket a run's files are in: a connector holding backups is in use, and stays.
            run.HasOne<StorageConnector>().WithMany().HasForeignKey(r => r.ConnectorId).OnDelete(DeleteBehavior.Restrict);
            run.HasMany(r => r.Items).WithOne().HasForeignKey(i => i.RunId).OnDelete(DeleteBehavior.Cascade);
            run.Navigation(r => r.Items).UsePropertyAccessMode(PropertyAccessMode.Field);
        });

        modelBuilder.Entity<BackupItem>(item =>
        {
            item.ToTable("BackupItems");
            item.Property(i => i.ClinicCode).HasMaxLength(ClinicCode.MaxLength);
            item.Property(i => i.DatabaseName).HasMaxLength(BackupItem.DatabaseNameMaxLength);
            item.Property(i => i.Path).HasMaxLength(BackupItem.PathMaxLength);
            item.Property(i => i.RemoteId).HasMaxLength(BackupItem.RemoteIdMaxLength);
            item.Property(i => i.Sha256).HasMaxLength(64).IsUnicode(false).IsFixedLength();
            item.Property(i => i.Error).HasMaxLength(BackupItem.ErrorMaxLength);
            item.HasIndex(i => new { i.RunId, i.Kind, i.ClinicId });
        });

        modelBuilder.Entity<StorageConnector>(connector =>
        {
            connector.ToTable("StorageConnectors");
            connector.Property(c => c.Name).HasMaxLength(StorageConnector.NameMaxLength).IsRequired();
            connector.HasIndex(c => c.Name).IsUnique();
            connector.Property(c => c.ServiceUrl).HasMaxLength(StorageConnector.ServiceUrlMaxLength);
            connector.Property(c => c.Region).HasMaxLength(StorageConnector.RegionMaxLength);
            connector.Property(c => c.Bucket).HasMaxLength(StorageConnector.BucketMaxLength).IsRequired();
            connector.Property(c => c.RootFolder).HasMaxLength(StorageConnector.FolderMaxLength).IsRequired();
            connector.Property(c => c.KeyId).HasMaxLength(StorageConnector.KeyIdMaxLength);
            connector.Property(c => c.SecretProtected).HasMaxLength(StorageConnector.ProtectedMaxLength);
            connector.Property(c => c.LastTestMessage).HasMaxLength(StorageConnector.TestMessageMaxLength);
            connector.Property(c => c.RowVersion).IsConcurrencyToken().HasColumnType("bytea");

            // One default: new files go to one place.
            connector.HasIndex(c => c.IsDefault).IsUnique().HasFilter("\"IsDefault\" = true").HasDatabaseName("UX_StorageConnectors_IsDefault");
        });

        modelBuilder.Entity<StorageConnectorClinic>(use =>
        {
            use.ToTable("StorageConnectorClinics");
            use.HasIndex(u => new { u.ConnectorId, u.ClinicId }).IsUnique();
            use.HasOne<StorageConnector>().WithMany().HasForeignKey(u => u.ConnectorId).OnDelete(DeleteBehavior.Restrict);
            use.HasOne<Clinic>().WithMany().HasForeignKey(u => u.ClinicId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<EmailSettings>(email =>
        {
            email.ToTable("EmailSettings");
            email.Property(e => e.Host).HasMaxLength(MediCore.Domain.Platform.EmailSettings.HostMaxLength);
            email.Property(e => e.Username).HasMaxLength(MediCore.Domain.Platform.EmailSettings.AddressMaxLength);
            email.Property(e => e.PasswordProtected).HasMaxLength(MediCore.Domain.Platform.EmailSettings.ProtectedMaxLength);
            email.Property(e => e.FromName).HasMaxLength(MediCore.Domain.Platform.EmailSettings.NameMaxLength);
            email.Property(e => e.FromAddress).HasMaxLength(MediCore.Domain.Platform.EmailSettings.AddressMaxLength);
            email.Property(e => e.AdminAddress).HasMaxLength(MediCore.Domain.Platform.EmailSettings.AddressMaxLength);
            email.Property(e => e.CheckMessage).HasMaxLength(MediCore.Domain.Platform.EmailSettings.MessageMaxLength);
            email.Property(e => e.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        });

    }
}

/// <summary>Lets <c>dotnet ef</c> build the platform model without starting the API.</summary>
internal sealed class PlatformDesignTimeDbContextFactory : IDesignTimeDbContextFactory<PlatformDbContext>
{
    public PlatformDbContext CreateDbContext(string[] args)
    {
        var connectionString = Environment.GetEnvironmentVariable("MediCore_PLATFORM_DESIGN_CONNECTION")
            ?? "Host=localhost;Port=5544;Database=medicore_platform;Username=medicore";
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseNpgsql(connectionString, sql => sql.MigrationsHistoryTable(PlatformDbContext.MigrationsHistoryTable, "platform"))
            .Options;
        return new PlatformDbContext(options);
    }
}
