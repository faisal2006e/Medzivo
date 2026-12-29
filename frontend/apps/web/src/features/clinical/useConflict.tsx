import { useState } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { ConflictNotice } from '@/components/form';
import { useErrorReporter } from '@/hooks/useErrorReporter';

/**
 * Somebody else saved the record first. The notice stays until their version is really here: letting go
 * of what was typed before that would call it saved. Every refusal says it again and takes the focus.
 */
export function useConflict<TRecord>(detail: QueryKey, take: (latest: TRecord) => void) {
  const client = useQueryClient();
  const report = useErrorReporter();
  const [refusals, setRefusals] = useState(0);

  const load = async () => {
    // The notice goes, and the button with it: the keyboard carries on from the page it was on.
    const page = document.activeElement?.closest<HTMLElement>('[role="tabpanel"]');
    try {
      await client.refetchQueries({ queryKey: detail, exact: true }, { throwOnError: true });
    } catch (error) {
      report(error);
      return;
    }
    const latest = client.getQueryData<TRecord>(detail);
    if (latest === undefined) return;
    take(latest);
    setRefusals(0);
    // The lists it stands in were as old as the page was.
    void client.invalidateQueries({ queryKey: detail.slice(0, 1) });
    page?.focus({ preventScroll: true });
  };

  return {
    refused: () => setRefusals((count) => count + 1),
    notice: refusals > 0 ? <ConflictNotice key={refusals} onLoad={() => void load()} /> : null,
  };
}
