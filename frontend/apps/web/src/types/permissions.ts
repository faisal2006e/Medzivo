/**
 * The permission catalog (docs/06 §3), mirrored from the server's `Permissions.cs`.
 *
 * The client never decides security — the API enforces every permission. These
 * constants exist so a typo in a route guard or a `<Can>` is a type error rather
 * than a button that silently never shows.
 */
export const P = {
  Dashboard: {
    View: 'Dashboard.View',
  },
  Patient: {
    View: 'Patient.View',
    Create: 'Patient.Create',
    Update: 'Patient.Update',
    Delete: 'Patient.Delete',
    Consent: 'Patient.Consent',
    Portal: 'Patient.Portal',
    Emergency: 'Patient.Emergency',
  },
  Appointment: {
    View: 'Appointment.View',
    Manage: 'Appointment.Manage',
  },
  Clinical: {
    View: 'Clinical.View',
    Update: 'Clinical.Update',
    Vitals: 'Clinical.Vitals',
    FollowUp: 'Clinical.FollowUp',
  },
  Encounter: {
    Write: 'Encounter.Write',
    Sign: 'Encounter.Sign',
    Release: 'Encounter.Release',
  },
  Prescription: {
    View: 'Prescription.View',
    Write: 'Prescription.Write',
    Sign: 'Prescription.Sign',
    Dispense: 'Prescription.Dispense',
  },
  Lab: {
    View: 'Lab.View',
    Request: 'Lab.Request',
    Process: 'Lab.Process',
    Verify: 'Lab.Verify',
    Release: 'Lab.Release',
  },
  Document: {
    View: 'Document.View',
    Upload: 'Document.Upload',
    Restricted: 'Document.Restricted',
    Release: 'Document.Release',
    Delete: 'Document.Delete',
  },
  Doctor: {
    Manage: 'Doctor.Manage',
  },
  Catalog: {
    Manage: 'Catalog.Manage',
    Templates: 'Catalog.Templates',
    LetterPads: 'Catalog.LetterPads',
  },
  Report: {
    Patients: 'Report.Patients',
    Clinical: 'Report.Clinical',
    Laboratory: 'Report.Laboratory',
    Export: 'Report.Export',
    Build: 'Report.Build',
  },
  Employee: {
    View: 'Employee.View',
    Manage: 'Employee.Manage',
  },
  User: {
    View: 'User.View',
    Create: 'User.Create',
    Update: 'User.Update',
    Delete: 'User.Delete',
  },
  Role: {
    View: 'Role.View',
    Manage: 'Role.Manage',
  },
  Settings: {
    View: 'Settings.View',
    Update: 'Settings.Update',
  },
  AuditLog: {
    View: 'AuditLog.View',
  },
} as const;

type Leaves<T> = T extends string ? T : { [K in keyof T]: Leaves<T[K]> }[keyof T];

/** Every permission code the client knows about. */
export type Permission = Leaves<typeof P>;

/** One permission, or a list of which ANY one is enough. */
export type PermissionRequirement = Permission | readonly Permission[];

/** Normalises a requirement to its any-of list. */
export function requirementList(requirement: PermissionRequirement): readonly Permission[] {
  return typeof requirement === 'string' ? [requirement] : requirement;
}

/**
 * The single any-of check every guard, nav entry and `<Can>` goes through.
 *
 * An empty list is "no permission needed" — the way a route open to any
 * signed-in user (the profile page) is declared.
 */
export function meetsRequirement(
  granted: ReadonlySet<string>,
  requirement: PermissionRequirement,
): boolean {
  const list = requirementList(requirement);
  return list.length === 0 || list.some((code) => granted.has(code));
}
