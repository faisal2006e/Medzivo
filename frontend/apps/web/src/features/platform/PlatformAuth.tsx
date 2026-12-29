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
import { platformAuth, refreshPlatformSession, setPlatformHandlers, setPlatformToken } from './api';
import type { PlatformSessionDto, PlatformUserDto } from './types';

/**
 * The admin portal's session (docs/20 §8). The same model as a clinic's — memory token, rotating
 * HttpOnly refresh cookie, a page load that starts with a refresh — with its own cookie, audience
 * and channel, so a portal session and a clinic session never mix.
 */

export type PlatformAuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface PlatformAuthValue {
  status: PlatformAuthStatus;
  user: PlatformUserDto | null;
  /** Installs a session the server returned (the code step, a password change). */
  applySession: (session: PlatformSessionDto) => void;
  changePassword: (currentPassword: string, newPassword: string) => Promise<PlatformUserDto>;
  logout: () => Promise<void>;
}

export const PlatformAuthContext = createContext<PlatformAuthValue | null>(null);

const CHANNEL = 'medicore-platform-auth';

type AuthMessage = { type: 'logout' } | { type: 'login' };

function broadcast(channel: BroadcastChannel | null, message: AuthMessage): void {
  try {
    // BroadcastChannel is same-origin by definition: its postMessage takes no target origin.
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    channel?.postMessage(message);
  } catch {
    /* closed */
  }
}

export function PlatformAuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<PlatformAuthStatus>('loading');
  const [user, setUser] = useState<PlatformUserDto | null>(null);
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const channel = useRef<BroadcastChannel | null>(null);

  const applySession = useCallback((session: PlatformSessionDto) => {
    setPlatformToken(session.accessToken);
    setUser(session.user);
    setStatus('authenticated');
  }, []);

  const clear = useCallback(() => {
    setPlatformToken(null);
    queryClient.clear();
    setUser(null);
    setStatus('anonymous');
  }, [queryClient]);

  useEffect(() => {
    setPlatformHandlers({
      signedOut: clear,
      session: (session) => {
        setUser(session.user);
        setStatus('authenticated');
      },
      passwordChangeRequired: () =>
        setUser((current) =>
          current && !current.mustChangePassword
            ? { ...current, mustChangePassword: true }
            : current,
        ),
    });
    return () =>
      setPlatformHandlers({ signedOut: null, session: null, passwordChangeRequired: null });
  }, [clear]);

  // Every page load starts with the refresh cookie: the access token lives in memory only.
  useEffect(() => {
    let cancelled = false;
    void refreshPlatformSession().then((session) => {
      if (cancelled) return;
      if (session) applySession(session);
      else setStatus('anonymous');
    });
    return () => {
      cancelled = true;
    };
  }, [applySession]);

  // A sign-out in one tab signs the others out; a sign-in lets a signed-out tab pick it up.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel(CHANNEL);
    channel.current = bc;
    bc.addEventListener('message', (event: MessageEvent<AuthMessage>) => {
      if (event.data?.type === 'logout' && statusRef.current === 'authenticated') clear();
      if (event.data?.type === 'login' && statusRef.current === 'anonymous') {
        void refreshPlatformSession().then((session) => {
          if (session) applySession(session);
        });
      }
    });
    return () => {
      bc.close();
      channel.current = null;
    };
  }, [clear, applySession]);

  const signedIn = useCallback(
    (session: PlatformSessionDto) => {
      queryClient.clear();
      applySession(session);
      broadcast(channel.current, { type: 'login' });
    },
    [queryClient, applySession],
  );

  const logout = useCallback(async () => {
    // Ends the session here whatever the answer: an unreachable server must not keep anyone in.
    await platformAuth.logout().catch(() => undefined);
    clear();
    broadcast(channel.current, { type: 'logout' });
  }, [clear]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const session = await platformAuth.changePassword(currentPassword, newPassword);
      applySession(session);
      return session.user;
    },
    [applySession],
  );

  const value = useMemo<PlatformAuthValue>(
    () => ({ status, user, applySession: signedIn, changePassword, logout }),
    [status, user, signedIn, changePassword, logout],
  );

  return <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>;
}

export function usePlatformAuth(): PlatformAuthValue {
  const context = useContext(PlatformAuthContext);
  if (!context) throw new Error('usePlatformAuth must be used inside <PlatformAuthProvider>');
  return context;
}
