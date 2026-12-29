import { useId, type ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';

/**
 * The paper a visit or a prescription is written on: one sheet, the headings down its margin, a rule
 * between the parts. It looks the same while it is written and once it is signed.
 */
export function Sheet({
  heading,
  actions,
  children,
}: {
  /** Which record this is: its number, whose, where and when. */
  heading: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="@container">
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 sm:px-5">
        <h2 className="text-sm text-graphite-600">{heading}</h2>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </Card>
  );
}

const ROW =
  'grid gap-x-4 border-t border-rule px-4 sm:px-5 @2xl:grid-cols-[10.5rem_minmax(0,1fr)]';
/** Half a step lower beside the text than above it, so both stand on one line. */
const MARGIN = 'pt-3 text-sm font-medium text-graphite-600 @2xl:pt-3.5 @2xl:pb-3';

/** One part of the sheet: what it is called in the margin, what it says beside it. */
export function SheetPart({
  label,
  hint,
  as: Heading = 'h3',
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  as?: 'h3' | 'p';
  children: ReactNode;
}) {
  return (
    <section className={ROW}>
      <div className={MARGIN}>
        <Heading>{label}</Heading>
        {hint ? <p className="mt-0.5 text-xs font-normal text-graphite-500">{hint}</p> : null}
      </div>
      <div className="min-w-0 pt-1.5 pb-3 @2xl:pt-3">{children}</div>
    </section>
  );
}

/** Whose word this is and since when, at the foot of the sheet, where a signature goes. */
export function SheetSignature({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 border-t border-rule px-4 py-3 text-sm text-graphite-500 sm:px-5">
      <Icon name="checkCircle" size={16} className="mt-0.5 text-mark-600" />
      <div>{children}</div>
    </div>
  );
}

/**
 * A part that is written: a box one types in, like every other, that grows with what is written in it.
 */
export function SheetWriting({
  label,
  hint,
  error,
  value,
  maxLength,
  short = false,
  onChange,
}: {
  label: string;
  hint?: string;
  error?: string | undefined;
  value: string;
  maxLength: number;
  /** One line is the usual answer. */
  short?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={ROW}>
      <div className={MARGIN}>
        <label htmlFor={id}>{label}</label>
        {hint ? (
          <p id={`${id}-hint`} className="mt-0.5 text-xs font-normal text-graphite-500">
            {hint}
          </p>
        ) : null}
      </div>
      <div className="min-w-0 pt-1.5 pb-3 @2xl:pt-2">
        <textarea
          id={id}
          rows={short ? 1 : 2}
          maxLength={maxLength}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          className={
            'block w-full resize-y rounded-md border border-field bg-surface px-3 py-2 ' +
            'text-base leading-relaxed text-ink outline-none transition-[border-color,box-shadow] duration-100 ' +
            'supports-[field-sizing:content]:field-sizing-content supports-[field-sizing:content]:resize-none ' +
            'hover:border-graphite-400 focus:border-pen-600 focus:ring-2 focus:ring-pen-200 pointer-coarse:text-md ' +
            'aria-[invalid=true]:border-strike-500 aria-[invalid=true]:focus:ring-strike-200 ' +
            (short ? 'min-h-10' : 'min-h-16')
          }
        />
        {error ? (
          <p id={`${id}-error`} role="alert" className="mt-1 flex items-start gap-1.5 text-sm text-strike-700">
            <Icon name="alert" size={14} className="mt-0.5" />
            <span>{error}</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}
