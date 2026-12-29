import React from 'react';

/**
 * An identifier: an employee code, a username, a permission's name. In the
 * product's own face, whose 0 and O cannot be confused; tabular, so a column of
 * them lines up. (A host name, a key or a path, which gets typed into another
 * computer, is `font-mono`.)
 */
export function Code({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={`text-graphite-700 tabular-nums ${className}`}>{children}</span>;
}
