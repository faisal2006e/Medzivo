import React, { useId } from 'react';
import { Icon } from './Icon';

/**
 * Form layout primitives.
 *
 * Small on purpose. They exist for the parts every hand-rolled form gets wrong:
 * the label is bound to the control, the error is announced and linked with
 * `aria-describedby`, `aria-invalid` is set, and the required marker is not
 * carried by colour alone.
 */

/**
 * A group of fields about one thing. On a wide page what the group is stands
 * beside the fields, so somebody scrolling reads the headings down one edge; where
 * there is less room (a dialog, a phone) it stands above them. The width that
 * matters is the section's own, not the window's. Groups are separated by a rule.
 */
export function FormSection({
  title,
  hint,
  cols = 2,
  large = false,
  actions,
  children,
}: {
  title: string;
  hint?: React.ReactNode;
  /** One column for a narrow rail, where two columns of short fields read worse. */
  cols?: 1 | 2;
  /** The heading of a page whose text is larger too: a patient's. */
  large?: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="@container border-t border-rule pt-6 pb-8 first:border-t-0 first:pt-0">
      <div className="grid gap-x-10 gap-y-4 @3xl:grid-cols-[14rem_minmax(0,1fr)]">
        <div>
          <h2 className={`font-semibold text-ink ${large ? 'text-md' : 'text-base'}`}>{title}</h2>
          {hint ? <p className="mt-1 text-sm text-graphite-500">{hint}</p> : null}
          {actions ? <div className="mt-3 flex items-center gap-2">{actions}</div> : null}
        </div>
        {/* `Field wide` spans the row, however many columns it has. */}
        <div
          className={
            cols === 2 ? 'grid content-start gap-x-5 gap-y-4 @lg:grid-cols-2' : 'space-y-4'
          }
        >
          {children}
        </div>
      </div>
    </section>
  );
}

/** The props `Field` injects into its control. */
export interface FieldControlProps {
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
}

export interface FieldProps {
  label: string;
  required?: boolean;
  errors?: string[] | undefined;
  /** Spans the whole row of a two/three-column section. */
  wide?: boolean;
  hint?: React.ReactNode;
  /** Use a known id instead of a generated one (for tests or an external `<label>`). */
  id?: string;
  children: React.ReactElement<FieldControlProps>;
}

export function Field({ label, required, errors, wide, hint, id: fixedId, children }: FieldProps) {
  const generated = useId();
  const id = fixedId ?? generated;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const messages = (errors ?? []).filter(Boolean);
  const invalid = messages.length > 0;

  return (
    // `col-span-full`, not a fixed span: the row is two columns in a dialog and
    // three in a wide form, and `1 / -1` spans exactly the columns that exist.
    <div className={wide ? 'col-span-full' : undefined}>
      <label
        htmlFor={id}
        className="mb-1.5 flex items-center gap-1 text-sm font-medium text-graphite-800"
      >
        {label}
        {/* Text, not just a colour: a required marker nobody can perceive is not a marker. */}
        {required ? (
          <span className="text-strike-600" aria-hidden>
            *
          </span>
        ) : null}
      </label>

      {React.cloneElement(children, {
        id,
        'aria-invalid': invalid,
        ...(required ? { 'aria-required': true } : {}),
        ...(invalid ? { 'aria-describedby': errorId } : hint ? { 'aria-describedby': hintId } : {}),
      })}

      {invalid ? (
        <p
          id={errorId}
          role="alert"
          className="mt-1.5 flex items-start gap-1.5 text-sm text-strike-700"
        >
          <Icon name="alert" size={14} className="mt-[3px]" />
          <span>{messages.join(' ')}</span>
        </p>
      ) : hint ? (
        <p id={hintId} className="mt-1.5 text-xs text-graphite-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
