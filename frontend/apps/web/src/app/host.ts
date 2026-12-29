import { createContext, useContext } from 'react';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';

/**
 * What the address the app was opened on is (docs/20 §1, docs/21 §1): a clinic, the admin portal,
 * the clinic finder, the public website (docs/24), or nothing Medzivo knows. Asked once, before
 * anything else starts — the answer decides which app runs.
 */

export type ClinicStatus = 'trial' | 'active' | 'pastDue' | 'readOnly' | 'suspended' | 'cancelled';

export type HostKind = 'clinic' | 'platform' | 'finder' | 'unknown' | 'public';

export interface HostClinicDto {
  code: string;
  name: string;
  status: ClinicStatus;
  trialEndsAt: string | null;
  paidUntil: string | null;
  /** Past due only: the day the grace ends and the clinic turns read-only. */
  readOnlyFrom: string | null;
  /** Suspended or cancelled only: who to contact. */
  contact: string | null;
}

export interface HostDto {
  mode: 'single' | 'multi';
  kind: HostKind;
  /** `medicore.local`; null with one clinic per installation. */
  baseDomain: string | null;
  clinic: HostClinicDto | null;
  /** Whether sign-in uses an authenticator app on this server. When not, no page mentions one. */
  authenticator: boolean;
}

export async function fetchHost(signal?: AbortSignal): Promise<HostDto> {
  const host = await apiGet<HostDto>(API.PUBLIC.HOST, undefined, signal);
  // An API from before the switch does not say, and always uses the authenticator.
  return { ...host, authenticator: host.authenticator ?? true };
}

/** One clinic per installation: no banner, no portal — what the app was before Medzivo. */
export const SINGLE_CLINIC_HOST: HostDto = {
  mode: 'single',
  kind: 'clinic',
  baseDomain: null,
  clinic: null,
  authenticator: true,
};

/** Suspended and cancelled clinics are closed: nobody signs in (the API refuses every request too). */
export function isClosed(clinic: HostClinicDto | null): boolean {
  return clinic?.status === 'suspended' || clinic?.status === 'cancelled';
}

export const HostContext = createContext<HostDto>(SINGLE_CLINIC_HOST);

/** The address this clinic app runs on — with its plan's status when there are many clinics. */
export function useHost(): HostDto {
  return useContext(HostContext);
}

/**
 * Another address under the same domain, on this page's scheme and port — `greenfield.medicore.local`
 * from `app.medicore.local`, or `greenfield.localhost:5173` in development.
 */
export function addressUnder(baseDomain: string, label: string | null): string {
  const { protocol, port } = window.location;
  const host = label ? `${label}.${baseDomain}` : baseDomain;
  return `${protocol}//${host}${port ? `:${port}` : ''}/`;
}

/** Leaving for another address — an object, so a test can watch where the page would go. */
export const browserNavigation = {
  assign(url: string): void {
    window.location.assign(url);
  },
};
