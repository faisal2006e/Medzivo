/**
 * React Query keys, shaped `[module, scope, params]` (docs/07 §4).
 *
 * The module comes first so a mutation can invalidate everything it touched
 * with one call — `invalidateQueries({ queryKey: queryKeys.users.all })` — and
 * the params come last as an object, so two keys differ only where the
 * requests differ.
 */
export const queryKeys = {
  auth: {
    all: ['auth'] as const,
    me: () => ['auth', 'me', {}] as const,
    /** The sign-in page's business name and regional settings. */
    publicRegional: () => ['auth', 'public-regional', {}] as const,
  },
  settings: {
    all: ['settings'] as const,
    regional: () => ['settings', 'regional', {}] as const,
    group: (group: string) => ['settings', 'group', { group }] as const,
    numbering: () => ['settings', 'numbering', {}] as const,
    storage: () => ['settings', 'storage', {}] as const,
    subscription: () => ['settings', 'subscription', {}] as const,
    supportSessions: () => ['settings', 'support-sessions', {}] as const,
  },
  auditLogs: {
    all: ['auditLogs'] as const,
    facets: () => ['auditLogs', 'facets', {}] as const,
    detail: (entryId: number) => ['auditLogs', 'detail', { entryId }] as const,
  },
  reports: {
    all: ['reports'] as const,
    catalog: () => ['reports', 'catalog', {}] as const,
    favorites: () => ['reports', 'favorites', {}] as const,
    run: (reportId: string, args: Record<string, string>, attempt: number) =>
      ['reports', 'run', { reportId, args, attempt }] as const,
  },
  /** The report builder (docs/32): the sources, and the clinic's own blueprints. */
  reportBuilder: {
    all: ['reportBuilder'] as const,
    sources: () => ['reportBuilder', 'sources', {}] as const,
    list: () => ['reportBuilder', 'list', {}] as const,
    one: (id: number) => ['reportBuilder', 'one', { id }] as const,
  },
  /** Reports that send themselves, and the mailbox they go from (docs/32 §6). */
  reportSchedules: {
    all: ['reportSchedules'] as const,
    list: () => ['reportSchedules', 'list', {}] as const,
    deliveries: (id: number) => ['reportSchedules', 'deliveries', { id }] as const,
  },
  mailbox: {
    all: ['mailbox'] as const,
    one: () => ['mailbox', 'one', {}] as const,
  },
  /** The emails a clinic designs (docs/33). */
  emailTemplates: {
    all: ['emailTemplates'] as const,
    kinds: () => ['emailTemplates', 'kinds', {}] as const,
    list: () => ['emailTemplates', 'list', {}] as const,
    one: (id: number) => ['emailTemplates', 'one', { id }] as const,
  },
  dashboard: {
    all: ['dashboard'] as const,
    summary: (range: { from: string; to: string; branchId: string }) =>
      ['dashboard', 'summary', range] as const,
    charts: (range: { from: string; to: string; branchId: string }) =>
      ['dashboard', 'charts', range] as const,
  },
  users: {
    all: ['users'] as const,
    detail: (id: number) => ['users', 'detail', { id }] as const,
  },
  roles: {
    all: ['roles'] as const,
    detail: (id: number) => ['roles', 'detail', { id }] as const,
  },
  permissions: {
    all: ['permissions'] as const,
    catalog: () => ['permissions', 'catalog', {}] as const,
  },
  employees: {
    all: ['employees'] as const,
    detail: (id: number) => ['employees', 'detail', { id }] as const,
  },
  branches: {
    all: ['branches'] as const,
    detail: (id: number) => ['branches', 'detail', { id }] as const,
  },
  patients: {
    all: ['patients'] as const,
    detail: (id: number) => ['patients', 'detail', { id }] as const,
    background: (id: number) => ['patients', 'background', { id }] as const,
    allergies: (id: number) => ['patients', 'allergies', { id }] as const,
    timeline: (id: number, encounterId: number | null = null) =>
      ['patients', 'timeline', { id, encounterId }] as const,
    vitals: (id: number) => ['patients', 'vitals', { id }] as const,
    consents: (id: number) => ['patients', 'consents', { id }] as const,
    portal: (id: number) => ['patients', 'portal', { id }] as const,
    letters: (id: number) => ['patients', 'letters', { id }] as const,
  },
  appointments: {
    all: ['appointments'] as const,
    detail: (id: number) => ['appointments', 'detail', { id }] as const,
  },
  encounters: {
    all: ['encounters'] as const,
    detail: (id: number) => ['encounters', 'detail', { id }] as const,
  },
  followUps: {
    all: ['followUps'] as const,
    detail: (id: number) => ['followUps', 'detail', { id }] as const,
  },
  prescriptions: {
    all: ['prescriptions'] as const,
    detail: (id: number) => ['prescriptions', 'detail', { id }] as const,
    writing: (doctorId: number | null) => ['prescriptions', 'writing', { doctorId }] as const,
  },
  labOrders: {
    all: ['labOrders'] as const,
    detail: (id: number) => ['labOrders', 'detail', { id }] as const,
    notices: () => ['labOrders', 'notices', {}] as const,
    trend: (patientId: number, testId: number) =>
      ['labOrders', 'trend', { patientId, testId }] as const,
  },
  documents: { all: ['documents'] as const },
  print: {
    all: ['print'] as const,
    one: (kind: string, id: number) => ['print', 'one', { kind, id }] as const,
  },
  doctors: {
    all: ['doctors'] as const,
    detail: (id: number) => ['doctors', 'detail', { id }] as const,
    mine: () => ['doctors', 'mine', {}] as const,
  },
  diagnoses: {
    all: ['diagnoses'] as const,
    detail: (id: number) => ['diagnoses', 'detail', { id }] as const,
  },
  medicines: {
    all: ['medicines'] as const,
    detail: (id: number) => ['medicines', 'detail', { id }] as const,
    search: (search: string) => ['medicines', 'search', { search }] as const,
  },
  labTests: {
    all: ['labTests'] as const,
    detail: (id: number) => ['labTests', 'detail', { id }] as const,
  },
  templates: {
    all: ['templates'] as const,
    inUse: () => ['templates', 'in-use', {}] as const,
    detail: (id: number) => ['templates', 'detail', { id }] as const,
  },
  prescriptionTemplates: {
    all: ['prescriptionTemplates'] as const,
    list: () => ['prescriptionTemplates', 'list', {}] as const,
  },
  letterPads: {
    all: ['letterPads'] as const,
    list: () => ['letterPads', 'list', {}] as const,
  },
  portal: {
    all: ['portal'] as const,
    me: () => ['portal', 'me', {}] as const,
    overview: () => ['portal', 'overview', {}] as const,
    record: (kind: string, id: number) => ['portal', 'record', { kind, id }] as const,
  },
} as const;

/** The module half of a key — what a master list's mutations invalidate. */
export type QueryModule = keyof typeof queryKeys;
