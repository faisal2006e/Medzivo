import React from 'react';

export interface EmptyStateProps {
  title: string;
  body?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

/**
 * What a screen shows when there is nothing to show. Always says what would
 * put something here: "no users yet" is a dead end; "no users yet, add the
 * first one" is an answer. Words only, no picture.
 */
export function EmptyState({ title, body, action, className = '' }: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center px-6 py-12 text-center ${className}`}
    >
      <h2 className="text-base font-medium text-ink">{title}</h2>
      {body ? <p className="mt-1 max-w-sm text-sm text-balance text-graphite-500">{body}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
