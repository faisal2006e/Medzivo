import { useCallback } from 'react';
import { get, type FieldPath, type FieldValues, type UseFormReturn } from 'react-hook-form';
import { ApiError } from '@/api/client';

/**
 * Server validation → form fields.
 *
 * The API answers a bad request with `errors.fields`, keyed by camelCase
 * request property paths (`username`, `permissionCodes[2]`) — for a 400
 * VALIDATION_ERROR, a PASSWORD_POLICY and a 409 DUPLICATE alike. This puts each
 * message on its field so the user sees it where they would fix it, and
 * focuses the first one.
 *
 *   const applyServerErrors = useServerErrors(form);
 *   …catch (error) { if (!applyServerErrors(error)) toast.error(errorMessage(error)); }
 *
 * Returns true only when EVERY field error landed on a field of this form —
 * anything else (no field errors at all, or one for a field the form does not
 * show) is for the caller to report some other way.
 */
export interface ServerErrorOptions<T extends FieldValues> {
  /** Server path → form field, where the form names a field differently (`password` → `newPassword`). */
  fieldMap?: Partial<Record<string, FieldPath<T>>>;
}

/** `permissionCodes[2]` → `permissionCodes.2` (React Hook Form's dot paths). */
export function toFormPath(serverPath: string): string {
  return serverPath.replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
}

export function mapServerErrors<T extends FieldValues>(
  form: Pick<UseFormReturn<T>, 'getValues' | 'setError'>,
  error: unknown,
  options: ServerErrorOptions<T> = {},
): boolean {
  if (!(error instanceof ApiError) || !error.fields) return false;
  const entries = Object.entries(error.fields).filter(
    ([, messages]) => Array.isArray(messages) && messages.length > 0,
  );
  if (entries.length === 0) return false;

  const values = form.getValues() as Record<string, unknown>;
  const exists = (path: string) => path !== '' && get(values, path) !== undefined;

  /** The field to show a message on: the path itself, else its nearest existing parent. */
  const resolve = (serverPath: string): string | null => {
    const mapped = options.fieldMap?.[serverPath];
    if (mapped) return mapped;
    const candidates = [toFormPath(serverPath)];
    // Tolerate a PascalCase key (`Username`) from a server that forgot its casing policy.
    const first = candidates[0]!;
    candidates.push(first.charAt(0).toLowerCase() + first.slice(1));
    for (const candidate of candidates) {
      let path = candidate;
      while (path) {
        if (exists(path)) return path;
        const cut = path.lastIndexOf('.');
        path = cut > 0 ? path.slice(0, cut) : '';
      }
    }
    return null;
  };

  const collected = new Map<string, string[]>();
  let allMapped = true;
  for (const [serverPath, messages] of entries) {
    const target = resolve(serverPath);
    if (!target) {
      allMapped = false;
      continue;
    }
    collected.set(target, [...(collected.get(target) ?? []), ...messages]);
  }

  let first = true;
  collected.forEach((messages, target) => {
    form.setError(
      target as FieldPath<T>,
      { type: 'server', message: [...new Set(messages)].join(' ') },
      { shouldFocus: first },
    );
    first = false;
  });

  return allMapped;
}

export function useServerErrors<T extends FieldValues>(
  form: Pick<UseFormReturn<T>, 'getValues' | 'setError'>,
  options: ServerErrorOptions<T> = {},
): (error: unknown) => boolean {
  // Keyed by content: callers pass the options inline, and a fresh object each
  // render must not hand back a fresh function.
  const fieldMapKey = JSON.stringify(options.fieldMap ?? {});
  return useCallback(
    (error: unknown) =>
      mapServerErrors(form, error, {
        fieldMap: JSON.parse(fieldMapKey) as ServerErrorOptions<T>['fieldMap'],
      }),
    [form, fieldMapKey],
  );
}
