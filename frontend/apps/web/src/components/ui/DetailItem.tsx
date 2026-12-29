import React from 'react';

/**
 * Label above value, for a read-only detail pane, rendered as a `<dt>`/`<dd>`
 * pair, so wrap a set of them in a `<dl>`. The label is smaller and lighter on
 * purpose: in a block of twenty, the eye should land on the answers.
 */
export function DetailItem({
  label,
  children,
  wide,
}: {
  label: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-xs text-graphite-500">{label}</dt>
      <dd className="mt-0.5 text-base break-words text-ink">{children}</dd>
    </div>
  );
}

/**
 * The same pair on one line, label first: for a narrow column of facts about one
 * thing, where a stack of twenty two-line items would run off the screen.
 */
export function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(6.5rem,2fr)_3fr] gap-x-4 py-1.5 text-sm">
      <dt className="text-graphite-500">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}
