import { useAuth } from '@/hooks/useAuth';
import { resolvePostLoginRedirect } from './redirect';

/** Where "home" is for the signed-in user — the same rule as the post-login landing. */
export function useHomePath(): string {
  const { user } = useAuth();
  return user ? resolvePostLoginRedirect(user, null) : '/login';
}
