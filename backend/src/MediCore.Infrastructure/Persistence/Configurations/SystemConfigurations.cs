using MediCore.Domain.Identity;
using MediCore.Domain.Clinics;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MediCore.Infrastructure.Persistence.Configurations;

internal sealed class BranchConfiguration : IEntityTypeConfiguration<Branch>
{
    public void Configure(EntityTypeBuilder<Branch> builder)
    {
        builder.ToTable("Branches");
        builder.Property(l => l.Code).HasMaxLength(Branch.CodeMaxLength).IsRequired();
        builder.Property(l => l.Name).HasMaxLength(Branch.NameMaxLength).IsRequired();
        builder.Property(l => l.Address).HasMaxLength(Branch.AddressMaxLength);
        builder.Property(l => l.Phone).HasMaxLength(Branch.PhoneMaxLength);
        builder.HasIndex(l => l.Code).IsUnique().HasFilter("\"IsDeleted\" = false").HasDatabaseName("UX_Branches_Code");

        // "One default branch" is a filtered unique index.
        builder.HasIndex(l => l.IsDefault).IsUnique().HasFilter("\"IsDefault\" = true AND \"IsDeleted\" = false").HasDatabaseName("UX_Branches_IsDefault");
    }
}

internal sealed class FileStoreConfiguration : IEntityTypeConfiguration<FileStore>
{
    public void Configure(EntityTypeBuilder<FileStore> builder)
    {
        builder.ToTable("FileStores");
        builder.Property(s => s.ServiceUrl).HasMaxLength(FileStore.ServiceUrlMaxLength);
        builder.Property(s => s.Region).HasMaxLength(FileStore.RegionMaxLength);
        builder.Property(s => s.Bucket).HasMaxLength(FileStore.BucketMaxLength).IsRequired();
        builder.Property(s => s.Folder).HasMaxLength(FileStore.FolderMaxLength).IsRequired();
        builder.Property(s => s.KeyId).HasColumnType("text");
        builder.Property(s => s.SecretProtected).HasColumnType("text");
        builder.Property(s => s.LastTestMessage).HasMaxLength(FileStore.TestMessageMaxLength);
        builder.Property(s => s.RowVersion).IsConcurrencyToken().HasColumnType("bytea");

        // One bucket in use at a time: new files go to one place.
        builder.HasIndex(s => s.IsActive).IsUnique().HasFilter("\"IsActive\" = true").HasDatabaseName("UX_FileStores_IsActive");
    }
}

internal sealed class SettingConfiguration : IEntityTypeConfiguration<Setting>
{
    public void Configure(EntityTypeBuilder<Setting> builder)
    {
        builder.ToTable("Settings");
        builder.HasKey(s => s.Key);
        builder.Property(s => s.Key).HasMaxLength(Setting.KeyMaxLength);
        builder.Property(s => s.Value).HasColumnType("text").IsRequired();
        builder.Property(s => s.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        builder.HasOne<User>().WithMany().HasForeignKey(s => s.UpdatedBy).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class DocumentSequenceConfiguration : IEntityTypeConfiguration<DocumentSequence>
{
    public void Configure(EntityTypeBuilder<DocumentSequence> builder)
    {
        builder.ToTable("DocumentSequences", t =>
        {
            t.HasCheckConstraint("CK_DocumentSequences_Padding", $"\"Padding\" <= {DocumentSequence.MaxPadding}");
            t.HasCheckConstraint("CK_DocumentSequences_NextNumber", "\"NextNumber\" >= 1");
        });
        builder.Property(d => d.Prefix).HasMaxLength(DocumentSequence.PrefixMaxLength).IsRequired();
        builder.HasIndex(d => d.DocumentType).IsUnique().HasDatabaseName("UX_DocumentSequences_DocumentType");
    }
}

internal sealed class UserPreferenceConfiguration : IEntityTypeConfiguration<UserPreference>
{
    public void Configure(EntityTypeBuilder<UserPreference> builder)
    {
        builder.ToTable("UserPreferences");
        builder.Property(p => p.Key).HasMaxLength(UserPreference.KeyMaxLength).IsRequired();
        builder.Property(p => p.Value).HasColumnType("text").IsRequired();

        // One system default (UserId NULL) per key: NULLs count as equal here.
        builder.HasIndex(p => new { p.UserId, p.Key }).IsUnique().AreNullsDistinct(false).HasDatabaseName("UX_UserPreferences_UserId_Key");
        builder.HasOne<User>().WithMany().HasForeignKey(p => p.UserId).OnDelete(DeleteBehavior.Restrict);
    }
}
