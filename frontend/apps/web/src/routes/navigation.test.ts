import { describe, expect, it } from 'vitest';
import { P } from '@/types/permissions';
import {
  filterNavigation,
  findActiveNavItem,
  firstPermittedPath,
  flattenNavigation,
  isNavGroup,
  NAVIGATION,
  type NavEntry,
} from './navigation';

/** A `can` like the auth context's, holding Role.View only. */
function canViewRolesOnly(requirement: string | readonly string[]): boolean {
  return (typeof requirement === 'string' ? [requirement] : requirement).includes(P.Role.View);
}

const keys = (entries: NavEntry[]) =>
  entries.map((entry) =>
    isNavGroup(entry)
      ? `${entry.key}:[${entry.children.map((child) => child.key).join(',')}]`
      : entry.key,
  );

describe('navigation config', () => {
  it('shows everything to a user holding every permission', () => {
    const all = new Set(Object.values(P).flatMap((module) => Object.values(module) as string[]));
    expect(keys(filterNavigation(NAVIGATION, all))).toEqual([
      'dashboard',
      'patients',
      'appointments',
      'encounters',
      'prescriptions',
      'vitals',
      'followUps',
      'labOrders',
      'documents',
      'reports',
      'setup:[doctors,letterPads,templates,diagnoses,medicines,labTests]',
      'people:[employees,users,roles]',
      'settings:[businessSettings,regional,branches,numbering,securitySettings,storageSettings,mailboxSettings,emailTemplates]',
      'audit:[auditLogs,recordAccesses]',
    ]);
  });

  it('keeps only the items the user may open', () => {
    expect(keys(filterNavigation(NAVIGATION, new Set([P.User.View])))).toEqual(['people:[users]']);
  });

  it('drops a group left with no visible children', () => {
    expect(keys(filterNavigation(NAVIGATION, new Set([P.Dashboard.View, P.Encounter.Sign])))).toEqual([
      'dashboard',
    ]);
    expect(filterNavigation(NAVIGATION, new Set([P.Encounter.Sign]))).toEqual([]);
  });

  it('treats a permission list as any-of', () => {
    const entries: NavEntry[] = [
      {
        key: 'reports',
        label: 'nav.dashboard',
        icon: 'report',
        children: [
          {
            key: 'visits',
            label: 'nav.users',
            path: '/reports/visits',
            icon: 'report',
            permission: [P.Report.Patients, P.Report.Clinical],
          },
          {
            key: 'tests',
            label: 'nav.roles',
            path: '/reports/tests',
            icon: 'flask',
            permission: [P.Report.Laboratory],
          },
        ],
      },
    ];
    expect(keys(filterNavigation(entries, new Set([P.Report.Clinical])))).toEqual([
      'reports:[visits]',
    ]);
    expect(filterNavigation(entries, new Set([P.Report.Export]))).toEqual([]);
  });

  it('accepts the auth context predicate as well as a set', () => {
    expect(keys(filterNavigation(NAVIGATION, canViewRolesOnly))).toEqual(['people:[roles]']);
  });

  it('flattens groups in sidebar order and finds the first permitted page', () => {
    expect(flattenNavigation(NAVIGATION).map((item) => item.path)).toEqual([
      '/dashboard',
      '/patients',
      '/appointments',
      '/consultations',
      '/prescriptions',
      '/vitals',
      '/follow-ups',
      '/laboratory',
      '/documents',
      '/reports',
      '/setup/doctors',
      '/setup/letter-pads',
      '/setup/templates',
      '/setup/diagnoses',
      '/setup/medicines',
      '/setup/lab-tests',
      '/people/employees',
      '/people/users',
      '/people/roles',
      '/settings/business',
      '/settings/regional',
      '/settings/branches',
      '/settings/numbering',
      '/settings/security',
      '/settings/storage',
      '/settings/mailbox',
      '/settings/email-templates',
      '/settings/subscription',
      '/settings/support',
      '/audit-logs',
      '/record-access',
    ]);
    expect(firstPermittedPath(NAVIGATION, new Set([P.Role.View]))).toBe('/people/roles');
    expect(firstPermittedPath(NAVIGATION, new Set())).toBeNull();
  });

  it('offers the subscription and Medzivo Support visits only where Medzivo runs many clinics', () => {
    const settings = new Set([P.Settings.View]);
    expect(keys(filterNavigation(NAVIGATION, settings, { manyClinics: true }))).toEqual([
      'settings:[businessSettings,regional,branches,numbering,securitySettings,storageSettings,mailboxSettings,emailTemplates,subscription,supportAccess]',
    ]);
    const alone = keys(filterNavigation(NAVIGATION, settings)).join();
    expect(alone).not.toContain('supportAccess');
    expect(alone).not.toContain('subscription');
  });

  it('shows the settings screens to a user who may only view settings, or only change them', () => {
    expect(keys(filterNavigation(NAVIGATION, new Set([P.Settings.View])))).toEqual([
      'settings:[businessSettings,regional,branches,numbering,securitySettings,storageSettings,mailboxSettings,emailTemplates]',
    ]);
    expect(keys(filterNavigation(NAVIGATION, new Set([P.Settings.Update])))).toEqual([
      'settings:[businessSettings,regional,branches,numbering,securitySettings,storageSettings,mailboxSettings,emailTemplates]',
    ]);
  });

  it('marks the section a nested page belongs to (longest prefix)', () => {
    expect(findActiveNavItem(NAVIGATION, '/people/users/7/edit')?.item.key).toBe('users');
    expect(findActiveNavItem(NAVIGATION, '/people/users/7/edit')?.group?.key).toBe('people');
    expect(findActiveNavItem(NAVIGATION, '/dashboard')?.group).toBeNull();
    expect(findActiveNavItem(NAVIGATION, '/people/usersx')).toBeNull();
    expect(findActiveNavItem(NAVIGATION, '/consultations/5')?.item.key).toBe('encounters');
    expect(findActiveNavItem(NAVIGATION, '/consultations/5')?.group).toBeNull();
    expect(findActiveNavItem(NAVIGATION, '/patients/12/edit')?.item.key).toBe('patients');
  });

  it('keeps the clinical record away from the front desk', () => {
    const desk = new Set([P.Patient.View, P.Patient.Create, P.Appointment.View, P.Appointment.Manage]);
    expect(keys(filterNavigation(NAVIGATION, desk))).toEqual(['patients', 'appointments']);
  });

  it('shows a laboratory technician the laboratory only', () => {
    expect(keys(filterNavigation(NAVIGATION, new Set([P.Lab.View, P.Lab.Process])))).toEqual([
      'labOrders',
    ]);
  });

  it('shows the reports to anyone with a report permission, and the audit log to its readers', () => {
    for (const permission of [
      P.Report.Patients,
      P.Report.Clinical,
      P.Report.Laboratory,
    ]) {
      expect(keys(filterNavigation(NAVIGATION, new Set([permission])))).toEqual(['reports']);
    }
    expect(filterNavigation(NAVIGATION, new Set([P.Report.Export]))).toEqual([]);
    expect(findActiveNavItem(NAVIGATION, '/reports/diagnoses')?.item.key).toBe('reports');
    expect(keys(filterNavigation(NAVIGATION, new Set([P.AuditLog.View])))).toEqual([
      'audit:[auditLogs,recordAccesses]',
    ]);
  });
});
