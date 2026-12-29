import type { IconName } from '@/components/ui/Icon';
import type { TranslationKey } from '@/i18n';
import { requirementList, type PermissionRequirement } from '@/types/permissions';
import { ROUTES } from './access';

/**
 * The sidebar, as data (docs/05 §3).
 *
 * Each entry declares the permission that shows it — one, or a list of which
 * any one is enough. Groups have no permission of their own: a group shows
 * when at least one child does, and disappears otherwise.
 */
export interface NavItem {
  key: string;
  /** i18n key of the label. */
  label: TranslationKey;
  path: string;
  icon: IconName;
  permission: PermissionRequirement;
  /** Only where Medzivo runs many clinics (docs/20): what one installation has no use for. */
  manyClinicsOnly?: true;
}

export interface NavGroup {
  key: string;
  label: TranslationKey;
  icon: IconName;
  children: NavItem[];
}

export type NavEntry = NavItem | NavGroup;

export function isNavGroup(entry: NavEntry): entry is NavGroup {
  return 'children' in entry;
}

export const NAVIGATION: readonly NavEntry[] = [
  {
    key: 'dashboard',
    label: 'nav.dashboard',
    path: ROUTES.dashboard.path,
    icon: 'dashboard',
    permission: ROUTES.dashboard.permission,
  },
  {
    key: 'patients',
    label: 'nav.patients',
    path: ROUTES.patients.path,
    icon: 'patients',
    permission: ROUTES.patients.permission,
  },
  {
    key: 'appointments',
    label: 'nav.appointments',
    path: ROUTES.appointments.path,
    icon: 'calendar',
    permission: ROUTES.appointments.permission,
  },
  {
    key: 'encounters',
    label: 'nav.encounters',
    path: ROUTES.encounters.path,
    icon: 'clipboardList',
    permission: ROUTES.encounters.permission,
  },
  {
    key: 'prescriptions',
    label: 'nav.prescriptions',
    path: ROUTES.prescriptions.path,
    icon: 'pill',
    permission: ROUTES.prescriptions.permission,
  },
  {
    key: 'vitals',
    label: 'nav.vitals',
    path: ROUTES.vitals.path,
    icon: 'pulse',
    permission: ROUTES.vitals.permission,
  },
  {
    key: 'followUps',
    label: 'nav.followUps',
    path: ROUTES.followUps.path,
    icon: 'clock',
    permission: ROUTES.followUps.permission,
  },
  {
    key: 'labOrders',
    label: 'nav.labOrders',
    path: ROUTES.labOrders.path,
    icon: 'flask',
    permission: ROUTES.labOrders.permission,
  },
  {
    key: 'documents',
    label: 'nav.documents',
    path: ROUTES.documents.path,
    icon: 'folder',
    permission: ROUTES.documents.permission,
  },
  {
    key: 'reports',
    label: 'nav.reports',
    path: ROUTES.reports.path,
    icon: 'chart',
    permission: ROUTES.reports.permission,
  },
  {
    key: 'setup',
    label: 'nav.groups.setup',
    icon: 'sliders',
    children: [
      {
        key: 'doctors',
        label: 'nav.doctors',
        path: ROUTES.doctors.path,
        icon: 'stethoscope',
        permission: ROUTES.doctors.permission,
      },
      {
        key: 'letterPads',
        label: 'nav.letterPads',
        path: ROUTES.letterPads.path,
        icon: 'print',
        permission: ROUTES.letterPads.permission,
      },
      {
        key: 'templates',
        label: 'nav.templates',
        path: ROUTES.templates.path,
        icon: 'list',
        permission: ROUTES.templates.permission,
      },
      {
        key: 'diagnoses',
        label: 'nav.diagnoses',
        path: ROUTES.diagnoses.path,
        icon: 'book',
        permission: ROUTES.diagnoses.permission,
      },
      {
        key: 'medicines',
        label: 'nav.medicines',
        path: ROUTES.medicines.path,
        icon: 'pill',
        permission: ROUTES.medicines.permission,
      },
      {
        key: 'labTests',
        label: 'nav.labTests',
        path: ROUTES.labTests.path,
        icon: 'flask',
        permission: ROUTES.labTests.permission,
      },
    ],
  },
  {
    key: 'people',
    label: 'nav.groups.people',
    icon: 'people',
    children: [
      {
        key: 'employees',
        label: 'nav.employees',
        path: ROUTES.employees.path,
        icon: 'staff',
        permission: ROUTES.employees.permission,
      },
      {
        key: 'users',
        label: 'nav.users',
        path: ROUTES.users.path,
        icon: 'userCheck',
        permission: ROUTES.users.permission,
      },
      {
        key: 'roles',
        label: 'nav.roles',
        path: ROUTES.roles.path,
        icon: 'key',
        permission: ROUTES.roles.permission,
      },
    ],
  },
  {
    key: 'settings',
    label: 'nav.groups.settings',
    icon: 'settings',
    children: [
      {
        key: 'businessSettings',
        label: 'nav.businessSettings',
        path: ROUTES.businessSettings.path,
        icon: 'building',
        permission: ROUTES.businessSettings.permission,
      },
      {
        key: 'regional',
        label: 'nav.regional',
        path: ROUTES.regional.path,
        icon: 'globe',
        permission: ROUTES.regional.permission,
      },
      {
        key: 'branches',
        label: 'nav.branches',
        path: ROUTES.branches.path,
        icon: 'mapPin',
        permission: ROUTES.branches.permission,
      },
      {
        key: 'numbering',
        label: 'nav.numbering',
        path: ROUTES.numbering.path,
        icon: 'barcode',
        permission: ROUTES.numbering.permission,
      },
      {
        key: 'securitySettings',
        label: 'nav.securitySettings',
        path: ROUTES.securitySettings.path,
        icon: 'lock',
        permission: ROUTES.securitySettings.permission,
      },
      {
        key: 'storageSettings',
        label: 'nav.storageSettings',
        path: ROUTES.storageSettings.path,
        icon: 'folderOpen',
        permission: ROUTES.storageSettings.permission,
      },
      {
        key: 'mailboxSettings',
        label: 'nav.mailboxSettings',
        path: ROUTES.mailboxSettings.path,
        icon: 'mail',
        permission: ROUTES.mailboxSettings.permission,
      },
      {
        key: 'emailTemplates',
        label: 'nav.emailTemplates',
        path: ROUTES.emailTemplates.path,
        icon: 'message',
        permission: ROUTES.emailTemplates.permission,
      },
      {
        key: 'subscription',
        label: 'nav.subscription',
        path: ROUTES.subscription.path,
        icon: 'creditCard',
        permission: ROUTES.subscription.permission,
        manyClinicsOnly: true,
      },
      {
        key: 'supportAccess',
        label: 'nav.supportAccess',
        path: ROUTES.supportAccess.path,
        icon: 'shield',
        permission: ROUTES.supportAccess.permission,
        manyClinicsOnly: true,
      },
    ],
  },
  {
    key: 'audit',
    label: 'nav.groups.audit',
    icon: 'history',
    children: [
      {
        key: 'auditLogs',
        label: 'nav.auditLog',
        path: ROUTES.auditLogs.path,
        icon: 'history',
        permission: ROUTES.auditLogs.permission,
      },
      {
        key: 'recordAccesses',
        label: 'nav.recordAccesses',
        path: ROUTES.recordAccesses.path,
        icon: 'eye',
        permission: ROUTES.recordAccesses.permission,
      },
    ],
  },
];

/** A permission check: `useAuth().can`, or a set of granted codes. */
export type PermissionCheck =
  ((requirement: PermissionRequirement) => boolean) | ReadonlySet<string>;

function toPredicate(check: PermissionCheck): (requirement: PermissionRequirement) => boolean {
  if (typeof check === 'function') return check;
  return (requirement) => {
    const list = requirementList(requirement);
    return list.length === 0 || list.some((code) => check.has(code));
  };
}

/**
 * The navigation this user may see: items they lack are gone, and so are groups left empty. Items for
 * many clinics only show with `manyClinics` (the address says Medzivo runs many).
 */
export function filterNavigation(
  entries: readonly NavEntry[],
  check: PermissionCheck,
  { manyClinics = false }: { manyClinics?: boolean } = {},
): NavEntry[] {
  const permitted = toPredicate(check);
  const allowed = (item: NavItem) =>
    (manyClinics || !item.manyClinicsOnly) && permitted(item.permission);
  return entries.flatMap<NavEntry>((entry) => {
    if (!isNavGroup(entry)) return allowed(entry) ? [entry] : [];
    const children = entry.children.filter(allowed);
    return children.length > 0 ? [{ ...entry, children }] : [];
  });
}

/** Every item, groups flattened, in sidebar order. */
export function flattenNavigation(entries: readonly NavEntry[]): NavItem[] {
  return entries.flatMap((entry) => (isNavGroup(entry) ? entry.children : [entry]));
}

/** Where a user with no better landing page goes: the first thing the sidebar shows them. */
export function firstPermittedPath(
  entries: readonly NavEntry[],
  check: PermissionCheck,
): string | null {
  return flattenNavigation(filterNavigation(entries, check))[0]?.path ?? null;
}

/**
 * The nav item a pathname belongs to — longest prefix, so editing a user is
 * still "Users" — with the group that holds it.
 */
export function findActiveNavItem(
  entries: readonly NavEntry[],
  pathname: string,
): { item: NavItem; group: NavGroup | null } | null {
  let best: { item: NavItem; group: NavGroup | null } | null = null;
  const consider = (item: NavItem, group: NavGroup | null) => {
    const matches = pathname === item.path || pathname.startsWith(`${item.path}/`);
    if (matches && (!best || item.path.length > best.item.path.length)) best = { item, group };
  };
  entries.forEach((entry) => {
    if (isNavGroup(entry)) entry.children.forEach((child) => consider(child, entry));
    else consider(entry, null);
  });
  return best;
}
