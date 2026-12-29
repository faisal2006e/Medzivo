using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Application.Common.Security;

public sealed record DefaultRoleDefinition(string Name, string Description, bool IsSystem, IReadOnlyList<string> Permissions);

/// <summary>
/// The seed roles (spec §2) and what each may do to begin with. Seed defaults only: once a role
/// exists, the clinic's admins own its permissions.
/// </summary>
public static class DefaultRoles
{
    public const string SuperAdmin = Domain.Identity.Role.SuperAdminName;
    public const string ClinicAdmin = "Clinic Admin";
    public const string Doctor = "Doctor";
    public const string Nurse = "Nurse";
    public const string Receptionist = "Receptionist";
    public const string LabTechnician = "Lab Technician";

    public static IReadOnlyList<DefaultRoleDefinition> All { get; } =
    [
        // Super Admin holds every permission implicitly (the check short-circuits); no rows are needed.
        new(SuperAdmin, "Full access. System role: cannot be edited or deleted.", IsSystem: true, []),

        // Runs the clinic. Signing, prescribing and emergency access belong to clinicians.
        new(ClinicAdmin, "Runs the clinic: people, set-up, reports and audit. Does not write or sign clinical records.", IsSystem: false,
        [
            P.Dashboard.View,
            P.Patient.View, P.Patient.Create, P.Patient.Update, P.Patient.Delete, P.Patient.Consent, P.Patient.Portal,
            P.Appointment.View, P.Appointment.Manage,
            P.Clinical.View, P.Prescription.View, P.Lab.View, P.Document.View, P.Document.Upload,
            P.Doctor.Manage, P.Catalog.Manage, P.Catalog.Templates, P.Catalog.LetterPads,
            P.Report.Patients, P.Report.Clinical, P.Report.Laboratory, P.Report.Export, P.Report.Build,
            P.Employee.View, P.Employee.Manage,
            P.User.View, P.User.Create, P.User.Update, P.User.Delete,
            P.Role.View, P.Role.Manage,
            P.Settings.View, P.Settings.Update,
            P.AuditLog.View,
        ]),
        new(Doctor, "Sees patients: consults, prescribes, orders tests and signs.", IsSystem: false,
        [
            P.Dashboard.View,
            P.Patient.View, P.Patient.Create, P.Patient.Update, P.Patient.Consent, P.Patient.Emergency,
            P.Appointment.View, P.Appointment.Manage,
            P.Clinical.View, P.Clinical.Update, P.Clinical.Vitals, P.Clinical.FollowUp,
            P.Encounter.Write, P.Encounter.Sign, P.Encounter.Release,
            P.Prescription.View, P.Prescription.Write, P.Prescription.Sign,
            P.Lab.View, P.Lab.Request, P.Lab.Verify, P.Lab.Release,
            P.Document.View, P.Document.Upload, P.Document.Restricted, P.Document.Release,
            P.Catalog.Templates, P.Catalog.LetterPads,
            P.Report.Patients, P.Report.Clinical, P.Report.Laboratory,
        ]),
        new(Nurse, "Prepares patients: vitals, history, allergies and follow-ups.", IsSystem: false,
        [
            P.Dashboard.View,
            P.Patient.View, P.Patient.Create, P.Patient.Update, P.Patient.Consent, P.Patient.Emergency,
            P.Appointment.View, P.Appointment.Manage,
            P.Clinical.View, P.Clinical.Update, P.Clinical.Vitals, P.Clinical.FollowUp,
            P.Prescription.View, P.Prescription.Dispense,
            P.Lab.View,
            P.Document.View, P.Document.Upload,
        ]),
        new(Receptionist, "Registers patients and books appointments. Sees no clinical record.", IsSystem: false,
        [
            P.Dashboard.View,
            P.Patient.View, P.Patient.Create, P.Patient.Update, P.Patient.Consent, P.Patient.Portal,
            P.Appointment.View, P.Appointment.Manage,
        ]),
        new(LabTechnician, "Collects samples and enters laboratory results.", IsSystem: false,
        [
            P.Dashboard.View,
            P.Patient.View,
            P.Lab.View, P.Lab.Process, P.Lab.Verify,
            P.Report.Laboratory,
        ]),
    ];
}
