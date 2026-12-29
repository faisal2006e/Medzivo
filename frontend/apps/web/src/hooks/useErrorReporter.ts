import { useCallback } from 'react';
import { toApiError } from '@/api/client';
import { useToast } from '@/components/ui/toast';
import { ErrorCode } from '@/types/envelope';

/**
 * The one way a page reports a failed request: field errors onto the form when
 * it can place them all, otherwise the server's message as an error toast.
 *
 * Says nothing for an aborted request (not a failure), nor for 403
 * PASSWORD_CHANGE_REQUIRED — the session is already on its way to the
 * change-password form, which explains itself.
 */
export function useErrorReporter() {
  const toast = useToast();
  return useCallback(
    (error: unknown, applyServerErrors?: (error: unknown) => boolean) => {
      const apiError = toApiError(error);
      if (apiError.cancelled || apiError.code === ErrorCode.PasswordChangeRequired) return;
      if (applyServerErrors?.(apiError)) return;
      toast.error(apiError.message);
    },
    [toast],
  );
}
