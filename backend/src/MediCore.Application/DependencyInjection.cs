using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Reports;
using MediCore.Application.Features.Audit;
using MediCore.Application.Features.Identity;
using MediCore.Application.Features.People;
using MediCore.Application.Features.Platform;
using MediCore.Application.Features.Reports;
using MediCore.Application.Features.Reports.Builder;
using MediCore.Application.Features.Reports.Schedules;
using MediCore.Application.Features.Settings;
using FluentValidation;
using Microsoft.Extensions.DependencyInjection;

namespace MediCore.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddValidatorsFromAssembly(typeof(DependencyInjection).Assembly, ServiceLifetime.Singleton, includeInternalTypes: true);
        services.AddMemoryCache();
        services.AddSingleton(TimeProvider.System);

        // Grids: every definition is validated once, at startup, by the registry.
        services.AddSingleton<GridDefinition>(UsersGrid.Definition);
        services.AddSingleton<GridDefinition>(RolesGrid.Definition);
        services.AddSingleton<GridDefinition>(EmployeesGrid.Definition);
        services.AddSingleton<GridDefinition>(BranchesGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Patients.PatientsGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Patients.RecordAccessGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Appointments.AppointmentsGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Encounters.EncountersGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Encounters.VitalsGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Encounters.FollowUpsGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Prescriptions.PrescriptionsGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Laboratory.LabOrdersGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Documents.DocumentsGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.LetterPads.LetterPadsGrid.Definition);
        services.AddSingleton<GridDefinition>(Features.Catalogs.CatalogGrids.Diagnoses);
        services.AddSingleton<GridDefinition>(Features.Catalogs.CatalogGrids.Medicines);
        services.AddSingleton<GridDefinition>(Features.Catalogs.CatalogGrids.LabTests);
        services.AddSingleton<GridDefinition>(Features.Catalogs.CatalogGrids.Templates);
        services.AddSingleton<GridDefinition>(Features.Catalogs.CatalogGrids.Doctors);
        services.AddSingleton<GridDefinition>(AuditLogsGrid.Definition);
        services.AddSingleton<GridRegistry>();
        services.AddScoped<GridService>();
        services.AddScoped<GridColumnAccessService>();

        services.AddSettings();
        services.AddScoped<AuthService>();
        services.AddScoped<UserService>();
        services.AddScoped<RoleService>();
        services.AddScoped<EmployeeService>();
        services.AddScoped<BranchService>();
        services.AddScoped<RegionalService>();

        // The clinical record.
        services.AddScoped<Features.Patients.RecordKeeper>();
        services.AddScoped<Features.Patients.PatientService>();
        services.AddScoped<Features.Patients.PatientRecordService>();
        services.AddScoped<Features.Appointments.AppointmentService>();
        services.AddScoped<Features.Encounters.EncounterService>();
        services.AddScoped<Features.Encounters.VitalsService>();
        services.AddScoped<Features.Encounters.FollowUpService>();
        services.AddScoped<Features.Prescriptions.PrescriptionService>();
        services.AddScoped<Features.Laboratory.LabOrderService>();
        services.AddScoped<Features.Documents.DocumentService>();
        services.AddScoped<Features.Documents.LinkedFileService>();
        services.AddScoped<Features.Documents.LetterService>();
        services.AddScoped<Features.Catalogs.CatalogService>();
        services.AddScoped<Features.Catalogs.DoctorService>();
        services.AddScoped<Features.LetterPads.LetterPadService>();
        services.AddScoped<Features.Printing.PrintService>();
        services.AddScoped<Features.Portal.PortalService>();

        services.AddScoped<AuditLogService>();
        services.AddScoped<NumberingService>();
        services.AddScoped<BusinessLogoService>();

        // Reports (docs/16 §1): one registration each; the catalogue is checked at startup.
        services.AddScoped<IReport, PatientRegisterReport>();
        services.AddScoped<IReport, PatientDemographicsReport>();
        services.AddScoped<IReport, AppointmentsByDoctorReport>();
        services.AddScoped<IReport, FollowUpsDueReport>();
        services.AddScoped<IReport, ConsultationsDailyReport>();
        services.AddScoped<IReport, ConsultationsByDoctorReport>();
        services.AddScoped<IReport, UnsignedConsultationsReport>();
        services.AddScoped<IReport, DiagnosesReport>();
        services.AddScoped<IReport, MedicinesPrescribedReport>();
        services.AddScoped<IReport, LabTestsReport>();
        services.AddScoped<IReport, LabTurnaroundReport>();
        services.AddScoped<IReport, AbnormalResultsReport>();
        services.AddScoped<ReportsService>();
        services.AddScoped<ReportLookupService>();
        services.AddScoped<DashboardService>();

        // The clinic's own reports (docs/32): the tables they may be built on, and the blueprints.
        services.AddScoped<IReportSource, PatientsSource>();
        services.AddScoped<IReportSource, AppointmentsSource>();
        services.AddScoped<IReportSource, EncountersSource>();
        services.AddScoped<IReportSource, PrescribedSource>();
        services.AddScoped<IReportSource, LabResultsSource>();
        services.AddScoped<ReportSourceRegistry>();
        services.AddScoped<CustomReportService>();
        services.AddScoped<IBuiltReports>(provider => provider.GetRequiredService<CustomReportService>());

        // Reports that send themselves (docs/32 §6): the clinic's mailbox, the schedules, the runner.
        services.AddScoped<ClinicMailService>();
        services.AddScoped<ReportScheduleService>();
        services.AddScoped<ReportScheduleRunner>();

        // The emails a clinic designed (docs/33).
        services.AddScoped<Features.Platform.Email.EmailService>();
        services.AddScoped<Features.Email.EmailTemplateService>();

        // The MediCore platform (docs/20): used only in Multi mode, where the platform database exists.
        services.AddScoped<HostService>();
        services.AddScoped<IPlatformAudit, PlatformAudit>();
        services.AddScoped<PlatformAuthService>();
        services.AddScoped<ClinicService>();
        services.AddScoped<PlanService>();
        services.AddScoped<SubscriptionService>();
        services.AddScoped<Features.Platform.Payments.ReceivingAccountService>();
        services.AddScoped<Features.Platform.Payments.BankTransferService>();
        services.AddScoped<Common.Abstractions.IPlatformMail, Features.Platform.Email.PlatformMail>();
        services.AddScoped<Features.Platform.SignUps.SignUpService>();
        services.AddScoped<PlatformUserService>();
        services.AddScoped<PlatformOverviewService>();
        services.AddScoped<ClinicStatusChecker>();
        // Support visits live in the platform database, which one clinic per installation does not have.
        services.AddScoped<SupportVisitService>();
        services.AddScoped<ISupportVisits>(sp =>
            sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<PlatformOptions>>().Value.IsMulti
                ? sp.GetRequiredService<SupportVisitService>()
                : NoSupportVisits.Instance);
        services.AddScoped<Features.Platform.Backups.BackupService>();
        services.AddScoped<Features.Platform.Storage.StorageConnectorService>();
        services.AddScoped<Features.Settings.Storage.ClinicStorageService>();
        return services;
    }
}
