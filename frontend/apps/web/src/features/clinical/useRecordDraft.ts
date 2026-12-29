import { useState } from 'react';
import { same } from '@/utils/same';

/**
 * What is being typed against what the server has. The record read again (a refresh, somebody else's
 * change) is shown at once while nothing is being typed; otherwise it waits, and saving over it is
 * refused by its row version. `kept` is what of a draft reaches the server, where that is less than what
 * is typed: an empty box filled and emptied again is no change.
 */
export function useRecordDraft<TRecord extends { rowVersion: string }, TDraft>(
  record: TRecord | null,
  toDraft: (record: TRecord) => TDraft,
  empty: () => TDraft,
  kept: (draft: TDraft) => unknown = (draft) => draft,
) {
  const [draft, setDraft] = useState<TDraft>(() => (record ? toDraft(record) : empty()));
  const [saved, setSaved] = useState(draft);
  const [version, setVersion] = useState(record?.rowVersion ?? null);
  const dirty = draft !== saved && !same(kept(draft), kept(saved));
  if (record && record.rowVersion !== version && !dirty) {
    const next = toDraft(record);
    setDraft(next);
    setSaved(next);
    setVersion(record.rowVersion);
  }
  return {
    draft,
    dirty,
    version,
    change: (over: Partial<TDraft>) => setDraft((current) => ({ ...current, ...over })),
    /** What was sent is on the server now; anything typed since is still unsaved. */
    settle: (sent: TDraft, rowVersion: string) => {
      setSaved(sent);
      setVersion(rowVersion);
    },
    /** Lets go of what was typed and shows this record instead: the server's, just read. */
    take: (latest: TRecord) => {
      const next = toDraft(latest);
      setDraft(next);
      setSaved(next);
      setVersion(latest.rowVersion);
    },
  };
}
