import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/client';
import { ErrorCode } from '@/types/envelope';
import { platformKeys } from '../api';

/**
 * Why a dialog's save failed, in words. When somebody else saved the same record first, the page
 * behind the dialog also reads it again, so that opening the dialog once more shows what is there now.
 */
export function useSaveFailure(): (caught: unknown) => string {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useCallback(
    (caught) => {
      const error = toApiError(caught);
      if (error.code !== ErrorCode.ConcurrencyConflict) return error.message;
      void queryClient.invalidateQueries({ queryKey: platformKeys.all });
      return t('platform.changedMeanwhile');
    },
    [queryClient, t],
  );
}
