namespace MediCore.Application.Common.Security;

/// <summary>A permission as defined in code. Synced into the Permissions table at startup.</summary>
public sealed record PermissionDefinition(string Code, string Module, string Description);

/// <summary>
/// The permission catalog. Codes are <c>Module.Action</c> and are stable forever: roles and audit
/// rows reference them. Add new permissions here only.
/// </summary>
public static class Permissions
{
    public static class Dashboard
    {
        public const string View = "Dashboard.View";
    }

    public static class Patient
    {
        public const string View = "Patient.View";
        public const string Create = "Patient.Create";
        public const string Update = "Patient.Update";
        public const string Delete = "Patient.Delete";
        public const string Consent = "Patient.Consent";
        public const string Portal = "Patient.Portal";
        public const string Emergency = "Patient.Emergency";
    }

    public static class Appointment
    {
        public const string View = "Appointment.View";
        public const string Manage = "Appointment.Manage";
    }

    /// <summary>The clinical record: history, allergies, conditions, vitals, consultations, follow-ups.</summary>
    public static class Clinical
    {
        public const string View = "Clinical.View";
        public const string Update = "Clinical.Update";
        public const string Vitals = "Clinical.Vitals";
        public const string FollowUp = "Clinical.FollowUp";
    }

    public static class Encounter
    {
        public const string Write = "Encounter.Write";
        public const string Sign = "Encounter.Sign";
        public const string Release = "Encounter.Release";
    }

    public static class Prescription
    {
        public const string View = "Prescription.View";
        public const string Write = "Prescription.Write";
        public const string Sign = "Prescription.Sign";
        public const string Dispense = "Prescription.Dispense";
    }

    public static class Lab
    {
        public const string View = "Lab.View";
        public const string Request = "Lab.Request";
        public const string Process = "Lab.Process";
        public const string Verify = "Lab.Verify";
        public const string Release = "Lab.Release";
    }

    public static class Document
    {
        public const string View = "Document.View";
        public const string Upload = "Document.Upload";
        public const string Restricted = "Document.Restricted";
        public const string Release = "Document.Release";
        public const string Delete = "Document.Delete";
    }

    public static class Doctor
    {
        public const string Manage = "Doctor.Manage";
    }

    public static class Catalog
    {
        public const string Manage = "Catalog.Manage";
        public const string Templates = "Catalog.Templates";
        public const string LetterPads = "Catalog.LetterPads";
    }

    public static class Report
    {
        public const string Patients = "Report.Patients";
        public const string Clinical = "Report.Clinical";
        public const string Laboratory = "Report.Laboratory";
        public const string Export = "Report.Export";

        /// <summary>Building the clinic's own reports. Running one needs the source's own permission.</summary>
        public const string Build = "Report.Build";
    }

    public static class Employee
    {
        public const string View = "Employee.View";
        public const string Manage = "Employee.Manage";
    }

    public static class User
    {
        public const string View = "User.View";
        public const string Create = "User.Create";
        public const string Update = "User.Update";
        public const string Delete = "User.Delete";
    }

    public static class Role
    {
        public const string View = "Role.View";
        public const string Manage = "Role.Manage";
    }

    public static class Settings
    {
        public const string View = "Settings.View";
        public const string Update = "Settings.Update";
    }

    public static class AuditLog
    {
        public const string View = "AuditLog.View";
    }

    /// <summary>Module names used to group the catalog in the role editor.</summary>
    public static class Modules
    {
        public const string Dashboard = "Dashboard";
        public const string Patients = "Patients";
        public const string Appointments = "Appointments";
        public const string Clinical = "Clinical record";
        public const string Prescriptions = "Prescriptions";
        public const string Laboratory = "Laboratory";
        public const string Documents = "Documents";
        public const string Setup = "Clinical setup";
        public const string Reports = "Reports";
        public const string People = "People";
        public const string System = "System";
    }

    public static IReadOnlyList<PermissionDefinition> All { get; } =
    [
        new(Dashboard.View, Modules.Dashboard, "View the dashboard"),

        new(Patient.View, Modules.Patients, "Find patients and see their contact details"),
        new(Patient.Create, Modules.Patients, "Register patients"),
        new(Patient.Update, Modules.Patients, "Edit patients' details and photographs"),
        new(Patient.Delete, Modules.Patients, "Remove patients registered by mistake"),
        new(Patient.Consent, Modules.Patients, "Record and withdraw consents"),
        new(Patient.Portal, Modules.Patients, "Give patients access to the portal"),
        new(Patient.Emergency, Modules.Patients, "Open a patient's records at every branch in an emergency"),

        new(Appointment.View, Modules.Appointments, "View appointments"),
        new(Appointment.Manage, Modules.Appointments, "Book, move, check in and cancel appointments"),

        new(Clinical.View, Modules.Clinical, "Read histories, allergies, vitals and consultations"),
        new(Clinical.Update, Modules.Clinical, "Record history, allergies and conditions"),
        new(Clinical.Vitals, Modules.Clinical, "Record vital signs"),
        new(Clinical.FollowUp, Modules.Clinical, "Plan follow-ups and mark them as done"),
        new(Encounter.Write, Modules.Clinical, "Start and write consultations"),
        new(Encounter.Sign, Modules.Clinical, "Sign and amend one's own consultations"),
        new(Encounter.Release, Modules.Clinical, "Release consultations and prescriptions to patients"),

        new(Prescription.View, Modules.Prescriptions, "View and print prescriptions"),
        new(Prescription.Write, Modules.Prescriptions, "Draft prescriptions"),
        new(Prescription.Sign, Modules.Prescriptions, "Sign and cancel one's own prescriptions"),
        new(Prescription.Dispense, Modules.Prescriptions, "Mark prescriptions as dispensed"),

        new(Lab.View, Modules.Laboratory, "View laboratory orders and results"),
        new(Lab.Request, Modules.Laboratory, "Request and cancel laboratory tests"),
        new(Lab.Process, Modules.Laboratory, "Collect samples and enter results"),
        new(Lab.Verify, Modules.Laboratory, "Verify results someone else entered"),
        new(Lab.Release, Modules.Laboratory, "Release verified results to patients"),

        new(Document.View, Modules.Documents, "Open clinical documents"),
        new(Document.Upload, Modules.Documents, "Upload clinical documents"),
        new(Document.Restricted, Modules.Documents, "Open and set restricted documents"),
        new(Document.Release, Modules.Documents, "Verify documents and release them to patients"),
        new(Document.Delete, Modules.Documents, "Remove clinical documents"),

        new(Doctor.Manage, Modules.Setup, "Add and edit doctors and their signatures"),
        new(Catalog.Manage, Modules.Setup, "Manage diagnoses, medicines and laboratory tests"),
        new(Catalog.Templates, Modules.Setup, "Manage consultation templates"),
        new(Catalog.LetterPads, Modules.Setup, "Design doctors' letter pads"),

        new(Report.Patients, Modules.Reports, "Run patient and appointment reports"),
        new(Report.Clinical, Modules.Reports, "Run consultation, diagnosis and prescription reports"),
        new(Report.Laboratory, Modules.Reports, "Run laboratory reports"),
        new(Report.Export, Modules.Reports, "Export and print reports and lists"),
        new(Report.Build, Modules.Reports, "Build the clinic's own reports"),

        new(Employee.View, Modules.People, "View employees"),
        new(Employee.Manage, Modules.People, "Add, edit and delete employees"),
        new(User.View, Modules.People, "View users"),
        new(User.Create, Modules.People, "Add users"),
        new(User.Update, Modules.People, "Edit users, their branches and roles; reset passwords; turn accounts on and off"),
        new(User.Delete, Modules.People, "Delete users"),
        new(Role.View, Modules.People, "View roles and their permissions"),
        new(Role.Manage, Modules.People, "Create, edit and delete roles and change their permissions"),

        new(Settings.View, Modules.System, "View settings"),
        new(Settings.Update, Modules.System, "Change settings, branches, numbering, email and storage"),
        new(AuditLog.View, Modules.System, "View the audit log and who opened which record"),
    ];

    private static readonly HashSet<string> Codes = All.Select(p => p.Code).ToHashSet(StringComparer.Ordinal);

    public static bool IsDefined(string code) => Codes.Contains(code);
}
