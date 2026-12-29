import { cloneElement, useId, type ReactElement, type ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';
import type { FieldControlProps } from '@/components/ui/Field';

/** The rows of a section, with a light rule between them. */
export function SettingRows({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-rule-subtle">{children}</div>;
}

/**
 * One rule of a policy on one row: what it says at the start, its control in a column of its own at
 * the end, so a list of them is read down two edges. A number is a short field with its unit beside
 * it. The label is bound to the control, and an error is announced, as {@link Field} does.
 */
export function SettingRow({
  label,
  hint,
  unit,
  error,
  children,
}: {
  label: string;
  hint?: string;
  /** Beside the field: "minutes". Without one the control stands alone, as a checkbox does. */
  unit?: string;
  error?: string | undefined;
  children: ReactElement<FieldControlProps>;
}) {
  const id = useId();
  const note = error ?? hint;
  const noteId = `${id}-note`;
  const control = cloneElement(children, {
    id,
    'aria-invalid': error !== undefined,
    ...(note ? { 'aria-describedby': noteId } : {}),
  });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_10rem] items-start gap-x-6 py-3.5 first:pt-0 last:pb-0">
      <div className={unit ? 'pt-2 pointer-coarse:pt-3' : 'pointer-coarse:pt-2.5'}>
        <label htmlFor={id} className="block text-sm font-medium text-graphite-800">
          {label}
        </label>
        {error ? (
          <p
            id={noteId}
            role="alert"
            className="mt-1 flex items-start gap-1.5 text-sm text-strike-700"
          >
            <Icon name="alert" size={14} className="mt-[3px]" />
            <span>{error}</span>
          </p>
        ) : hint ? (
          <p id={noteId} className="mt-0.5 text-xs text-graphite-500">
            {hint}
          </p>
        ) : null}
      </div>
      {unit ? (
        <div className="flex items-center gap-2.5">
          <div className="w-16 shrink-0">{control}</div>
          <span className="text-sm text-graphite-600">{unit}</span>
        </div>
      ) : (
        control
      )}
    </div>
  );
}
