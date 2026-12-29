import React from 'react';

const CHECK_MARK =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='white'%3E%3Cpath d='M12.2 4.8a1 1 0 0 1 0 1.4l-5 5a1 1 0 0 1-1.4 0l-2-2a1 1 0 0 1 1.4-1.4l1.3 1.3 4.3-4.3a1 1 0 0 1 1.4 0Z'/%3E%3C/svg%3E\")";

const DASH_MARK =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='white'%3E%3Crect x='4' y='7' width='8' height='2' rx='1'/%3E%3C/svg%3E\")";

const BOX =
  'shrink-0 cursor-pointer appearance-none rounded-sm border border-graphite-400 bg-surface bg-contain ' +
  'transition-colors checked:border-pen-600 checked:bg-pen-600 hover:border-pen-600 ' +
  'indeterminate:border-pen-600 indeterminate:bg-pen-600 disabled:cursor-not-allowed';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
  /** Some-but-not-all: a module's "select all" when part of it is ticked. */
  indeterminate?: boolean;
  name?: string;
  id?: string;
  onBlur?: () => void;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  className?: string;
}

/**
 * A checkbox with its label, as one target. Split into an `<input>` and a
 * floating `<label>` it becomes a 16px hit area beside text that also happens
 * to work; this makes the whole row clickable, which is what everyone tries first.
 */
export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  {
    checked,
    onChange,
    label,
    hint,
    disabled,
    indeterminate = false,
    name,
    id,
    onBlur,
    className = '',
    ...aria
  },
  forwardedRef,
) {
  const innerRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (innerRef.current) innerRef.current.indeterminate = indeterminate && !checked;
  }, [indeterminate, checked]);

  const setRef = (node: HTMLInputElement | null) => {
    innerRef.current = node;
    if (typeof forwardedRef === 'function') forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const mark = checked ? CHECK_MARK : indeterminate ? DASH_MARK : undefined;

  return (
    <label
      className={`flex items-start gap-2.5 pointer-coarse:py-2.5 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'} ${className}`}
    >
      <input
        {...aria}
        ref={setRef}
        type="checkbox"
        name={name}
        id={id}
        checked={checked}
        disabled={disabled}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.checked)}
        className={`mt-0.5 size-4 pointer-coarse:mt-0 pointer-coarse:size-5 ${BOX} ${disabled ? 'opacity-55' : ''}`}
        style={mark ? { backgroundImage: mark } : undefined}
      />
      <span className="min-w-0">
        {/* Not the hint: it says why the box is off, and has to be read. */}
        <span className={`block text-sm ${disabled ? 'text-graphite-500' : 'text-ink'}`}>
          {label}
        </span>
        {hint ? <span className="mt-0.5 block text-xs text-graphite-500">{hint}</span> : null}
      </span>
    </label>
  );
});

/** A checkbox sized for a toolbar rather than a form row. */
export function ToggleFilter({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-graphite-600 select-none hover:text-ink pointer-coarse:min-h-10">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className={`size-4 pointer-coarse:size-5 ${BOX}`}
        style={checked ? { backgroundImage: CHECK_MARK } : undefined}
      />
      {label}
    </label>
  );
}
