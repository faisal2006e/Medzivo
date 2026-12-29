/**
 * Endpoint paths, relative to the API client's `baseURL` (`/api`).
 *
 * That includes the `apiUrl` handed to a grid: the grid issues its requests
 * through the same client (via its HTTP adapter), so `/users` — never
 * `/api/users`, which would become `/api/api/users`. Constants rather than
 * inline strings so that mistake is made once, here, if at all.
 */
const id = (value: number | string) => encodeURIComponent(String(value));

/** The endpoints every master list shares (docs/12 §2): grid, lookup, record, activate/deactivate. */
function master(base: string) {
  return {
    LIST: base,
    LOOKUP: `${base}/lookup`,
    DETAIL: (recordId: number | string) => `${base}/${id(recordId)}`,
    ACTIVATE: (recordId: number | string) => `${base}/${id(recordId)}/activate`,
    DEACTIVATE: (recordId: number | string) => `${base}/${id(recordId)}/deactivate`,
  };
}

/** A clinical record and what can be done to it: `ACTION(12, 'sign')` → `/encounters/12/sign`. */
function record(base: string) {
  return {
    LIST: base,
    DETAIL: (recordId: number) => `${base}/${recordId}`,
    ACTION: (recordId: number, action: string) => `${base}/${recordId}/${action}`,
  };
}

export const API = {
  AUTH: {
    LOGIN: '/auth/login',
    REFRESH: '/auth/refresh',
    LOGOUT: '/auth/logout',
    ME: '/auth/me',
    CHANGE_PASSWORD: '/auth/change-password',
    /** Anonymous: opens a Medzivo Support visit with the code from its link (docs/27). */
    SUPPORT: '/auth/support',
    /** The authenticator app: a new secret, switching it on with a code, removing it with the password. */
    MFA_SETUP: '/auth/mfa/setup',
    MFA_ENABLE: '/auth/mfa/enable',
    MFA_REMOVE: '/auth/mfa/remove',
  },

  /** The clinic's own subscription: its plan, asking for another, and paying for one. */
  SUBSCRIPTION: {
    GET: '/subscription',
    REQUEST: '/subscription/request',
    WITHDRAW: (requestId: number | string) => `/subscription/request/${id(requestId)}/withdraw`,
    /** Says a bank transfer was sent, with the slip (multipart). */
    TRANSFER: '/subscription/transfer',
    SLIP: (claimId: number | string) => `/subscription/transfer/${id(claimId)}/slip`,
  },

  /** Medzivo Support's visits to the clinic (docs/27): GET Settings.View, end with Settings.Update. */
  SUPPORT_SESSIONS: {
    LIST: '/support-sessions',
    END: (sessionId: number | string) => `/support-sessions/${id(sessionId)}/end`,
  },
  USERS: {
    LIST: '/users',
    LOOKUP: '/users/lookup',
    DETAIL: (userId: number | string) => `/users/${id(userId)}`,
    ACTIVATE: (userId: number | string) => `/users/${id(userId)}/activate`,
    DEACTIVATE: (userId: number | string) => `/users/${id(userId)}/deactivate`,
    RESET_PASSWORD: (userId: number | string) => `/users/${id(userId)}/reset-password`,
    RESET_AUTHENTICATOR: (userId: number | string) => `/users/${id(userId)}/reset-authenticator`,
  },
  ROLES: {
    LIST: '/roles',
    LOOKUP: '/roles/lookup',
    DETAIL: (roleId: number | string) => `/roles/${id(roleId)}`,
    PERMISSIONS: (roleId: number | string) => `/roles/${id(roleId)}/permissions`,
  },
  PERMISSIONS: {
    CATALOG: '/permissions',
  },
  EMPLOYEES: {
    LIST: '/employees',
    LOOKUP: '/employees/lookup',
    DETAIL: (employeeId: number | string) => `/employees/${id(employeeId)}`,
    ACTIVATE: (employeeId: number | string) => `/employees/${id(employeeId)}/activate`,
    DEACTIVATE: (employeeId: number | string) => `/employees/${id(employeeId)}/deactivate`,
  },

  BRANCHES: {
    ...master('/branches'),
    SET_DEFAULT: (branchId: number | string) => `/branches/${id(branchId)}/set-default`,
  },

  /* ── The clinical record ──────────────────────────────────────────────── */

  PATIENTS: {
    ...master('/patients'),
    PHOTO: (patientId: number) => `/patients/${patientId}/photo`,
    BACKGROUND: (patientId: number) => `/patients/${patientId}/background`,
    ALLERGIES: (patientId: number) => `/patients/${patientId}/allergies`,
    TIMELINE: (patientId: number) => `/patients/${patientId}/timeline`,
    VITALS: (patientId: number) => `/patients/${patientId}/vitals`,
    /** One list of the background: `history`, `allergies` or `conditions`. */
    ENTRIES: (patientId: number, kind: string) => `/patients/${patientId}/${kind}`,
    ENTRY: (patientId: number, kind: string, entryId: number) =>
      `/patients/${patientId}/${kind}/${entryId}`,
    CONSENTS: (patientId: number) => `/patients/${patientId}/consents`,
    WITHDRAW_CONSENT: (patientId: number, consentId: number) =>
      `/patients/${patientId}/consents/${consentId}/withdraw`,
    EMERGENCY: (patientId: number) => `/patients/${patientId}/emergency-access`,
    PORTAL: (patientId: number) => `/patients/${patientId}/portal`,
  },
  APPOINTMENTS: {
    LIST: '/appointments',
    DETAIL: (appointmentId: number) => `/appointments/${appointmentId}`,
    CHECK_IN: (appointmentId: number) => `/appointments/${appointmentId}/check-in`,
    CANCEL: (appointmentId: number) => `/appointments/${appointmentId}/cancel`,
  },
  ENCOUNTERS: record('/encounters'),
  VITALS: { LIST: '/vitals', VOID: (vitalId: number) => `/vitals/${vitalId}/void` },
  FOLLOW_UPS: {
    LIST: '/follow-ups',
    DETAIL: (followUpId: number) => `/follow-ups/${followUpId}`,
    CLOSE: (followUpId: number) => `/follow-ups/${followUpId}/close`,
  },
  PRESCRIPTIONS: record('/prescriptions'),
  PRESCRIPTIONS_WRITING: '/prescriptions/writing',
  LAB_ORDERS: {
    ...record('/lab-orders'),
    NOTICES: '/lab-orders/notices',
    TREND: '/lab-orders/trend',
    RESULTS: (orderId: number) => `/lab-orders/${orderId}/results`,
  },
  DOCUMENTS: record('/documents'),
  LETTERS: { LIST: '/letters', WITHDRAW: (letterId: number) => `/letters/${letterId}/withdraw` },
  /** Everything a page on a doctor's letter pad says. */
  PRINT: (kind: string, recordId: number) => `/print/${id(kind)}/${recordId}`,
  /** Grid `record-accesses`: who opened which record (AuditLog.View). */
  RECORD_ACCESSES: '/record-accesses',

  /* ── Clinical setup ───────────────────────────────────────────────────── */

  DOCTORS: {
    ...master('/doctors'),
    MINE: '/doctors/mine',
    SIGNATURE: (doctorId: number) => `/doctors/${doctorId}/signature`,
  },
  DIAGNOSES: master('/catalog/diagnoses'),
  MEDICINES: { ...master('/catalog/medicines'), SEARCH: '/catalog/medicines/search' },
  LAB_TESTS: master('/catalog/lab-tests'),
  TEMPLATES: {
    LIST: '/catalog/templates',
    IN_USE: '/catalog/templates/in-use',
    DETAIL: (templateId: number) => `/catalog/templates/${templateId}`,
  },
  PRESCRIPTION_TEMPLATES: {
    LIST: '/catalog/prescription-templates',
    DETAIL: (templateId: number) => `/catalog/prescription-templates/${templateId}`,
  },
  LETTER_PADS: {
    LIST: '/letter-pads',
    DETAIL: (padId: number) => `/letter-pads/${padId}`,
    DEFAULT: (padId: number) => `/letter-pads/${padId}/default`,
    PICTURES: '/letter-pads/pictures',
  },

  /** The patient's own pages: their own cookie, their own records. */
  PORTAL: {
    LOGIN: '/portal/login',
    LOGOUT: '/portal/logout',
    ME: '/portal/me',
    CHANGE_PASSWORD: '/portal/change-password',
    CONTACT: '/portal/contact',
    OVERVIEW: '/portal/overview',
    RECORD: (kind: string, recordId: number) => `/portal/records/${id(kind)}/${recordId}`,
    DOCUMENT: (documentId: number) => `/portal/documents/${documentId}/link`,
  },

  /* ── Settings (docs/09 §6) ────────────────────────────────────────────── */

  SETTINGS: {
    /** A typed settings group (`business`, `security`): GET Settings.View, PUT Settings.Update. */
    GROUP: (group: string) => `/settings/${id(group)}`,
    /** `RegionalDto`: the business's language & region, and the choices the screen may offer. */
    REGIONAL: '/settings/regional',
    /** `?country=DE` — the usual settings for a country, keeping the current language. */
    REGIONAL_DEFAULTS: '/settings/regional/defaults',
    /** POST (multipart) the business logo; DELETE removes it (Settings.Update). */
    LOGO: '/settings/logo',
    /** Where the clinic's files are kept: GET Settings.View; PUT its own bucket, DELETE stops using it (Settings.Update). */
    STORAGE: '/settings/storage',
    /** POST: writes, reads back and removes a file in the clinic's own bucket (Settings.Update). */
    STORAGE_TEST: '/settings/storage/test',
  },

  /** How each document type is numbered: GET Settings.View, PUT `/{documentType}` Settings.Update. */
  DOCUMENT_SEQUENCES: {
    LIST: '/document-sequences',
    DETAIL: (documentType: string) => `/document-sequences/${id(documentType)}`,
  },

  /* ── Audit, reports and the dashboard (docs/16) ──────────────────────── */

  AUDIT_LOGS: {
    /** Grid `audit-logs` (AuditLog.View). */
    LIST: '/audit-logs',
    FACETS: '/audit-logs/facets',
    DETAIL: (entryId: number | string) => `/audit-logs/${id(entryId)}`,
  },

  /** The reports (docs/16 §1): the catalogue answers what the caller may run; a report they may not is a 404. */
  REPORTS: {
    CATALOG: '/reports',
    /** The Run dialog's pickers, one per parameter kind (`customer`, `location`, …). */
    LOOKUP: (kind: string) => `/reports/lookups/${id(kind)}`,
    RUN: (reportId: string) => `/reports/${id(reportId)}/run`,
    /** The same run with the export row cap; needs Report.Export and is audited on its own. */
    EXPORT: (reportId: string) => `/reports/${id(reportId)}/export`,
    FAVORITES: '/reports/favorites',
  },

  /** The report builder (docs/32 §3). Report.Build; a built report runs through REPORTS above. */
  REPORT_BUILDER: {
    LIST: '/report-builder',
    SOURCES: '/report-builder/sources',
    ONE: (reportId: number) => `/report-builder/${reportId}`,
    PREVIEW: '/report-builder/preview',
  },

  /** Reports that send themselves (docs/32 §6). Report.Export; each run is its owner's. */
  REPORT_SCHEDULES: {
    LIST: '/report-schedules',
    ONE: (id: number) => `/report-schedules/${id}`,
    DELIVERIES: (id: number) => `/report-schedules/${id}/deliveries`,
    /** Sends it now — to everybody, or as a test to one address. */
    RUN: (id: number) => `/report-schedules/${id}/run`,
  },

  /** The emails a clinic designs (docs/33). Settings.View to read; Settings.Update to change. */
  EMAIL_TEMPLATES: {
    LIST: '/email-templates',
    KINDS: '/email-templates/kinds',
    ONE: (id: number) => `/email-templates/${id}`,
    DEFAULT: (id: number) => `/email-templates/${id}/default`,
    PREVIEW: '/email-templates/preview',
  },

  /** The mailbox a clinic sends its own post from (docs/32 §6). */
  MAILBOX: {
    ONE: '/settings/mailbox',
    TEST: '/settings/mailbox/test',
    ENABLE: '/settings/mailbox/enable',
    DISABLE: '/settings/mailbox/disable',
  },

  /** Dashboard.View; each card and chart also needs its report permission. */
  DASHBOARD: {
    SUMMARY: '/dashboard/summary',
    CHARTS: '/dashboard/charts',
  },

  /** Anonymous: the sign-in page's business name and regional settings. */
  PUBLIC: {
    REGIONAL: '/public/regional',
    /** What this address is: a clinic, the admin portal, the clinic finder (docs/21 §1). */
    HOST: '/public/host',
    /** The website: the plans on offer, whether sign-up is open, asking, and the emailed link. */
    PLANS: '/public/plans',
    SIGN_UP: '/public/sign-up',
    SIGN_UP_VERIFY: '/public/sign-up/verify',
  },

  GRID_COLUMN_ACCESS: {
    MINE: (gridId: string) => `/grid-column-access/me/${id(gridId)}`,
    MINE_VERSION: (gridId: string) => `/grid-column-access/me/${id(gridId)}/version`,
    SAVE_MINE: '/grid-column-access/me',
  },
} as const;
