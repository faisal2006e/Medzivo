import { create as createAxios, isAxiosError, type AxiosInstance } from 'axios';
import { REQUEST_TIMEOUT_MS, decodeBlobEnvelope, toApiError, unwrap } from '@/api/client';
import { ErrorCode, type ApiEnvelope } from '@/types/envelope';
import type {
  AuditPage,
  BackupDestinationDto,
  BackupDownloadDto,
  BackupOverviewDto,
  BackupRunDto,
  BackupTestResultDto,
  SaveBackupDestinationRequest,
  SaveBackupSettingsRequest,
  SaveEmailSettingsRequest,
  SaveStorageConnectorRequest,
  StorageConnectorDto,
  StorageTestResultDto,
  CodeCheck,
  NewClinicRequest,
  NewClinicResult,
  EmailCheckDto,
  EmailSettingsDto,
  PaymentClaimDto,
  PlanRequestDto,
  ReceivingAccountDto,
  SaveReceivingAccountRequest,
  SignUpDto,
  PaymentDto,
  PaymentResult,
  PlanDto,
  PlanRequest,
  PlatformDashboardDto,
  PlatformLoginStep,
  PlatformSessionDto,
  PlatformSettingsDto,
  PlatformUserDto,
  PlatformUserWithPassword,
  RecordPaymentRequest,
  ClinicAdminPasswordReset,
  ClinicDto,
  ClinicPage,
  ClinicQuery,
  ClinicUsageDto,
  SupportSessionDto,
  SupportSessionLink,
  UpdateClinicRequest,
  AuditEntryDto,
} from './types';

/**
 * The admin portal's API client (docs/21 §2). Its own axios instance and its own session — the
 * portal's access token never meets a clinic's endpoints, nor a clinic's token the portal's — but the
 * clinic client's envelope and error handling, so both read failures the same way.
 *
 * The access token lives in memory; the refresh token is an HttpOnly cookie on
 * `/api/platform/auth`. A refresh rotates the cookie and a consumed token presented again revokes
 * the whole session, so refreshes are single-flight in the tab and queued across tabs.
 */

const BASE_URL = '/api/platform';
const REFRESH_LOCK_NAME = 'medicore-platform-refresh';

let accessToken: string | null = null;
let signedOutHandler: (() => void) | null = null;
let sessionHandler: ((session: PlatformSessionDto) => void) | null = null;
let passwordChangeHandler: (() => void) | null = null;

export function setPlatformToken(token: string | null): void {
  accessToken = token;
}

export function setPlatformHandlers(handlers: {
  signedOut: (() => void) | null;
  session: ((session: PlatformSessionDto) => void) | null;
  passwordChangeRequired: (() => void) | null;
}): void {
  signedOutHandler = handlers.signedOut;
  sessionHandler = handlers.session;
  passwordChangeHandler = handlers.passwordChangeRequired;
}

const platformHttp: AxiosInstance = createAxios({
  baseURL: BASE_URL,
  withCredentials: true,
  timeout: REQUEST_TIMEOUT_MS,
  paramsSerializer: { indexes: null },
});

/** No interceptors: a failing refresh never re-enters the 401 handling that asked for it. */
const refreshHttp: AxiosInstance = createAxios({
  baseURL: BASE_URL,
  withCredentials: true,
  timeout: REQUEST_TIMEOUT_MS,
});

platformHttp.interceptors.request.use((config) => {
  if (accessToken) config.headers.set('Authorization', `Bearer ${accessToken}`);
  else config.headers.delete('Authorization');
  return config;
});

platformHttp.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    // A slip is asked for as a file, and a refusal then comes as one too.
    if (isAxiosError(error)) await decodeBlobEnvelope(error.response);
    const failure = toApiError(error);
    const config = isAxiosError(error) ? error.config : undefined;
    // The sign-in steps answer their own 401s (a wrong password, a wrong code).
    const isAuthStep = config?.url?.startsWith('/auth/') ?? false;
    if (
      failure.statusCode === 401 &&
      failure.code === ErrorCode.Unauthorized &&
      config &&
      !config.medicoreRetried &&
      !isAuthStep
    ) {
      const session = await refreshPlatformSession();
      if (session) return platformHttp.request({ ...config, medicoreRetried: true });
      signedOutHandler?.();
    }
    if (failure.statusCode === 403 && failure.code === ErrorCode.PasswordChangeRequired) {
      passwordChangeHandler?.();
    }
    throw failure;
  },
);

let refreshInFlight: Promise<PlatformSessionDto | null> | null = null;

/** Exchanges the refresh cookie for a new session, or resolves null when there is none. */
export function refreshPlatformSession(): Promise<PlatformSessionDto | null> {
  refreshInFlight ??= refreshAcrossTabs().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function refreshAcrossTabs(): Promise<PlatformSessionDto | null> {
  const locks =
    typeof navigator === 'undefined'
      ? undefined
      : (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks || typeof locks.request !== 'function') return requestRefresh();
  try {
    return await locks.request(REFRESH_LOCK_NAME, { mode: 'exclusive' }, () => requestRefresh());
  } catch {
    return requestRefresh();
  }
}

async function requestRefresh(): Promise<PlatformSessionDto | null> {
  try {
    const { data } = await refreshHttp.post<ApiEnvelope<PlatformSessionDto>>('/auth/refresh');
    if (!data?.isSuccess || !data.response?.accessToken) return null;
    setPlatformToken(data.response.accessToken);
    sessionHandler?.(data.response);
    return data.response;
  } catch {
    return null;
  }
}

async function get<T>(
  url: string,
  params?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  return unwrap<T>(await platformHttp.get<ApiEnvelope<T> | ''>(url, { params, signal }));
}

async function post<T>(url: string, body?: unknown, timeout?: number): Promise<T> {
  return unwrap<T>(
    await platformHttp.post<ApiEnvelope<T> | ''>(url, body, timeout ? { timeout } : undefined),
  );
}

async function put<T>(url: string, body: unknown, timeout?: number): Promise<T> {
  return unwrap<T>(
    await platformHttp.put<ApiEnvelope<T> | ''>(url, body, timeout ? { timeout } : undefined),
  );
}

async function del(url: string): Promise<void> {
  await platformHttp.delete(url);
}

const id = (value: number) => encodeURIComponent(String(value));

/* ── Sign-in (docs/21 §2) ─────────────────────────────────────────────── */

export const platformAuth = {
  login: (email: string, password: string) =>
    post<PlatformLoginStep>('/auth/login', { email, password }),
  setup: (setupToken: string, code: string) =>
    post<PlatformSessionDto>('/auth/setup', { setupToken, code }),
  code: (challengeToken: string, code: string) =>
    post<PlatformSessionDto>('/auth/code', { challengeToken, code }),
  logout: () => post<void>('/auth/logout'),
  me: () => get<PlatformUserDto>('/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    post<PlatformSessionDto>('/auth/change-password', { currentPassword, newPassword }),
};

/* ── Everything else (docs/21 §3–§7) ──────────────────────────────────── */

export const platformApi = {
  dashboard: (signal?: AbortSignal) => get<PlatformDashboardDto>('/dashboard', undefined, signal),

  clinics: (query: ClinicQuery, signal?: AbortSignal) =>
    get<ClinicPage>(
      '/clinics',
      {
        search: query.search || undefined,
        status: query.status || undefined,
        planId: query.planId ?? undefined,
        page: query.page,
        pageSize: query.pageSize,
      },
      signal,
    ),
  checkCode: (code: string, signal?: AbortSignal) =>
    get<CodeCheck>('/clinics/check-code', { code }, signal),
  // A new database and every migration: minutes on a slow server, not seconds.
  createClinic: (body: NewClinicRequest) => post<NewClinicResult>('/clinics', body, 300_000),
  clinic: (clinicId: number, signal?: AbortSignal) =>
    get<ClinicDto>(`/clinics/${id(clinicId)}`, undefined, signal),
  updateClinic: (clinicId: number, body: UpdateClinicRequest) =>
    put<ClinicDto>(`/clinics/${id(clinicId)}`, body),
  suspendClinic: (clinicId: number, reason: string) =>
    post<ClinicDto>(`/clinics/${id(clinicId)}/suspend`, { reason }),
  resumeClinic: (clinicId: number) => post<ClinicDto>(`/clinics/${id(clinicId)}/resume`),
  cancelClinic: (clinicId: number, reason: string) =>
    post<ClinicDto>(`/clinics/${id(clinicId)}/cancel`, { reason }),
  resetClinicAdminPassword: (clinicId: number) =>
    post<ClinicAdminPasswordReset>(`/clinics/${id(clinicId)}/reset-admin-password`),
  supportSessions: (clinicId: number, signal?: AbortSignal) =>
    get<SupportSessionDto[]>(`/clinics/${id(clinicId)}/support-sessions`, undefined, signal),
  /** Starts a Medzivo Support visit (docs/27): the link it returns opens the clinic once. */
  startSupportSession: (clinicId: number, reason: string) =>
    post<SupportSessionLink>(`/clinics/${id(clinicId)}/support-sessions`, { reason }),
  endSupportSession: (clinicId: number, sessionId: number) =>
    post<SupportSessionDto>(`/clinics/${id(clinicId)}/support-sessions/${id(sessionId)}/end`),
  extendTrial: (clinicId: number, days: number) =>
    post<ClinicDto>(`/clinics/${id(clinicId)}/extend-trial`, { days }),
  usage: (clinicId: number, signal?: AbortSignal) =>
    get<ClinicUsageDto>(`/clinics/${id(clinicId)}/usage`, undefined, signal),
  clinicActivity: (clinicId: number, signal?: AbortSignal) =>
    get<AuditEntryDto[]>(`/clinics/${id(clinicId)}/activity`, undefined, signal),
  payments: (clinicId: number, signal?: AbortSignal) =>
    get<PaymentDto[]>(`/clinics/${id(clinicId)}/payments`, undefined, signal),
  recordPayment: (clinicId: number, body: RecordPaymentRequest) =>
    post<PaymentResult>(`/clinics/${id(clinicId)}/payments`, body),
  voidPayment: (clinicId: number, paymentId: number, reason: string) =>
    post<PaymentResult>(`/clinics/${id(clinicId)}/payments/${id(paymentId)}/void`, { reason }),

  plans: (signal?: AbortSignal) => get<PlanDto[]>('/plans', undefined, signal),
  createPlan: (body: PlanRequest) => post<PlanDto>('/plans', body),
  updatePlan: (planId: number, body: PlanRequest) => put<PlanDto>(`/plans/${id(planId)}`, body),

  users: (signal?: AbortSignal) => get<PlatformUserDto[]>('/users', undefined, signal),
  createUser: (email: string, fullName: string) =>
    post<PlatformUserWithPassword>('/users', { email, fullName }),
  deactivateUser: (userId: number) => post<PlatformUserDto>(`/users/${id(userId)}/deactivate`),
  activateUser: (userId: number) => post<PlatformUserDto>(`/users/${id(userId)}/activate`),
  resetPassword: (userId: number) =>
    post<PlatformUserWithPassword>(`/users/${id(userId)}/reset-password`),
  resetAuthenticator: (userId: number) =>
    post<PlatformUserDto>(`/users/${id(userId)}/reset-authenticator`),

  activity: (
    query: { clinicId?: number | null; action?: string; page: number; pageSize: number },
    signal?: AbortSignal,
  ) =>
    get<AuditPage>(
      '/activity',
      {
        clinicId: query.clinicId ?? undefined,
        action: query.action || undefined,
        page: query.page,
        pageSize: query.pageSize,
      },
      signal,
    ),
  settings: (signal?: AbortSignal) => get<PlatformSettingsDto>('/settings', undefined, signal),
  updateSettings: (body: PlatformSettingsDto) => put<PlatformSettingsDto>('/settings', body),

  // Backups (docs/25 §6).
  backups: (signal?: AbortSignal) => get<BackupOverviewDto>('/backups', undefined, signal),
  saveBackupSettings: (body: SaveBackupSettingsRequest) =>
    put<BackupOverviewDto>('/backups/settings', body),
  backUpNow: (destinationId: number | null) => post<{ id: number }>('/backups', { destinationId }),
  backupRun: (runId: number, signal?: AbortSignal) =>
    get<BackupRunDto>(`/backups/runs/${id(runId)}`, undefined, signal),
  createBackupDestination: (body: SaveBackupDestinationRequest) =>
    post<BackupDestinationDto>('/backups/destinations', body),
  updateBackupDestination: (destinationId: number, body: SaveBackupDestinationRequest) =>
    put<BackupDestinationDto>(`/backups/destinations/${id(destinationId)}`, body),
  deleteBackupDestination: (destinationId: number) =>
    del(`/backups/destinations/${id(destinationId)}`),
  // A test uploads a small file: give it longer than a plain request.
  testBackupDestination: (destinationId: number) =>
    post<BackupTestResultDto>(
      `/backups/destinations/${id(destinationId)}/test`,
      undefined,
      120_000,
    ),
  connectBackupDestination: (destinationId: number) =>
    post<{ authorizeUrl: string }>(`/backups/destinations/${id(destinationId)}/connect`),
  disconnectBackupDestination: (destinationId: number) =>
    post<BackupDestinationDto>(`/backups/destinations/${id(destinationId)}/disconnect`),
  backupDownload: (itemId: number) =>
    post<BackupDownloadDto>(`/backups/items/${id(itemId)}/download`),

  // File storage (docs/26 §2). Saving checks the bucket first: give it longer than a plain request.
  storageConnectors: (signal?: AbortSignal) =>
    get<StorageConnectorDto[]>('/storage/connectors', undefined, signal),
  createStorageConnector: (body: SaveStorageConnectorRequest) =>
    post<StorageConnectorDto>('/storage/connectors', body, 120_000),
  updateStorageConnector: (connectorId: number, body: SaveStorageConnectorRequest) =>
    put<StorageConnectorDto>(`/storage/connectors/${id(connectorId)}`, body, 120_000),
  deleteStorageConnector: (connectorId: number) => del(`/storage/connectors/${id(connectorId)}`),
  testStorageConnector: (connectorId: number) =>
    post<StorageTestResultDto>(`/storage/connectors/${id(connectorId)}/test`, undefined, 120_000),
  makeStorageConnectorDefault: (connectorId: number) =>
    post<StorageConnectorDto>(`/storage/connectors/${id(connectorId)}/default`),
  setStorageConnectorEnabled: (connectorId: number, enabled: boolean) =>
    post<StorageConnectorDto>(
      `/storage/connectors/${id(connectorId)}/${enabled ? 'enable' : 'disable'}`,
    ),

  // The mailbox Medzivo sends from (docs/29).
  email: (signal?: AbortSignal) => get<EmailSettingsDto>('/email', undefined, signal),
  saveEmail: (body: SaveEmailSettingsRequest) => put<EmailSettingsDto>('/email', body),
  // A test waits on a mail server: give it longer than a plain request.
  testEmail: (to: string) => post<EmailCheckDto>('/email/test', { to }, 120_000),
  setEmailEnabled: (enabled: boolean) =>
    post<EmailSettingsDto>(`/email/${enabled ? 'enable' : 'disable'}`),

  // Who has asked for a clinic on the website.
  signUps: (signal?: AbortSignal) => get<SignUpDto[]>('/sign-ups', undefined, signal),
  refuseSignUp: (signUpId: number, reason: string) =>
    post<SignUpDto>(`/sign-ups/${id(signUpId)}/refuse`, { reason }),

  // Transfers clinics say they have sent to Medzivo's own bank.
  waitingTransfers: (signal?: AbortSignal) =>
    get<PaymentClaimDto[]>('/transfers', undefined, signal),
  clinicTransfers: (clinicId: number, signal?: AbortSignal) =>
    get<PaymentClaimDto[]>(`/clinics/${id(clinicId)}/transfers`, undefined, signal),
  acceptTransfer: (clinicId: number, claimId: number, note: string | null) =>
    post<PaymentClaimDto>(`/clinics/${id(clinicId)}/transfers/${id(claimId)}/accept`, { note }),
  refuseTransfer: (clinicId: number, claimId: number, reason: string) =>
    post<PaymentClaimDto>(`/clinics/${id(clinicId)}/transfers/${id(claimId)}/refuse`, { reason }),

  /** The slip itself — not enveloped, and never a public address: read with the portal's own token. */
  transferSlip: async (clinicId: number, claimId: number): Promise<Blob> =>
    (
      await platformHttp.get<Blob>(`/clinics/${id(clinicId)}/transfers/${id(claimId)}/slip`, {
        responseType: 'blob',
      })
    ).data,

  // What clinics have asked Medzivo to move them to.
  waitingPlanRequests: (signal?: AbortSignal) =>
    get<PlanRequestDto[]>('/plan-requests', undefined, signal),
  planRequests: (clinicId: number, signal?: AbortSignal) =>
    get<PlanRequestDto[]>(`/clinics/${id(clinicId)}/plan-requests`, undefined, signal),
  approvePlanRequest: (clinicId: number, requestId: number, note: string | null) =>
    post<PlanRequestDto>(`/clinics/${id(clinicId)}/plan-requests/${id(requestId)}/approve`, {
      note,
    }),
  refusePlanRequest: (clinicId: number, requestId: number, reason: string) =>
    post<PlanRequestDto>(`/clinics/${id(clinicId)}/plan-requests/${id(requestId)}/refuse`, {
      reason,
    }),

  // The bank accounts clinics are asked to pay into.
  receivingAccounts: (signal?: AbortSignal) =>
    get<ReceivingAccountDto[]>('/receiving-accounts', undefined, signal),
  createReceivingAccount: (body: SaveReceivingAccountRequest) =>
    post<ReceivingAccountDto>('/receiving-accounts', body),
  updateReceivingAccount: (accountId: number, body: SaveReceivingAccountRequest) =>
    put<ReceivingAccountDto>(`/receiving-accounts/${id(accountId)}`, body),
  deleteReceivingAccount: (accountId: number) => del(`/receiving-accounts/${id(accountId)}`),
  setReceivingAccountShown: (accountId: number, shown: boolean) =>
    post<ReceivingAccountDto>(`/receiving-accounts/${id(accountId)}/${shown ? 'show' : 'hide'}`),
};

/** React Query keys: `['platform', area, params]`, so one call invalidates an area. */
export const platformKeys = {
  all: ['platform'] as const,
  dashboard: () => ['platform', 'dashboard'] as const,
  clinics: (query?: ClinicQuery) =>
    query ? (['platform', 'clinics', query] as const) : (['platform', 'clinics'] as const),
  clinic: (clinicId: number) => ['platform', 'clinic', clinicId] as const,
  plans: () => ['platform', 'plans'] as const,
  users: () => ['platform', 'users'] as const,
  activity: (query?: object) =>
    query ? (['platform', 'activity', query] as const) : (['platform', 'activity'] as const),
  settings: () => ['platform', 'settings'] as const,
  backups: () => ['platform', 'backups'] as const,
  storage: () => ['platform', 'storage'] as const,
  email: () => ['platform', 'email'] as const,
  receivingAccounts: () => ['platform', 'receiving-accounts'] as const,
  signUps: () => ['platform', 'sign-ups'] as const,
  transfers: (clinicId?: number) =>
    clinicId === undefined
      ? (['platform', 'transfers'] as const)
      : (['platform', 'transfers', clinicId] as const),
  planRequests: (clinicId?: number) =>
    clinicId === undefined
      ? (['platform', 'plan-requests'] as const)
      : (['platform', 'plan-requests', clinicId] as const),
};
