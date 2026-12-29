import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  refreshSession,
  setAccessToken,
  setPasswordChangeRequiredHandler,
  setSessionHandler,
  setUnauthenticatedHandler,
} from '@/api/client';
import {
  changePasswordRequest,
  enterSupportRequest,
  fetchMe,
  loginRequest,
  logoutRequest,
} from '@/features/auth/api';
import { markSupportVisitEnded } from '@/features/auth/supportVisit';
import { rememberBusinessName } from '@/features/auth/businessName';
import { setLocale } from '@/i18n';
import type { ChangePasswordRequest, MeDto, SessionDto } from '@/types/auth';
import { meetsRequirement, type PermissionRequirement } from '@/types/permissions';
import { applyFormatSettings, formatSettingsFromMe } from '@/utils/format';

/**
 * The session.
 *
 * `/me` (or the session a login/refresh returns) is the one source for
 * everything the UI decides: navigation, route guards, action buttons, the
 * business name, the interface language, currency and date formats. The
 * client mirrors authorization so the interface is honest; the API enforces it
 * so the product is safe (docs/06 §2). Neither substitutes for the other.
 */

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  user: MeDto | null;
  status: AuthStatus;
  login: (username: string, password: string, code?: string) => Promise<MeDto>;
  /** Opens a Medzivo Support visit with the code from its link (docs/27). */
  enterSupport: (code: string) => Promise<MeDto>;
  logout: () => Promise<void>;
  /** Any-of: true when the user holds at least one of the permissions (UX only). */
  can: (permission: PermissionRequirement) => boolean;
  /** Re-reads `/me` — after a change that affects the signed-in user. */
  refreshMe: () => Promise<MeDto>;
  /** Installs a session the server returned (login, change-password). */
  applySession: (session: SessionDto) => void;
  /** Changes the password and installs the new session it returns. */
  changePassword: (body: ChangePasswordRequest) => Promise<MeDto>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

const CHANNEL = 'medicore-auth';
/** Coming back to a tab re-reads `/me` at most this often. */
const REVALIDATE_AFTER_MS = 60_000;

type AuthMessage = { type: 'logout' } | { type: 'login' };

/** Tells the other tabs; a closed channel just means they catch up on their next request. */
function broadcast(channel: BroadcastChannel | null, message: AuthMessage): void {
  try {
    // BroadcastChannel is same-origin by definition: its postMessage takes no target origin.
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    channel?.postMessage(message);
  } catch {
    /* closed */
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<MeDto | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const channel = useRef<BroadcastChannel | null>(null);
  const userRef = useRef<MeDto | null>(null);

  const applyUser = useCallback((next: MeDto) => {
    applyFormatSettings(formatSettingsFromMe(next.settings));
    setLocale(next.settings?.regional?.locale);
    rememberBusinessName(next.settings?.business?.name);
    setUser(next);
    userRef.current = next;
    setStatus('authenticated');
  }, []);

  const applySession = useCallback(
    (session: SessionDto) => {
      setAccessToken(session.accessToken);
      applyUser(session.user);
    },
    [applyUser],
  );

  /** Ends the session locally: token, user, and everything the last user's session cached. */
  const clear = useCallback(() => {
    // A support visit that ended — signed out, ended by the clinic, or out of time — says so (docs/27).
    if (userRef.current?.support) markSupportVisitEnded();
    userRef.current = null;
    setAccessToken(null);
    // Without this the next person to sign in on a shared computer sees the last
    // person's data until each query refetches.
    queryClient.clear();
    setUser(null);
    setStatus('anonymous');
  }, [queryClient]);

  // The API client reports a failed refresh (session gone), every refreshed
  // session, and a 403 PASSWORD_CHANGE_REQUIRED — which marks the user so the
  // route guard sends them to the change-password form (docs/05 §1).
  useEffect(() => {
    setUnauthenticatedHandler(clear);
    setSessionHandler((session) => applyUser(session.user));
    setPasswordChangeRequiredHandler(() =>
      setUser((current) =>
        current && !current.mustChangePassword ? { ...current, mustChangePassword: true } : current,
      ),
    );
    return () => {
      setUnauthenticatedHandler(null);
      setSessionHandler(null);
      setPasswordChangeRequiredHandler(null);
    };
  }, [clear, applyUser]);

  // Bootstrap: the access token lives in memory only, so every page load goes
  // through the refresh cookie. Through the client's single-flight helper —
  // StrictMode's double effect joins the same request instead of replaying the cookie.
  useEffect(() => {
    let cancelled = false;
    void refreshSession().then((session) => {
      if (cancelled) return;
      if (session) {
        applySession(session);
        return;
      }
      setUser(null);
      setStatus('anonymous');
    });
    return () => {
      cancelled = true;
    };
  }, [applySession]);

  // Other tabs: a sign-out anywhere signs this tab out; a sign-in elsewhere lets
  // a signed-out tab pick up the (shared) cookie instead of asking again.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel(CHANNEL);
    channel.current = bc;
    bc.addEventListener('message', (event: MessageEvent<AuthMessage>) => {
      if (event.data?.type === 'logout' && statusRef.current === 'authenticated') clear();
      if (event.data?.type === 'login' && statusRef.current === 'anonymous') {
        void refreshSession().then((session) => {
          if (session) applySession(session);
        });
      }
    });
    return () => {
      bc.close();
      channel.current = null;
    };
  }, [clear, applySession]);

  const login = useCallback(
    async (username: string, password: string, code?: string) => {
      const session = await loginRequest({ username, password, ...(code ? { code } : {}) });
      queryClient.clear();
      applySession(session);
      broadcast(channel.current, { type: 'login' });
      return session.user;
    },
    [queryClient, applySession],
  );

  const enterSupport = useCallback(
    async (code: string) => {
      const session = await enterSupportRequest(code);
      queryClient.clear();
      applySession(session);
      broadcast(channel.current, { type: 'login' });
      return session.user;
    },
    [queryClient, applySession],
  );

  const logout = useCallback(async () => {
    // Revokes the refresh-token family server-side; works with an expired access
    // token. The session ends here regardless of the answer — an unreachable
    // server must not keep someone signed in.
    await logoutRequest().catch(() => undefined);
    clear();
    broadcast(channel.current, { type: 'logout' });
  }, [clear]);

  const refreshMe = useCallback(async () => {
    const me = await fetchMe();
    applyUser(me);
    return me;
  }, [applyUser]);

  const changePassword = useCallback(
    async (body: ChangePasswordRequest) => {
      // The security stamp rotates: every OTHER session is signed out, and this
      // one continues on the new session the response carries.
      const session = await changePasswordRequest(body);
      applySession(session);
      return session.user;
    },
    [applySession],
  );

  // Coming back to a long-idle tab re-reads `/me`: a permission taken away, or
  // the currency changed, while the page sat in the background.
  useEffect(() => {
    if (status !== 'authenticated') return;
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < REVALIDATE_AFTER_MS) return;
      last = Date.now();
      void refreshMe().catch(() => {
        /* Keeps the user it had; the next request will tell. */
      });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [status, refreshMe]);

  // Null while signed out: nobody holds anything then, not even "any signed-in user".
  const permissionSet = useMemo(() => (user ? new Set(user.permissions) : null), [user]);
  const can = useCallback(
    (permission: PermissionRequirement) =>
      permissionSet !== null && meetsRequirement(permissionSet, permission),
    [permissionSet],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      login,
      enterSupport,
      logout,
      can,
      refreshMe,
      applySession,
      changePassword,
    }),
    [user, status, login, enterSupport, logout, can, refreshMe, applySession, changePassword],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}

/** `usePermission(P.User.Create)` — any-of when given a list. */
export function usePermission(permission: PermissionRequirement): boolean {
  return useAuth().can(permission);
}
