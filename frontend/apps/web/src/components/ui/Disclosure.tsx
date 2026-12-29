import React from 'react';
import { Icon } from './Icon';

/** Something few people need, folded away under a line that says what it is. */
export function Disclosure({
  summary,
  className = '',
  children,
}: {
  summary: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <details className={`group ${className}`}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-graphite-700 hover:text-ink pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
        <Icon
          name="chevronRight"
          size={14}
          className="text-graphite-500 transition-transform group-open:rotate-90 rtl:rotate-180"
        />
        {summary}
      </summary>
      {children}
    </details>
  );
}
