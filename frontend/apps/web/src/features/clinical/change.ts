import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/api/queryKeys';
import { useToast } from '@/components/ui/toast';
import { useErrorReporter } from '@/hooks/useErrorReporter';

/**
 * What a change to one record may be shown by: a signed prescription is on the patient's timeline, a
 * verified result on the dashboard, a finished visit on the appointment list.
 */
const CLINICAL = [
  queryKeys.patients.all,
  queryKeys.appointments.all,
  queryKeys.encounters.all,
  queryKeys.followUps.all,
  queryKeys.prescriptions.all,
  queryKeys.labOrders.all,
  queryKeys.documents.all,
  queryKeys.print.all,
  queryKeys.dashboard.all,
];

export function useInvalidateClinical() {
  const client = useQueryClient();
  return useCallback(
    () => Promise.all(CLINICAL.map((queryKey) => client.invalidateQueries({ queryKey }))),
    [client],
  );
}

/**
 * Runs one change to the record: busy while it runs, a word when it is done, the server's own message
 * when it is refused, and every clinical query read again afterwards.
 */
export function useChange() {
  const invalidate = useInvalidateClinical();
  const report = useErrorReporter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  /** The answer, or undefined when it failed (the user has been told). */
  const run = useCallback(
    async <T>(work: () => Promise<T>, done?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const result = await work();
        if (done) toast.success(done);
        void invalidate();
        return result;
      } catch (error) {
        report(error);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [invalidate, report, toast],
  );

  return { run, busy, invalidate };
}
