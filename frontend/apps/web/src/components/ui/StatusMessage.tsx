import React from 'react';

export interface StatusMessageProps {
  title: React.ReactNode;
  /** What happened and what to do, in a sentence or two. */
  children?: React.ReactNode;
  /** The way on: one primary, perhaps one more. */
  actions?: React.ReactNode;
  /** Something to read out to support: a reference, a permission's name, an address. */
  detail?: React.ReactNode;
  /** The reader did not ask for this and must know: a crash, no access. */
  alert?: boolean;
  className?: string;
}

/**
 * A whole page that is a message: not found, no access, a crash. It stands where a
 * page's title stands, in words, because that is where the reader is looking.
 */
export function StatusMessage({
  title,
  children,
  actions,
  detail,
  alert = false,
  className = '',
}: StatusMessageProps) {
  return (
    <div className={`max-w-lg ${className}`} {...(alert ? { role: 'alert' } : {})}>
      <h1 className="text-xl font-semibold text-balance text-ink">{title}</h1>
      {children ? <div className="mt-2 text-base text-graphite-700">{children}</div> : null}
      {detail ? <div className="mt-3 text-sm break-words text-graphite-500">{detail}</div> : null}
      {actions ? <div className="mt-5 flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
