import { lazy, type ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import type { TranslationKey } from '@/i18n';
import { findRouteKey, ROUTES, type RouteKey } from './access';
import { RequirePermission } from './RequirePermission';

/*
 * Every page is its own chunk, loaded when first opened — and only after its
 * permission check passed, so a user who may not open a page never downloads it.
 */
const DashboardPage = lazy(() => import('@/features/dashboard/pages/DashboardPage'));
const PatientListPage = lazy(() => import('@/features/patients/pages/PatientListPage'));
const PatientFormPage = lazy(() => import('@/features/patients/pages/PatientFormPage'));
const PatientPage = lazy(() => import('@/features/patients/pages/PatientPage'));
const LetterPage = lazy(() => import('@/features/patients/pages/LetterPage'));
const AppointmentListPage = lazy(() => import('@/features/appointments/AppointmentListPage'));
const EncounterListPage = lazy(() => import('@/features/encounters/pages/EncounterListPage'));
const EncounterPage = lazy(() => import('@/features/encounters/pages/EncounterPage'));
const VitalsListPage = lazy(() => import('@/features/vitals/VitalsListPage'));
const FollowUpListPage = lazy(() => import('@/features/followUps/FollowUpListPage'));
const PrescriptionListPage = lazy(() => import('@/features/prescriptions/pages/PrescriptionListPage'));
const PrescriptionPage = lazy(() => import('@/features/prescriptions/pages/PrescriptionPage'));
const LabOrderListPage = lazy(() => import('@/features/laboratory/pages/LabOrderListPage'));
const LabOrderPage = lazy(() => import('@/features/laboratory/pages/LabOrderPage'));
const DocumentListPage = lazy(() => import('@/features/documents/DocumentListPage'));
const DoctorListPage = lazy(() => import('@/features/doctors/DoctorListPage'));
const DiagnosisListPage = lazy(() => import('@/features/catalogs/DiagnosisListPage'));
const MedicineListPage = lazy(() => import('@/features/catalogs/MedicineListPage'));
const LabTestListPage = lazy(() => import('@/features/catalogs/LabTestListPage'));
const TemplateListPage = lazy(() => import('@/features/templates/pages/TemplateListPage'));
const TemplateFormPage = lazy(() => import('@/features/templates/pages/TemplateFormPage'));
const LetterPadsPage = lazy(() => import('@/features/letterPads/pages/LetterPadsPage'));
const ReportsPage = lazy(() => import('@/features/reports/pages/ReportsPage'));
const ReportBuilderPage = lazy(() => import('@/features/reports/builder/pages/ReportBuilderPage'));
const ReportDesignerPage = lazy(() => import('@/features/reports/builder/pages/ReportDesignerPage'));
const ReportSchedulesPage = lazy(() => import('@/features/reports/schedules/pages/ReportSchedulesPage'));
const ReportViewerPage = lazy(() => import('@/features/reports/pages/ReportViewerPage'));
const EmployeeListPage = lazy(() => import('@/features/people/employees/pages/EmployeeListPage'));
const EmployeeFormPage = lazy(() => import('@/features/people/employees/pages/EmployeeFormPage'));
const UserListPage = lazy(() => import('@/features/people/users/pages/UserListPage'));
const UserFormPage = lazy(() => import('@/features/people/users/pages/UserFormPage'));
const RoleListPage = lazy(() => import('@/features/people/roles/pages/RoleListPage'));
const RoleFormPage = lazy(() => import('@/features/people/roles/pages/RoleFormPage'));
const RegionalSettingsPage = lazy(() => import('@/features/settings/regional/RegionalSettingsPage'));
const BranchListPage = lazy(() => import('@/features/settings/branches/BranchListPage'));
const BusinessSettingsPage = lazy(() => import('@/features/settings/business/BusinessSettingsPage'));
const SecuritySettingsPage = lazy(() => import('@/features/settings/security/SecuritySettingsPage'));
const StorageSettingsPage = lazy(() => import('@/features/settings/storage/StorageSettingsPage'));
const MailboxSettingsPage = lazy(() => import('@/features/settings/mailbox/MailboxSettingsPage'));
const EmailTemplatesPage = lazy(() => import('@/features/email/pages/EmailTemplatesPage'));
const EmailDesignerPage = lazy(() => import('@/features/email/pages/EmailDesignerPage'));
const SubscriptionPage = lazy(() => import('@/features/settings/subscription/SubscriptionPage'));
const SupportAccessPage = lazy(() => import('@/features/settings/support/SupportAccessPage'));
const NumberingPage = lazy(() => import('@/features/settings/numbering/NumberingPage'));
const AuditLogPage = lazy(() => import('@/features/audit/pages/AuditLogPage'));
const RecordAccessPage = lazy(() => import('@/features/audit/pages/RecordAccessPage'));
const ProfilePage = lazy(() => import('@/features/profile/pages/ProfilePage'));

/** A BackOffice screen: what a tab can hold. */
export interface Screen {
  /** Its row in `ROUTES` — the path and the permission that opens it. */
  key: RouteKey;
  /** The tab's label until the page names it (a record's name, a document number). */
  title: TranslationKey;
  element: ReactNode;
}

/**
 * The BackOffice's screens, in one table (docs/05 §2).
 *
 * The router, the tab strip and the tab host all read it, so they cannot
 * disagree about what `/patients/:id/edit` is or what it is called. Adding a
 * screen is a row here, a row in `ROUTES` and, for a list, a sidebar entry.
 */
export const SCREENS: readonly Screen[] = [
  { key: 'dashboard', title: 'nav.dashboard', element: <DashboardPage /> },
  { key: 'patients', title: 'nav.patients', element: <PatientListPage /> },
  { key: 'patientNew', title: 'patients.new', element: <PatientFormPage /> },
  { key: 'patientView', title: 'patients.one', element: <PatientPage /> },
  { key: 'patientEdit', title: 'patients.edit', element: <PatientFormPage /> },
  { key: 'letterNew', title: 'letters.write', element: <LetterPage /> },
  { key: 'appointments', title: 'nav.appointments', element: <AppointmentListPage /> },
  { key: 'encounters', title: 'nav.encounters', element: <EncounterListPage /> },
  { key: 'encounterView', title: 'encounters.one', element: <EncounterPage /> },
  { key: 'vitals', title: 'nav.vitals', element: <VitalsListPage /> },
  { key: 'followUps', title: 'nav.followUps', element: <FollowUpListPage /> },
  { key: 'prescriptions', title: 'nav.prescriptions', element: <PrescriptionListPage /> },
  { key: 'prescriptionNew', title: 'prescriptions.new', element: <PrescriptionPage /> },
  { key: 'prescriptionView', title: 'prescriptions.one', element: <PrescriptionPage /> },
  { key: 'labOrders', title: 'nav.labOrders', element: <LabOrderListPage /> },
  { key: 'labOrderView', title: 'labOrders.one', element: <LabOrderPage /> },
  { key: 'documents', title: 'nav.documents', element: <DocumentListPage /> },
  { key: 'doctors', title: 'nav.doctors', element: <DoctorListPage /> },
  { key: 'diagnoses', title: 'nav.diagnoses', element: <DiagnosisListPage /> },
  { key: 'medicines', title: 'nav.medicines', element: <MedicineListPage /> },
  { key: 'labTests', title: 'nav.labTests', element: <LabTestListPage /> },
  { key: 'templates', title: 'nav.templates', element: <TemplateListPage /> },
  { key: 'templateNew', title: 'templates.new', element: <TemplateFormPage /> },
  { key: 'templateEdit', title: 'templates.one', element: <TemplateFormPage /> },
  { key: 'letterPads', title: 'nav.letterPads', element: <LetterPadsPage /> },
  { key: 'reports', title: 'nav.reports', element: <ReportsPage /> },
  { key: 'reportBuilder', title: 'reports.builder.title', element: <ReportBuilderPage /> },
  { key: 'reportDesigner', title: 'reports.builder.title', element: <ReportDesignerPage /> },
  { key: 'reportSchedules', title: 'reports.schedules.title', element: <ReportSchedulesPage /> },
  { key: 'reportView', title: 'reports.one', element: <ReportViewerPage /> },
  { key: 'employees', title: 'nav.employees', element: <EmployeeListPage /> },
  { key: 'employeeNew', title: 'employees.new', element: <EmployeeFormPage /> },
  { key: 'employeeEdit', title: 'employees.edit', element: <EmployeeFormPage /> },
  { key: 'users', title: 'nav.users', element: <UserListPage /> },
  { key: 'userNew', title: 'users.new', element: <UserFormPage /> },
  { key: 'userEdit', title: 'users.edit', element: <UserFormPage /> },
  { key: 'roles', title: 'nav.roles', element: <RoleListPage /> },
  { key: 'roleNew', title: 'roles.new', element: <RoleFormPage /> },
  { key: 'roleView', title: 'roles.view', element: <RoleFormPage /> },
  { key: 'regional', title: 'nav.regional', element: <RegionalSettingsPage /> },
  { key: 'branches', title: 'nav.branches', element: <BranchListPage /> },
  { key: 'businessSettings', title: 'nav.businessSettings', element: <BusinessSettingsPage /> },
  { key: 'securitySettings', title: 'nav.securitySettings', element: <SecuritySettingsPage /> },
  { key: 'storageSettings', title: 'nav.storageSettings', element: <StorageSettingsPage /> },
  { key: 'mailboxSettings', title: 'nav.mailboxSettings', element: <MailboxSettingsPage /> },
  { key: 'emailTemplates', title: 'nav.emailTemplates', element: <EmailTemplatesPage /> },
  { key: 'emailDesigner', title: 'nav.emailTemplates', element: <EmailDesignerPage /> },
  { key: 'subscription', title: 'nav.subscription', element: <SubscriptionPage /> },
  { key: 'supportAccess', title: 'nav.supportAccess', element: <SupportAccessPage /> },
  { key: 'numbering', title: 'nav.numbering', element: <NumberingPage /> },
  { key: 'auditLogs', title: 'nav.auditLog', element: <AuditLogPage /> },
  { key: 'recordAccesses', title: 'nav.recordAccesses', element: <RecordAccessPage /> },
  { key: 'profile', title: 'profile.title', element: <ProfilePage /> },
];

const BY_KEY = new Map(SCREENS.map((screen) => [screen.key, screen]));

/**
 * The screens as routes, each behind its permission — rendered once per open
 * tab, against that tab's own location (see `TabHost`).
 */
export const backOfficeRoutes: RouteObject[] = SCREENS.map((screen) => ({
  path: ROUTES[screen.key].path,
  element: (
    <RequirePermission permission={ROUTES[screen.key].permission}>
      {screen.element}
    </RequirePermission>
  ),
}));

/** The screen a pathname opens, or null when it is not a BackOffice screen. */
export function screenForPath(pathname: string): Screen | null {
  const key = findRouteKey(pathname);
  return key ? (BY_KEY.get(key) ?? null) : null;
}

/** Trailing slashes are noise, and they would open a second tab for one screen. */
export function normalisePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}
