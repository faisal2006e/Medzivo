using MediCore.Domain.Audit;
using MediCore.Domain.Identity;
using MediCore.Domain.People;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MediCore.Infrastructure.Persistence.Configurations;

internal sealed class UserConfiguration : IEntityTypeConfiguration<User>
{
    public void Configure(EntityTypeBuilder<User> builder)
    {
        builder.ToTable("Users");
        builder.Property(u => u.Username).HasMaxLength(User.UsernameMaxLength).IsRequired();
        builder.Property(u => u.FullName).HasMaxLength(User.FullNameMaxLength).IsRequired();
        builder.Property(u => u.Email).HasMaxLength(User.EmailMaxLength);
        builder.Property(u => u.PasswordHash).HasColumnType("text").IsRequired();
        builder.Property(u => u.SecurityStamp).HasColumnType("text").IsRequired();
        builder.Property(u => u.RowVersion).IsConcurrencyToken().HasColumnType("bytea");

        builder.HasIndex(u => u.Username).IsUnique().HasFilter("\"IsDeleted\" = false").HasDatabaseName("UX_Users_Username");
        builder.HasIndex(u => u.Email).IsUnique().HasFilter("\"Email\" IS NOT NULL AND \"IsDeleted\" = false").HasDatabaseName("UX_Users_Email");
        builder.HasIndex(u => u.EmployeeId).IsUnique().HasFilter("\"EmployeeId\" IS NOT NULL AND \"IsDeleted\" = false").HasDatabaseName("UX_Users_EmployeeId");
        builder.HasIndex(u => u.RoleId).HasDatabaseName("IX_Users_RoleId");

        // One MediCore Support account per clinic (docs/27).
        builder.HasIndex(u => u.IsSupport).IsUnique().HasFilter("\"IsSupport\" = true AND \"IsDeleted\" = false").HasDatabaseName("UX_Users_IsSupport");

        builder.HasOne(u => u.Role).WithMany().HasForeignKey(u => u.RoleId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(u => u.Employee).WithMany().HasForeignKey(u => u.EmployeeId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class RoleConfiguration : IEntityTypeConfiguration<Role>
{
    public void Configure(EntityTypeBuilder<Role> builder)
    {
        builder.ToTable("Roles");
        builder.Property(r => r.Name).HasMaxLength(Role.NameMaxLength).IsRequired();
        builder.Property(r => r.Description).HasMaxLength(Role.DescriptionMaxLength);
        builder.HasIndex(r => r.Name).IsUnique().HasFilter("\"IsDeleted\" = false").HasDatabaseName("UX_Roles_Name");

        builder.HasMany(r => r.Permissions).WithOne().HasForeignKey(rp => rp.RoleId).OnDelete(DeleteBehavior.Cascade);
        builder.Navigation(r => r.Permissions).UsePropertyAccessMode(PropertyAccessMode.Field);
        builder.Ignore(r => r.IsSuperAdmin);
    }
}

internal sealed class PermissionConfiguration : IEntityTypeConfiguration<Permission>
{
    public void Configure(EntityTypeBuilder<Permission> builder)
    {
        builder.ToTable("Permissions");
        builder.Property(p => p.Code).HasMaxLength(Permission.CodeMaxLength).IsUnicode(false).IsRequired();
        builder.Property(p => p.Module).HasMaxLength(Permission.ModuleMaxLength).IsRequired();
        builder.Property(p => p.Description).HasMaxLength(Permission.DescriptionMaxLength).IsRequired();
        builder.HasIndex(p => p.Code).IsUnique().HasDatabaseName("UX_Permissions_Code");
    }
}

internal sealed class RolePermissionConfiguration : IEntityTypeConfiguration<RolePermission>
{
    public void Configure(EntityTypeBuilder<RolePermission> builder)
    {
        builder.ToTable("RolePermissions");
        builder.HasKey(rp => new { rp.RoleId, rp.PermissionId });
        builder.HasOne(rp => rp.Permission).WithMany().HasForeignKey(rp => rp.PermissionId).OnDelete(DeleteBehavior.Cascade);
        builder.HasIndex(rp => rp.PermissionId).HasDatabaseName("IX_RolePermissions_PermissionId");
    }
}

internal sealed class RefreshTokenConfiguration : IEntityTypeConfiguration<RefreshToken>
{
    public void Configure(EntityTypeBuilder<RefreshToken> builder)
    {
        builder.ToTable("RefreshTokens");
        builder.Property(t => t.TokenHash).HasColumnType("text").IsRequired();
        builder.Property(t => t.CreatedByIp).HasMaxLength(RefreshToken.IpMaxLength).IsUnicode(false);
        builder.Property(t => t.UserAgent).HasMaxLength(RefreshToken.UserAgentMaxLength);
        builder.Property(t => t.RevokedReason).HasMaxLength(RefreshToken.ReasonMaxLength);
        builder.HasIndex(t => t.TokenHash).IsUnique().HasDatabaseName("UX_RefreshTokens_TokenHash");
        builder.HasIndex(t => t.FamilyId).HasDatabaseName("IX_RefreshTokens_FamilyId");
        builder.HasIndex(t => t.UserId).HasDatabaseName("IX_RefreshTokens_UserId");
        builder.HasIndex(t => t.ExpiresAt).HasDatabaseName("IX_RefreshTokens_ExpiresAt");
        builder.HasOne(t => t.User).WithMany().HasForeignKey(t => t.UserId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class EmployeeConfiguration : IEntityTypeConfiguration<Employee>
{
    public void Configure(EntityTypeBuilder<Employee> builder)
    {
        builder.ToTable("Employees");
        builder.Property(e => e.Code).HasMaxLength(Employee.CodeMaxLength).IsRequired();
        builder.Property(e => e.FullName).HasMaxLength(Employee.FullNameMaxLength).IsRequired();
        builder.Property(e => e.Designation).HasMaxLength(Employee.DesignationMaxLength);
        builder.Property(e => e.Phone).HasMaxLength(Employee.PhoneMaxLength);
        builder.Property(e => e.Email).HasMaxLength(Employee.EmailMaxLength);
        builder.Property(e => e.Address).HasMaxLength(Employee.AddressMaxLength);
        builder.HasIndex(e => e.Code).IsUnique().HasFilter("\"IsDeleted\" = false").HasDatabaseName("UX_Employees_Code");
        builder.HasIndex(e => e.FullName).HasDatabaseName("IX_Employees_FullName");
        builder.HasOne(e => e.Branch).WithMany().HasForeignKey(e => e.BranchId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class AuditLogConfiguration : IEntityTypeConfiguration<AuditLog>
{
    public void Configure(EntityTypeBuilder<AuditLog> builder)
    {
        builder.ToTable("AuditLogs");
        builder.Property(a => a.UserName).HasMaxLength(AuditLog.UserNameMaxLength);
        builder.Property(a => a.Action).HasMaxLength(AuditLog.ActionMaxLength).IsRequired();
        builder.Property(a => a.Module).HasMaxLength(AuditLog.ModuleMaxLength).IsRequired();
        builder.Property(a => a.EntityName).HasMaxLength(AuditLog.EntityNameMaxLength);
        builder.Property(a => a.RecordId).HasMaxLength(AuditLog.RecordIdMaxLength);
        builder.Property(a => a.OldValues).HasColumnType("text");
        builder.Property(a => a.NewValues).HasColumnType("text");
        builder.Property(a => a.IpAddress).HasMaxLength(AuditLog.IpMaxLength).IsUnicode(false);
        builder.Property(a => a.UserAgent).HasMaxLength(AuditLog.UserAgentMaxLength);
        builder.Property(a => a.CorrelationId).HasMaxLength(AuditLog.CorrelationIdMaxLength).IsUnicode(false);
        builder.HasIndex(a => a.Timestamp).HasDatabaseName("IX_AuditLogs_Timestamp");

        // The audit log filtered by action, newest first (docs/18 §4).
        builder.HasIndex(a => new { a.Action, a.Id }).HasDatabaseName("IX_AuditLogs_Action");
        builder.HasIndex(a => new { a.Module, a.RecordId }).HasDatabaseName("IX_AuditLogs_Module_RecordId");
        builder.HasIndex(a => new { a.UserId, a.Timestamp }).HasDatabaseName("IX_AuditLogs_UserId_Timestamp");
        builder.HasOne<User>().WithMany().HasForeignKey(a => a.UserId).OnDelete(DeleteBehavior.Restrict);
    }
}
