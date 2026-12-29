/**
 * The general settings groups (docs/16 §5) — the business and security
 * groups of `/api/settings/{group}` — and the
 * document numbering of `/api/document-sequences`.
 */

export interface BusinessSettings {
  name: string;
  legalName: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  taxNumber: string | null;
  /** Relative to the public media; changed only through `POST /settings/logo`. */
  logoPath: string | null;
}

export interface SecuritySettings {
  maxFailedLoginAttempts: number;
  lockoutMinutes: number;
  passwordMinLength: number;
  passwordRequiresDigit: boolean;
  passwordRequiresLetter: boolean;
  /** Accounts that manage users, roles or settings also sign in with an authenticator app. */
  requireMfaForPrivileged: boolean;
}

export type DocumentType =
  'patient' | 'appointment' | 'encounter' | 'prescription' | 'labOrder' | 'employee';

export const DOCUMENT_TYPES: readonly DocumentType[] = [
  'patient',
  'appointment',
  'encounter',
  'prescription',
  'labOrder',
  'employee',
];

export interface DocumentSequenceDto {
  documentType: DocumentType;
  /** May hold `{YYYY}`, the business year. */
  prefix: string;
  padding: number;
  nextNumber: number;
  /** The next number as it will be printed. */
  example: string;
}

/* ── Storage (docs/26 §5) ──────────────────────────────────────────────── */

/** AWS itself, or a service that speaks its API at an address of its own (MinIO, R2, Wasabi). */
export type ObjectStorageKind = 'awsS3' | 's3Compatible';

/** The clinic's own bucket. Never the secret: only whether one is saved. */
export interface FileStoreDto {
  id: number;
  kind: ObjectStorageKind;
  serviceUrl: string | null;
  region: string | null;
  bucket: string;
  folder: string;
  forcePathStyle: boolean;
  keyId: string | null;
  hasSecret: boolean;
  /** How many of the clinic's files are kept in it: while any are, where it points is fixed. */
  files: number;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  rowVersion: string;
}

/** Where the clinic's files are kept: this server, Medzivo's storage, or the clinic's own bucket. */
export interface ClinicStorageDto {
  place: 'server' | 'platform' | 'own';
  platformName: string | null;
  /** `bucket/customers/{clinic}` */
  platformLocation: string | null;
  own: FileStoreDto | null;
  /** Files still kept on this server — moved to storage on their own, a batch every few minutes. */
  filesOnServer: number;
}

/** `secret: null` keeps the saved one, for the same key ID. */
export interface SaveFileStoreRequest {
  kind: ObjectStorageKind;
  serviceUrl: string | null;
  region: string | null;
  bucket: string;
  folder: string | null;
  forcePathStyle: boolean;
  keyId: string | null;
  secret: string | null;
  rowVersion: string | null;
}

export interface StorageTestResultDto {
  ok: boolean;
  message: string;
}

export interface UpdateDocumentSequenceRequest {
  prefix: string;
  padding: number;
  /** Null: unchanged. Only ever forward. */
  nextNumber: number | null;
}

/** Where a Medzivo Support visit stands (docs/27). */
export type SupportSessionStatus = 'waiting' | 'active' | 'ended' | 'expired';

/** A Medzivo Support visit to the clinic, as Settings → Medzivo Support lists it. */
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

// ── The clinic's subscription ────────────────────────────────────

/** Where a clinic stands with Medzivo. */
export type ClinicStatus = 'trial' | 'active' | 'pastDue' | 'readOnly' | 'suspended' | 'cancelled';

/** Where a request to move plan stands. */
export type PlanRequestStatus = 'pending' | 'approved' | 'refused' | 'withdrawn';

/** A plan as the clinic is offered it. */
export interface PlanOfferDto {
  id: number;
  name: string;
  monthlyPrice: string;
  maxBranches: number | null;
  maxDoctors: number | null;
  maxUsers: number | null;
  description: string | null;
  isCurrent: boolean;
}

/** A request to move plan, and what Medzivo said about it. */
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

/** What Settings → Subscription shows. */
export interface ClinicSubscriptionDto {
  currency: string;
  status: ClinicStatus;
  plan: PlanOfferDto;
  /** Null: no limit. */
  limits: { branches: number | null; doctors: number | null; users: number | null };
  trialEndsAt: string | null;
  paidUntil: string | null;
  readOnlyFrom: string | null;
  plans: PlanOfferDto[];
  request: PlanRequestDto | null;
  history: PlanRequestDto[];
  /** Medzivo's own account to pay into, when it is taking bank transfers. */
  bankTransfer: BankAccountDto | null;
  /** What this clinic has said it sent by transfer, newest first. */
  transfers: PaymentClaimDto[];
  contact: string | null;
}

/** Where a clinic sends the money, when Medzivo takes bank transfers. */
export interface BankAccountDto {
  accountId: number;
  accountName: string;
  bankName: string;
  accountNumber: string;
  instructions: string | null;
}

/** Where a transfer the clinic says it sent stands. */
export type PaymentClaimStatus = 'waiting' | 'accepted' | 'refused';

/** A transfer the clinic says it sent, and what Medzivo said about it. */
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
