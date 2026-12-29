import { isPathPermitted, ROUTES } from '@/routes/access';
import { firstPermittedPath, NAVIGATION } from '@/routes/navigation';
import { P } from '@/types/permissions';

/**
 * Where a user goes after signing in (docs/05 §1) — a pure function, so the
 * rule is unit-tested rather than rediscovered by clicking.
 *
 *  1. A password that must be changed comes first: `/profile?mustChange=1`.
 *  2. The URL they asked for, when it is a page they may open.
 *  3. `/dashboard` with Dashboard.View.
 *  4. The first page the navigation shows them.
 *  5. `/profile`, which every signed-in user may open.
 */
export const MUST_CHANGE_PASSWORD_URL = `${ROUTES.profile.path}?mustChange=1`;
/** And an authenticator the clinic asks for comes next. */
export const MUST_SET_UP_MFA_URL = `${ROUTES.profile.path}?mustSetUpMfa=1`;

export interface RedirectSubject {
  permissions: readonly string[];
  mustChangePassword: boolean;
  mustSetUpMfa?: boolean;
}

/**
 * A `returnUrl` we are willing to follow: a path on THIS origin. Anything that
 * could leave it — `https://…`, `//evil.example`, `/\evil` — or loop back to
 * the sign-in page is refused.
 */
export function sanitizeReturnUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  // Control characters (a smuggled newline or tab) have no business in a path.
  if ([...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null;
  const path = value.split(/[?#]/)[0] ?? '';
  if (path === '/login' || path.startsWith('/login/')) return null;
  return value;
}

export function resolvePostLoginRedirect(user: RedirectSubject, returnUrl?: string | null): string {
  if (user.mustChangePassword) return MUST_CHANGE_PASSWORD_URL;
  if (user.mustSetUpMfa) return MUST_SET_UP_MFA_URL;

  const granted = new Set(user.permissions);
  const requested = sanitizeReturnUrl(returnUrl);
  if (requested && isPathPermitted(requested, granted)) return requested;

  if (granted.has(P.Dashboard.View)) return ROUTES.dashboard.path;
  return firstPermittedPath(NAVIGATION, granted) ?? ROUTES.profile.path;
}
