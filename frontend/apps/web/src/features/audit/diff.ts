import type { AuditValue } from './types';

/** The mark the server writes instead of a secret (`AuditTrail.Redacted`). */
export const REDACTED = '***';

/** One field of an audit entry: what it was and what it became. `undefined`: that side did not record it. */
export interface AuditFieldRow {
  field: string;
  before: AuditValue | undefined;
  after: AuditValue | undefined;
  changed: boolean;
}

export type AuditRecord = { [key: string]: AuditValue };

export function isRecord(value: AuditValue | null | undefined): value is AuditRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Two stored values are the same when their JSON is (key order as written). */
export function sameValue(a: AuditValue | undefined, b: AuditValue | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * An entry's fields, one row each, in the order they were written: the union of the before
 * and after objects' keys. An update records only the fields that changed; a creation only the
 * after, a deletion only the before; an event may record whole objects (a settings group) — so
 * `changed` tells the rows that differ from those that did not. A value that is not an object
 * becomes one row with no field name.
 */
export function auditRows(before: AuditValue | null, after: AuditValue | null): AuditFieldRow[] {
  if (!isRecord(before) && !isRecord(after)) {
    if (before === null && after === null) return [];
    return [
      {
        field: '',
        before: before ?? undefined,
        after: after ?? undefined,
        changed: !sameValue(before ?? undefined, after ?? undefined),
      },
    ];
  }
  const was: AuditRecord = isRecord(before) ? before : {};
  const now: AuditRecord = isRecord(after) ? after : {};
  const keys = [...new Set([...Object.keys(was), ...Object.keys(now)])];
  return keys.map((field) => {
    const b = Object.hasOwn(was, field) ? was[field] : undefined;
    const a = Object.hasOwn(now, field) ? now[field] : undefined;
    return { field, before: b, after: a, changed: !sameValue(b, a) };
  });
}

/** Which way an entry reads: a new record, a removed one, or before → after. */
export function auditShape(
  before: AuditValue | null,
  after: AuditValue | null,
): 'created' | 'deleted' | 'changed' {
  if (before === null && after !== null) return 'created';
  if (after === null && before !== null) return 'deleted';
  return 'changed';
}

/** A value there is nothing to read in. */
export function isEmpty(value: AuditValue | undefined): boolean {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0);
}

/** `retailPrice` → "Retail price", `tax_number` → "Tax number". */
export function humanizeField(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1).toLowerCase() : key;
}

/**
 * A stored field's name for somebody who never sees the database: `patientId` → "Patient",
 * `isActive` → "Active", `clinic.workingHours` → "Clinic working hours".
 */
export function fieldLabel(key: string): string {
  const plain = key.replace(/^is(?=[A-Z])/, '').replace(/(?<=[a-z])Id$/, '');
  return humanizeField(plain.replace(/[.:]+/g, ' '));
}
