import type { ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';

/**
 * A short table on a page or in a dialog, drawn like the grid's: a quiet heading row, one rule
 * between rows, figures at the end of their column. For a list that is searched, sorted or paged,
 * use the grid instead.
 */
export function Table({
  label,
  minWidth = '',
  className = '',
  children,
}: {
  /** What the table is, for a screen reader, when no heading names it. */
  label?: string;
  /** A class such as `min-w-[36rem]`: narrower than this, the table scrolls inside its own frame. */
  minWidth?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    // Positioned, so that a heading only a screen reader reads scrolls with the table and does not widen the page.
    <div className={`relative overflow-x-auto overflow-y-hidden ${className}`}>
      <table aria-label={label} className={`w-full text-sm text-ink ${minWidth}`}>
        {children}
      </table>
    </div>
  );
}

const CELL = 'px-3 first:ps-5 last:pe-5';

export function Th({
  end = false,
  className = '',
  ...rest
}: ThHTMLAttributes<HTMLTableCellElement> & { /** Over a column of figures. */ end?: boolean }) {
  return (
    <th
      scope="col"
      {...rest}
      className={`${CELL} h-9 border-b border-rule bg-frame text-xs font-medium whitespace-nowrap text-graphite-600 ${
        end ? 'text-end' : 'text-start'
      } ${className}`}
    />
  );
}

export function Td({
  end = false,
  actions = false,
  className = '',
  ...rest
}: TdHTMLAttributes<HTMLTableCellElement> & {
  /** A figure. */
  end?: boolean;
  /** Holds the row's buttons: at the end, and no taller than a row of text. */
  actions?: boolean;
}) {
  return (
    <td
      {...rest}
      className={`${CELL} border-b border-rule-subtle ${
        actions
          ? 'py-0.5 text-end align-middle whitespace-nowrap'
          : `py-2 align-top ${end ? 'text-end tabular-nums' : 'text-start'}`
      } ${className}`}
    />
  );
}
