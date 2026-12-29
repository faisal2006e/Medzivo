import type { ReactNode } from 'react';

/**
 * The frame of every page seen before signing in: whose door this is, one thing to
 * do, and a line underneath. The clinic's sign-in, the finder and a closed clinic
 * all stand in it, so they are the same width and the same distance from the top.
 */
export function SignedOutPage({
  brand,
  note,
  children,
}: {
  brand: ReactNode;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-frame px-4 pt-[14vh] pb-10 max-sm:pt-10">
      <div className="mx-auto w-full max-w-[24rem]">
        <div className="mb-5 flex px-px">{brand}</div>
        <main className="rounded-lg border border-rule bg-surface p-6 sm:p-7">{children}</main>
        {note ? <p className="mt-4 px-px text-xs text-graphite-600">{note}</p> : null}
      </div>
    </div>
  );
}
