using MediCore.Domain.Reports;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MediCore.Infrastructure.Persistence.Configurations;

internal sealed class CustomReportConfiguration : IEntityTypeConfiguration<CustomReport>
{
    public void Configure(EntityTypeBuilder<CustomReport> builder)
    {
        builder.ToTable("CustomReports");
        builder.Property(report => report.Name).HasMaxLength(CustomReport.NameMaxLength).IsRequired();
        builder.Property(report => report.Description).HasMaxLength(CustomReport.DescriptionMaxLength);
        builder.Property(report => report.Source).HasMaxLength(CustomReport.SourceMaxLength).IsRequired();
        // The blueprint: columns, conditions, grouping and the chart, as one JSON document.
        builder.Property(report => report.Blueprint).HasColumnType("text").IsRequired();
        builder.Property(report => report.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        builder.HasIndex(report => report.Name).IsUnique().HasFilter("\"IsDeleted\" = false").HasDatabaseName("UX_CustomReports_Name");
    }
}

internal sealed class ClinicMailboxConfiguration : IEntityTypeConfiguration<ClinicMailbox>
{
    public void Configure(EntityTypeBuilder<ClinicMailbox> builder)
    {
        builder.ToTable("ClinicMailboxes");
        builder.Property(box => box.Host).HasMaxLength(ClinicMailbox.HostMaxLength);
        builder.Property(box => box.Username).HasMaxLength(ClinicMailbox.AddressMaxLength);
        // Encrypted under a key derived from the signing key, as the payment connectors' secrets are.
        builder.Property(box => box.PasswordProtected).HasColumnType("text");
        builder.Property(box => box.FromName).HasMaxLength(ClinicMailbox.NameMaxLength);
        builder.Property(box => box.FromAddress).HasMaxLength(ClinicMailbox.AddressMaxLength);
        builder.Property(box => box.CheckMessage).HasMaxLength(ClinicMailbox.MessageMaxLength);
        builder.Property(box => box.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
    }
}

internal sealed class ReportScheduleConfiguration : IEntityTypeConfiguration<ReportSchedule>
{
    public void Configure(EntityTypeBuilder<ReportSchedule> builder)
    {
        builder.ToTable("ReportSchedules");
        builder.Property(schedule => schedule.Name).HasMaxLength(ReportSchedule.NameMaxLength).IsRequired();
        builder.Property(schedule => schedule.ReportId).HasMaxLength(ReportSchedule.ReportIdMaxLength).IsRequired();
        builder.Property(schedule => schedule.Recipients).HasMaxLength(ReportSchedule.RecipientsMaxLength).IsRequired();
        builder.Property(schedule => schedule.Cc).HasMaxLength(ReportSchedule.RecipientsMaxLength);
        builder.Property(schedule => schedule.Bcc).HasMaxLength(ReportSchedule.RecipientsMaxLength);
        builder.Property(schedule => schedule.Arguments).HasColumnType("text");
        builder.Property(schedule => schedule.DatePreset).HasMaxLength(ReportSchedule.PresetMaxLength);
        builder.Property(schedule => schedule.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        // What the runner asks for every minute: the ones that are due.
        builder.HasIndex(schedule => new { schedule.IsActive, schedule.NextRunUtc }).HasDatabaseName("IX_ReportSchedules_Due");
    }
}

internal sealed class ReportDeliveryConfiguration : IEntityTypeConfiguration<ReportDelivery>
{
    public void Configure(EntityTypeBuilder<ReportDelivery> builder)
    {
        builder.ToTable("ReportDeliveries");
        builder.Property(delivery => delivery.Recipients).HasMaxLength(ReportDelivery.RecipientsMaxLength).IsRequired();
        builder.Property(delivery => delivery.Detail).HasMaxLength(ReportDelivery.DetailMaxLength);
        builder.HasIndex(delivery => new { delivery.ScheduleId, delivery.RunAtUtc }).HasDatabaseName("IX_ReportDeliveries_Schedule");
    }
}

internal sealed class EmailTemplateConfiguration : IEntityTypeConfiguration<MediCore.Domain.Email.EmailTemplate>
{
    public void Configure(EntityTypeBuilder<MediCore.Domain.Email.EmailTemplate> builder)
    {
        builder.ToTable("EmailTemplates");
        builder.Property(template => template.Name).HasMaxLength(MediCore.Domain.Email.EmailTemplate.NameMaxLength).IsRequired();
        builder.Property(template => template.Subject).HasMaxLength(MediCore.Domain.Email.EmailTemplate.SubjectMaxLength).IsRequired();
        // The blocks and the styling, as one JSON document.
        builder.Property(template => template.Body).HasColumnType("text").IsRequired();
        builder.Property(template => template.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        builder.HasIndex(template => new { template.Kind, template.Name }).IsUnique().HasFilter("\"IsDeleted\" = false").HasDatabaseName("UX_EmailTemplates_Name");
    }
}
