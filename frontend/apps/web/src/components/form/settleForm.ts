import {
  get,
  type FieldPath,
  type FieldPathValue,
  type FieldValues,
  type UseFormReturn,
} from 'react-hook-form';

/**
 * How a form follows the server while somebody types in it: a field nobody touched takes the new
 * value, a typed one keeps its own. `keepDirty` goes with it, or the form would show the typed
 * words and yet count as saved.
 */
export const FOLLOW = { keepDirtyValues: true, keepDirty: true } as const;

/** Everything from the start, what was typed included. A reset takes its options from the form otherwise. */
export const START_OVER = { keepDirtyValues: false, keepDirty: false } as const;

/** Every field of a form's values, by its dotted name: `business.name`. */
function fieldNames(values: object, prefix = ''): string[] {
  return Object.entries(values).flatMap(([key, value]) =>
    value !== null && typeof value === 'object'
      ? fieldNames(value as object, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

/**
 * Takes what the server has just saved into the form. Whatever was typed while the save was on its
 * way stays, and still counts as unsaved.
 */
export function settleForm<V extends FieldValues>(
  form: UseFormReturn<V>,
  {
    sent,
    saved,
  }: {
    /** The form as it stood when Save was pressed. */
    sent: V;
    saved: V;
  },
): void {
  const typed = form.getValues();
  form.reset(saved, START_OVER);
  for (const name of fieldNames(typed) as FieldPath<V>[]) {
    const now = get(typed, name) as FieldPathValue<V, FieldPath<V>>;
    if (now !== get(sent, name)) form.setValue(name, now, { shouldDirty: true });
  }
}
