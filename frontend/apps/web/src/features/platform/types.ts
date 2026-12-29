import type { ClinicStatus } from '@/app/host';

/** The admin portal's API shapes (docs/21 §2–§7). Decimals are strings, dates `yyyy-MM-dd`. */

export type { ClinicStatus };

export const CLINIC_STATUSES: readonly ClinicStatus[] = [
  'trial',
  'active',
  'pastDue',
  'readOnly',
  'suspended',
  'cancelled',
];

/* ── Sign-in ──────────────────────────────────────────────────────────── */

export interface PlatformUserDto {
  id: number;
  email: string;
  fullName: string;
  isActive: boolean;
  mustChangePassword: boolean;
  hasAuthenticator: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface PlatformSessionDto {
  accessToken: string;
  expiresAt: string;
  user: PlatformUserDto;
}

/**
 * After the password: the code step, or — the first time — setting an authenticator up. Signed in
 * already when this server does not use the authenticator.
 */
export type PlatformLoginStep =
  | { step: 'code'; challengeToken: string }
  | { step: 'setup'; setupToken: string; secret: string; otpauthUri: string }
  | { step: 'signedIn'; session: PlatformSessionDto };

/* ── Clinics ────────────────────────────────────────────────────────────── */

export interface ClinicLimits {
  branches: number | null;
  doctors: number | null;
  users: number | null;
}

export interface ClinicListItem {
  id: number;
  code: string;
  name: string;
  address: string;
  status: ClinicStatus;
  planName: string;
  monthlyPrice: string;
  trialEndsAt: string | null;
  paidUntil: string | null;
  readOnlyFrom: string | null;
  contactName: string | null;
  createdAt: string;
}

export interface ClinicDto {
  id: number;
  code: string;
  name: string;
  address: string;
  status: ClinicStatus;
  planId: number;
  planName: string;
  monthlyPrice: string;
  limits: ClinicLimits;
  limitOverrides: ClinicLimits;
  trialEndsAt: string | null;
  paidUntil: string | null;
  pastDueSince: string | null;
  readOnlyFrom: string | null;
  statusReason: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
  databaseName: string;
  createdAt: string;
  rowVersion: string;
}

export interface ClinicPage {
  items: ClinicListItem[];
  total: number;
}

export interface ClinicQuery {
  search?: string;
  status?: ClinicStatus | '';
  planId?: number | null;
  page: number;
  pageSize: number;
}

export interface NewClinicRequest {
  code: string;
  name: string;
  planId: number;
  trialDays: number | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
}

/** Where a Medzivo Support visit stands (docs/27). */
export type SupportSessionStatus = 'waiting' | 'active' | 'ended' | 'expired';

/** A Medzivo Support visit to a clinic, read from the clinic's own database. */
export interface SupportSessionDto {
  id: number;
  staffName: string;
  staffEmail: string;
  reason: string;
  status: SupportSessionStatus;
  createdAt: string;
  codeExpiresAt: string;
  enteredAt: string | null;
  endsAt: string;
  endedAt: string | null;
  endedBy: string | null;
}

/** A visit just started: the link that opens the clinic as Medzivo Support — once, until `linkExpiresAt`. */
export interface SupportSessionLink {
  id: number;
  enterUrl: string;
  linkExpiresAt: string;
  endsAt: string;
}

/** The clinic's address, and its Super Admin's username and new one-time password (shown once). */
export interface ClinicAdminPasswordReset {
  address: string;
  username: string;
  oneTimePassword: string;
}

export interface NewClinicResult {
  clinic: ClinicDto;
  address: string;
  adminUsername: string;
  oneTimePassword: string;
}

export interface UpdateClinicRequest {
  name: string;
  planId: number;
  maxBranches: number | null;
  maxDoctors: number | null;
  maxUsers: number | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
  rowVersion: string;
}

export interface CodeCheck {
  available: boolean;
  reason: string | null;
}

export interface ClinicUsageDto {
  branches: number;
  doctors: number;
  users: number;
  patients: number;
  consultationsLast30Days: number;
  lastConsultationAt: string | null;
  databaseSizeMb: string;
}

/* ── Payments ─────────────────────────────────────────────────────────── */

export type PaymentMethod = 'bankTransfer' | 'card' | 'cash' | 'other';

export const PAYMENT_METHODS: readonly PaymentMethod[] = ['bankTransfer', 'card', 'cash', 'other'];

export interface PaymentDto {
  id: number;
  amount: string;
  paidOn: string;
  method: PaymentMethod;
  reference: string | null;
  months: number;
  paidUntilAfter: string;
  note: string | null;
  recordedBy: string;
  recordedAt: string;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface RecordPaymentRequest {
  amount: string;
  paidOn: string;
  method: PaymentMethod;
  reference: string | null;
  months: number;
  note: string | null;
}

export interface PaymentResult {
  payment: PaymentDto;
  clinic: ClinicDto;
}

/* ── Plans, people, the rest ──────────────────────────────────────────── */

export interface PlanDto {
  id: number;
  name: string;
  monthlyPrice: string;
  maxBranches: number | null;
  maxDoctors: number | null;
  maxUsers: number | null;
  description: string | null;
  isActive: boolean;
  clinicCount: number;
  rowVersion: string;
}

export interface PlanRequest {
  name: string;
  monthlyPrice: string;
  maxBranches: number | null;
  maxDoctors: number | null;
  maxUsers: number | null;
  description: string | null;
  isActive: boolean;
  rowVersion: string | null;
}

export interface PlatformUserWithPassword {
  user: PlatformUserDto;
  oneTimePassword: string;
}

export interface ClinicCounts {
  total: number;
  trial: number;
  active: number;
  pastDue: number;
  readOnly: number;
  suspended: number;
  cancelled: number;
}

export interface PlatformDashboardDto {
  clinics: ClinicCounts;
  monthlyRevenue: string;
  currency: string;
  trialsEnding: ClinicListItem[];
  pastDue: ClinicListItem[];
  recent: ClinicListItem[];
}

export interface AuditEntryDto {
  id: number;
  at: string;
  user: string;
  action: string;
  clinicId: number | null;
  clinicCode: string | null;
  details: unknown;
}

export interface AuditPage {
  items: AuditEntryDto[];
  total: number;
}

export interface PlatformSettingsDto {
  currency: string;
  defaultTrialDays: number;
  graceDays: number;
  closedClinicContact: string | null;
  /** Whether anyone may sign up for a clinic on the website. */
  signUpOpen: boolean;
}

// ── Email and sign-ups (docs/29) ────────────────────────────────────────────

/** How the connection to the mail server is protected. */
export type MailSecurity = 'startTls' | 'tls' | 'none';

/** The mailbox Medzivo sends from. The password never comes back out. */
export interface EmailSettingsDto {
  host: string | null;
  port: number;
  security: MailSecurity;
  username: string | null;
  hasPassword: boolean;
  fromName: string | null;
  fromAddress: string | null;
  /** Where Medzivo's own copies go; the from-address when empty. */
  adminAddress: string | null;
  isEnabled: boolean;
  checkedAt: string | null;
  checkPassed: boolean | null;
  checkMessage: string | null;
  rowVersion: string;
}

export interface SaveEmailSettingsRequest {
  host: string | null;
  port: number;
  security: MailSecurity;
  username: string | null;
  /** Left null, the saved password is kept. */
  password: string | null;
  fromName: string | null;
  fromAddress: string | null;
  adminAddress: string | null;
  rowVersion: string | null;
}

export interface EmailCheckDto {
  ok: boolean;
  message: string;
  settings: EmailSettingsDto;
}

/** The actions the portal records (the server's PlatformAuditActions). */
export const AUDIT_ACTIONS = [
  'SignedIn',
  'SignInFailed',
  'LockedOut',
  'SignedOut',
  'AuthenticatorEnabled',
  'PasswordChanged',
  'RefreshTokenReuse',
  'ClinicCreated',
  'ClinicAdopted',
  'ClinicUpdated',
  'ClinicSuspended',
  'ClinicResumed',
  'ClinicCancelled',
  'TrialExtended',
  'ClinicAdminPasswordReset',
  'SupportSessionStarted',
  'SupportSessionEnded',
  'StatusChanged',
  'SignUpAsked',
  'SignUpLinkFailed',
  'SignUpCreated',
  'SignUpRefused',
  'PlanRequested',
  'PlanRequestWithdrawn',
  'PlanRequestApproved',
  'PlanRequestRefused',
  'ReceivingAccountCreated',
  'ReceivingAccountUpdated',
  'ReceivingAccountDeleted',
  'ReceivingAccountShown',
  'ReceivingAccountHidden',
  'TransferClaimed',
  'TransferAccepted',
  'TransferRefused',
  'PaymentRecorded',
  'PaymentVoided',
  'PlanCreated',
  'PlanUpdated',
  'PlatformUserCreated',
  'PlatformUserActivated',
  'PlatformUserDeactivated',
  'PlatformUserPasswordReset',
  'PlatformUserAuthenticatorReset',
  'SettingsUpdated',
  'BackupSettingsUpdated',
  'BackupDestinationCreated',
  'BackupDestinationUpdated',
  'BackupDestinationDeleted',
  'BackupDestinationConnected',
  'BackupDestinationConnectFailed',
  'BackupDestinationDisconnected',
  'BackupRequested',
  'BackupDownloaded',
  'StorageConnectorCreated',
  'StorageConnectorUpdated',
  'StorageConnectorDeleted',
  'StorageConnectorMadeDefault',
  'StorageConnectorEnabled',
  'StorageConnectorDisabled',
  'EmailSettingsUpdated',
  'EmailTested',
  'EmailEnabled',
  'EmailDisabled',
] as const;

/* ── File storage (docs/26) ────────────────────────────────────────────── */

/** AWS itself, or a service that speaks its API at an address of its own (MinIO, R2, Wasabi). */
export type ObjectStorageKind = 'awsS3' | 's3Compatible';

/** A bucket clinics' files — and by default backups — are kept in. Never the secret: only whether one is saved. */
export interface StorageConnectorDto {
  id: number;
  name: string;
  kind: ObjectStorageKind;
  serviceUrl: string | null;
  region: string | null;
  bucket: string;
  rootFolder: string;
  forcePathStyle: boolean;
  keyId: string | null;
  hasSecret: boolean;
  isDefault: boolean;
  isEnabled: boolean;
  /** How many clinics keep files on it. */
  clinics: number;
  /** Files or backups are kept there: where it points is fixed, and it is switched off rather than deleted. */
  inUse: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  rowVersion: string;
}

/** `secret: null` keeps the saved one, for the same key ID. */
export interface SaveStorageConnectorRequest {
  name: string;
  kind: ObjectStorageKind;
  serviceUrl: string | null;
  region: string | null;
  bucket: string;
  rootFolder: string;
  forcePathStyle: boolean;
  keyId: string | null;
  secret: string | null;
  rowVersion: string | null;
}

export interface StorageTestResultDto {
  ok: boolean;
  message: string;
}

/* ── Backups (docs/25) ─────────────────────────────────────────────────── */

export type BackupProvider = 'storageConnector' | 'googleDrive' | 'oneDrive';
export type BackupTrigger = 'schedule' | 'manual';
export type BackupRunStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export type BackupItemKind = 'platformDatabase' | 'clinicDatabase' | 'clinicFiles';
export type BackupItemStatus = 'pending' | 'succeeded' | 'failed';

export interface BackupSettingsDto {
  enabled: boolean;
  everyHours: number;
  firstAtUtc: string;
  keepLocalRuns: number;
  destinationId: number | null;
  updatedAt: string | null;
  rowVersion: string | null;
}

export interface SaveBackupSettingsRequest {
  enabled: boolean;
  everyHours: number;
  firstAtUtc: string;
  keepLocalRuns: number;
  destinationId: number | null;
  rowVersion: string | null;
}

/** A place backups go. Never a secret: only whether one is saved. */
export interface BackupDestinationDto {
  id: number;
  name: string;
  provider: BackupProvider;
  folder: string;
  deleteAfterDays: number;
  /** The storage connector whose bucket it sends backups to. */
  connectorId: number | null;
  connectorName: string | null;
  bucket: string | null;
  keyId: string | null;
  hasSecret: boolean;
  account: string | null;
  connectedAt: string | null;
  ready: boolean;
  inUse: boolean;
  rowVersion: string;
}

/** `secret: null` keeps the saved one. */
export interface SaveBackupDestinationRequest {
  name: string;
  provider: BackupProvider;
  folder: string | null;
  deleteAfterDays: number;
  connectorId: number | null;
  keyId: string | null;
  secret: string | null;
  rowVersion: string | null;
}

export interface BackupItemDto {
  id: number;
  kind: BackupItemKind;
  clinicCode: string | null;
  status: BackupItemStatus;
  path: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  error: string | null;
  finishedAt: string | null;
  lastDownloadedAt: string | null;
}

export interface BackupRunDto {
  id: number;
  trigger: BackupTrigger;
  slotAt: string | null;
  status: BackupRunStatus;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  destinationId: number | null;
  destinationName: string | null;
  provider: BackupProvider | null;
  prefix: string | null;
  totalBytes: number;
  error: string | null;
  requestedBy: string | null;
  removedAt: string | null;
  items: BackupItemDto[];
}

export interface BackupOverviewDto {
  settings: BackupSettingsDto;
  everyHoursOptions: number[];
  timesUtc: string[];
  nextAt: string | null;
  problem: string | null;
  overdue: boolean;
  localFolder: string | null;
  /** Where backups go when no destination is chosen: the default storage connector, under `backups/`. */
  platformStorage: PlatformStorageDto | null;
  lastSucceeded: BackupRunDto | null;
  destinations: BackupDestinationDto[];
  runs: BackupRunDto[];
}

export interface PlatformStorageDto {
  connectorId: number;
  name: string;
  bucket: string;
  folder: string;
}

export interface BackupTestResultDto {
  ok: boolean;
  message: string;
}

export interface BackupDownloadDto {
  url: string;
  fileName: string;
  expiresInSeconds: number;
}

/** Where someone who asked for a clinic has got to. */
export type SignUpStatus = 'waiting' | 'created' | 'expired' | 'refused';

/** Somebody asking for a clinic of their own. */
export interface SignUpDto {
  id: number;
  code: string;
  businessName: string;
  contactName: string;
  email: string;
  phone: string | null;
  planId: number;
  planName: string;
  askedAt: string;
  expiresAt: string;
  status: SignUpStatus;
  decidedAt: string | null;
  clinicId: number | null;
  reason: string | null;
}

/** A bank account clinics can pay into. One is shown to them at a time. */
export interface ReceivingAccountDto {
  id: number;
  accountName: string;
  bankName: string;
  accountNumber: string;
  instructions: string | null;
  isShown: boolean;
  /** Whether a clinic has said it paid into it: then it can be hidden, but not removed. */
  hasTransfers: boolean;
  rowVersion: string;
}

export interface SaveReceivingAccountRequest {
  accountName: string;
  bankName: string;
  accountNumber: string;
  instructions: string | null;
  rowVersion: string | null;
}

/** Where a transfer a clinic says it sent stands. */
export type PaymentClaimStatus = 'waiting' | 'accepted' | 'refused';

/** A clinic saying it has paid Medzivo's bank account, and what became of it. */
export interface PaymentClaimDto {
  id: number;
  clinicId: number;
  clinicName: string;
  accountId: number;
  bankName: string;
  planId: number;
  planName: string;
  amount: string;
  paidOn: string;
  months: number;
  reference: string | null;
  note: string | null;
  claimedBy: string;
  claimedAt: string;
  status: PaymentClaimStatus;
  decidedAt: string | null;
  decidedBy: string | null;
  decision: string | null;
}

/** Where a clinic's request to move plan stands. */
export type PlanRequestStatus = 'pending' | 'approved' | 'refused' | 'withdrawn';

/** A clinic asking to move plan, and Medzivo's answer. */
export interface PlanRequestDto {
  id: number;
  clinicId: number;
  clinicName: string;
  planId: number;
  planName: string;
  monthlyPrice: string;
  fromPlanName: string;
  askedBy: string;
  note: string | null;
  askedAt: string;
  status: PlanRequestStatus;
  decidedAt: string | null;
  decidedBy: string | null;
  decision: string | null;
}
