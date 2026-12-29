import React from 'react';

/*
 * One control style for the whole product: white, with an outline dark enough to
 * find. Grey is kept for what cannot be changed, so nobody has to try a field to
 * learn whether it takes typing. Focus darkens the outline and adds a ring; the
 * border keeps its width, or the row would shift. On a touch screen the text is
 * 16px, below which a phone zooms the page as the field is tapped.
 */
export const CONTROL =
  'w-full rounded-md border bg-surface px-3 text-base text-ink outline-none pointer-coarse:text-md ' +
  'transition-[border-color,box-shadow] duration-100 ' +
  'placeholder:text-graphite-500 border-field hover:border-graphite-500 ' +
  'focus:border-pen-600 focus:ring-2 focus:ring-pen-200 ' +
  'disabled:border-rule disabled:bg-inset disabled:text-graphite-600 ' +
  'read-only:border-rule read-only:bg-inset ' +
  'aria-[invalid=true]:border-strike-500 aria-[invalid=true]:focus:ring-strike-200';

export const CONTROL_HEIGHT = 'h-9 pointer-coarse:h-11';
/** In a row of filters over a list, as high as the buttons over it. */
const CONTROL_HEIGHT_SM = 'h-8 pointer-coarse:h-10';

export type InputProps = {
  value: string;
  onChange: (value: string) => void;
  type?: string;
  className?: string;
  /** Rendered inside the field's start edge — a currency symbol, a search glass. */
  prefix?: React.ReactNode;
  /** Rendered inside the field's end edge. */
  suffix?: React.ReactNode;
  size?: 'md' | 'sm';
} & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type' | 'prefix' | 'size'
>;

/** A text box. Takes a ref, so a form library (or a scanner desk) can move the focus to it. */
export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { value, onChange, type = 'text', className = '', prefix, suffix, size = 'md', ...rest },
  ref,
) {
  const height = size === 'sm' ? CONTROL_HEIGHT_SM : CONTROL_HEIGHT;
  const input = (
    <input
      {...rest}
      ref={ref}
      // A dialog looks for this, so the field keeps the focus it asked for.
      data-autofocus={rest.autoFocus ? '' : undefined}
      type={type}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`${CONTROL} ${height} ${prefix ? 'ps-9' : ''} ${suffix ? 'pe-10' : ''} ${className}`}
    />
  );
  if (!prefix && !suffix) return input;
  return (
    <div className="relative">
      {prefix ? (
        <span className="pointer-events-none absolute inset-y-0 start-0 flex w-9 items-center justify-center text-sm text-graphite-500">
          {prefix}
        </span>
      ) : null}
      {input}
      {suffix ? (
        <span className="pointer-events-none absolute inset-y-0 end-0 flex min-w-10 items-center justify-center pe-2 text-sm text-graphite-500">
          {suffix}
        </span>
      ) : null}
    </div>
  );
});

export type TextareaProps = {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  className?: string;
} & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'rows'>;

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { value, onChange, rows = 3, className = '', ...rest },
  ref,
) {
  return (
    <textarea
      {...rest}
      ref={ref}
      rows={rows}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`${CONTROL} py-2 ${className}`}
    />
  );
});
