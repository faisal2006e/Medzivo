import { matchPath } from 'react-router';
import { P, type Permission, meetsRequirement, type PermissionRequirement } from '@/types/permissions';

/**
 * Every routable page and the permission it needs — the one table the router,
 * the navigation and the post-login redirect all read, so they cannot disagree
 * about what `/people/users/new` requires.
 *
 * An empty requirement means "any signed-in user". Later phases add rows here
 * (and a nav entry in `navigation.ts`); nothing else changes.
 */
export interface RouteAccess {
  path: string;
  permission: PermissionRequirement;
}

const ANY_SIGNED_IN: PermissionRequirement = [];

/** Settings lists: readable with Settings.View, writable with Settings.Update (docs/05 §2). */
const SETTINGS_LIST: PermissionRequirement = [P.Settings.View, P.Settings.Update];

/** The reports: any report permission opens the catalogue, which lists what the user may run. */
const ANY_REPORT: readonly Permission[] = [
  P.Report.Patients,
  P.Report.Clinical,
  P.Report.Laboratory,
  P.Report.Build,
];

export const ROUTES = {
  dashboard: { path: '/dashboard', permission: P.Dashboard.View },

  // Patients and their visits.
  patients: { path: '/patients', permission: P.Patient.View },
  patientNew: { path: '/patients/new', permission: P.Patient.Create },
  patientView: { path: '/patients/:id', permission: P.Patient.View },
  patientEdit: { path: '/patients/:id/edit', permission: P.Patient.Update },
  /** A letter about this patient; `?encounterId=` when it is written in a visit. Writing one signs it. */
  letterNew: { path: '/patients/:id/letters/new', permission: P.Encounter.Sign },
  appointments: { path: '/appointments', permission: P.Appointment.View },

  // The clinical record.
  encounters: { path: '/consultations', permission: P.Clinical.View },
  encounterView: { path: '/consultations/:id', permission: P.Clinical.View },
  vitals: { path: '/vitals', permission: P.Clinical.View },
  followUps: { path: '/follow-ups', permission: P.Clinical.View },
  prescriptions: { path: '/prescriptions', permission: P.Prescription.View },
  prescriptionNew: { path: '/prescriptions/new', permission: P.Prescription.Write },
  prescriptionView: { path: '/prescriptions/:id', permission: P.Prescription.View },
  labOrders: { path: '/laboratory', permission: P.Lab.View },
  labOrderView: { path: '/laboratory/:id', permission: P.Lab.View },
  documents: { path: '/documents', permission: P.Document.View },

  // Clinical setup.
  doctors: { path: '/setup/doctors', permission: P.Doctor.Manage },
  diagnoses: { path: '/setup/diagnoses', permission: P.Catalog.Manage },
  medicines: { path: '/setup/medicines', permission: P.Catalog.Manage },
  labTests: { path: '/setup/lab-tests', permission: P.Catalog.Manage },
  templates: { path: '/setup/templates', permission: P.Catalog.Templates },
  templateNew: { path: '/setup/templates/new', permission: P.Catalog.Templates },
  templateEdit: { path: '/setup/templates/:id', permission: P.Catalog.Templates },
  /** The doctors' letter pads, drawn by hand. */
  letterPads: { path: '/setup/letter-pads', permission: P.Catalog.LetterPads },

  // Reports (docs/16 §1): a report the user may not run answers "not available" inside the viewer.
  reports: { path: '/reports', permission: ANY_REPORT },
  // The builder's own pages sit above the viewer's `:reportId`, which is why they are declared first.
  reportBuilder: { path: '/reports/builder', permission: P.Report.Build },
  reportDesigner: { path: '/reports/builder/:reportId', permission: P.Report.Build },
  // Scheduling a report is exporting it on a timer (docs/32 §6).
  reportSchedules: { path: '/reports/schedules', permission: P.Report.Export },
  reportView: { path: '/reports/:reportId', permission: ANY_REPORT },

  employees: { path: '/people/employees', permission: P.Employee.View },
  employeeNew: { path: '/people/employees/new', permission: P.Employee.Manage },
  employeeEdit: { path: '/people/employees/:id/edit', permission: P.Employee.Manage },
  users: { path: '/people/users', permission: P.User.View },
  userNew: { path: '/people/users/new', permission: P.User.Create },
  userEdit: { path: '/people/users/:id/edit', permission: P.User.Update },
  roles: { path: '/people/roles', permission: P.Role.View },
  roleNew: { path: '/people/roles/new', permission: P.Role.Manage },
  roleView: { path: '/people/roles/:id', permission: P.Role.View },

  // Settings: readable with Settings.View, changeable with Settings.Update.
  regional: { path: '/settings/regional', permission: SETTINGS_LIST },
  branches: { path: '/settings/branches', permission: SETTINGS_LIST },
  businessSettings: { path: '/settings/business', permission: SETTINGS_LIST },
  securitySettings: { path: '/settings/security', permission: SETTINGS_LIST },
  storageSettings: { path: '/settings/storage', permission: SETTINGS_LIST },
  mailboxSettings: { path: '/settings/mailbox', permission: SETTINGS_LIST },
  emailTemplates: { path: '/settings/email-templates', permission: SETTINGS_LIST },
  emailDesigner: { path: '/settings/email-templates/:templateId', permission: SETTINGS_LIST },
  /** The clinic's plan and payments — with many clinics only. */
  subscription: { path: '/settings/subscription', permission: SETTINGS_LIST },
  /** Medzivo Support's visits (docs/27) — with many clinics only. */
  supportAccess: { path: '/settings/support', permission: SETTINGS_LIST },
  numbering: { path: '/settings/numbering', permission: SETTINGS_LIST },

  auditLogs: { path: '/audit-logs', permission: P.AuditLog.View },
  /** Who opened which patient's record, and why. */
  recordAccesses: { path: '/record-access', permission: P.AuditLog.View },

  profile: { path: '/profile', permission: ANY_SIGNED_IN },
} as const satisfies Record<string, RouteAccess>;

export type RouteKey = keyof typeof ROUTES;

/** Fills a route's `:params`. */
export function routePath(key: RouteKey, params: Record<string, string | number> = {}): string {
  return ROUTES[key].path.replace(/:([A-Za-z]+)/g, (_, name: string) =>
    encodeURIComponent(String(params[name] ?? '')),
  );
}

// Static routes before parameterised ones: `/people/roles/new` is the new-role
// page, not a role whose id is "new".
const BY_SPECIFICITY: RouteAccess[] = Object.values<RouteAccess>(ROUTES).toSorted(
  (a, b) => Number(a.path.includes(':')) - Number(b.path.includes(':')),
);

/** The route a pathname opens, or null for a path no page answers (a 404). */
export function findRoute(pathname: string): RouteAccess | null {
  const path = pathname.split(/[?#]/)[0] || '/';
  return (
    BY_SPECIFICITY.find((route) => matchPath({ path: route.path, end: true }, path) !== null) ??
    null
  );
}

/** The key of the route a pathname opens, or null for a path no page answers. */
export function findRouteKey(pathname: string): RouteKey | null {
  const route = findRoute(pathname);
  if (!route) return null;
  return (Object.keys(ROUTES) as RouteKey[]).find((key) => ROUTES[key] === route) ?? null;
}

/** Whether `path` names a page these permissions may open. Unknown paths are not permitted. */
export function isPathPermitted(path: string, granted: ReadonlySet<string>): boolean {
  const route = findRoute(path);
  return route !== null && meetsRequirement(granted, route.permission);
}
