/**
 * Auth wire shapes (docs/11 §1).
 */

export interface BusinessSettingsDto {
  name: string;
  /** Relative to the public media. */
  logoPath: string | null;
}

/** Digit grouping and decimal mark (RegionalCatalog.NumberFormats on the server). */
export type NumberFormatStyle = 'intl' | 'southAsian' | 'european' | 'spaced' | 'swiss';

/**
 * How the business writes dates, times, numbers and money, and its calendar —
 * one setting for the whole business (the NewSchoolSystems regional model).
 * The United Kingdom's by default.
 */
export interface RegionalSettingsDto {
  /** Interface language. */
  locale: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  /** IANA zone: the business calendar and clock. */
  timeZone: string;
  /** Tokens: `YYYY`, `MM`, `DD`, `D`, `MMM`, `MMMM`. */
  dateFormat: string;
  timeFormat: '12h' | '24h';
  /** 0 = Sunday … 6 = Saturday. */
  weekStartsOn: number;
  weekendDays: number[];
  numberFormat: NumberFormatStyle;
  /** ISO 4217. */
  currency: string;
  currencyDecimals: number;
  currencyDisplay: 'symbol' | 'code';
  phoneCode: string | null;
}

/** What a new password must be — the Security settings, checked again by the server. */
export interface PasswordPolicyDto {
  minLength: number;
  requiresLetter: boolean;
  requiresDigit: boolean;
}

export interface MeSettingsDto {
  business: BusinessSettingsDto;
  regional: RegionalSettingsDto;
  /** Absent from an older server: the default policy applies. */
  password?: PasswordPolicyDto;
}

/** `GET /public/regional` — what the sign-in page may know before anyone signs in. */
export interface PublicRegionalDto {
  businessName: string;
  regional: RegionalSettingsDto;
}

export interface MeRoleDto {
  id: number;
  name: string;
  isSuperAdmin: boolean;
}

/** On a Medzivo Support visit (docs/27): who from Medzivo is signed in, why, and until when. */
export interface SupportVisitDto {
  sessionId: number;
  staffName: string;
  staffEmail: string;
  reason: string;
  /** ISO-8601 UTC: the visit ends — and support is signed out — then. */
  endsAt: string;
}

/** A branch the user works in. */
export interface BranchRefDto {
  id: number;
  name: string;
  isDefault: boolean;
}

export interface MeDto {
  id: number;
  username: string;
  fullName: string;
  email: string | null;
  employeeId: number | null;
  role: MeRoleDto;
  mustChangePassword: boolean;
  /** Works in every branch of the clinic. */
  allBranches: boolean;
  branches: BranchRefDto[];
  /** The doctor this account signs as, if it is a doctor's. */
  doctor: { id: number; name: string } | null;
  /** Signs in with an authenticator app as well as the password. */
  hasAuthenticator: boolean;
  /** The clinic asks this account for an authenticator, and it has none yet. */
  mustSetUpMfa: boolean;
  /** Super Admin receives the full catalog, so the UI never special-cases it. */
  permissions: string[];
  settings: MeSettingsDto;
  /** The clinic's Medzivo Support account (docs/27). Absent from an older server. */
  isSupport?: boolean;
  /** Set only while Medzivo Support is signed in on a visit. */
  support?: SupportVisitDto | null;
}

/** Returned by login, refresh and change-password. */
export interface SessionDto {
  accessToken: string;
  /** ISO-8601 UTC. */
  expiresAt: string;
  user: MeDto;
}

export interface LoginRequest {
  username: string;
  password: string;
  /** The six digits from the authenticator app, once the server has asked for them. */
  code?: string;
}

/** A new authenticator secret: nothing changes until a code from it is given back. */
export interface MfaSetupDto {
  secret: string;
  otpAuthUri: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}
