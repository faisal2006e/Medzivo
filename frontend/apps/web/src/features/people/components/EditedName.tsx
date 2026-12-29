import type { ReactNode } from 'react';

/**
 * The line under "Edit user", "Edit employee" and "Edit role": whose record it is, its state when
 * that is not the usual one, and a fact or two.
 */
export function EditedName({
  name,
  state = null,
  facts,
}: {
  name: string;
  state?: ReactNode;
  facts: (string | null)[];
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <span className="text-base font-medium text-ink">{name}</span>
      {state}
      <span>{facts.filter(Boolean).join(' · ')}</span>
    </span>
  );
}
