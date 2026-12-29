import type { TFunction } from 'i18next';
import { fieldLabel, humanizeField, isRecord } from './diff';
import type { AuditLogDto, AuditValue } from './types';

/**
 * The words of the audit log. The server stores names out of its own code (`LabOrderItem`,
 * `RefreshTokenReuse`), and those are what is searched and filtered; on the screen, on paper and in a
 * file they read in the words of the menu. A name nobody has given words to is split into them.
 */
export interface AuditWords {
  actions: Record<string, string>;
  modules: Record<string, string>;
  records: Record<string, string>;
  fields: Record<string, string>;
}

export function auditWords(t: TFunction): AuditWords {
  return {
    actions: t('audit.actions', { returnObjects: true }),
    modules: t('audit.modules', { returnObjects: true }),
    records: t('audit.records', { returnObjects: true }),
    fields: t('audit.fields', { returnObjects: true }),
  };
}

/** `wordFor(words.records, 'LabOrder')` → "Laboratory request"; `'StockTake'` → "Stock take". */
export function wordFor(words: Record<string, string>, value: string): string {
  return Object.hasOwn(words, value) ? words[value]! : humanizeField(value);
}

/**
 * What to ask the server for when somebody types a word they read in a column: the stored name of
 * the one label it is, or else begins, or else is part of. Anything else is sent as typed.
 */
export function storedName(words: Record<string, string>): (typed: string) => string {
  const labels = Object.entries(words).map(([value, label]) => [value, label.toLocaleLowerCase()]);
  return (typed) => {
    const needle = typed.trim().toLocaleLowerCase();
    if (!needle) return typed;
    for (const fits of [
      (label: string) => label === needle,
      (label: string) => label.startsWith(needle),
      (label: string) => label.includes(needle),
    ]) {
      const hits = labels.filter(([, label]) => fits(label!));
      if (hits.length === 1) return hits[0]![0]!;
      if (hits.length > 1) return typed;
    }
    return typed;
  };
}

/** Something was taken away, or somebody was kept out: the few entries worth a colour in a long list. */
export function isAlarming(action: string): boolean {
  return ['Deleted', 'LoginFailed', 'LockedOut', 'RefreshTokenReuse'].includes(action);
}

/** What a record is called, when the entry recorded it. */
const NAMES = ['fullName', 'name', 'title', 'number', 'code'];

function recordedName(values: AuditValue | null): string | null {
  if (!isRecord(values)) return null;
  for (const key of NAMES) {
    const value = values[key];
    if (typeof value === 'string' && value && value !== '***') return value;
  }
  return null;
}

/** What happened, in a sentence: "sara changed laboratory request 6". */
export function auditSentence(t: TFunction, words: AuditWords, entry: AuditLogDto): string {
  const portal = /^patient:(.+)$/.exec(entry.userName ?? '');
  const who = portal
    ? t('audit.entry.portalUser', { login: portal[1]! })
    : (entry.userName ?? t('audit.entry.system'));
  const kind = wordFor(words.records, entry.entityName ?? entry.module);
  const which =
    (entry.action === 'Created' && recordedName(entry.newValues)) ||
    (entry.action === 'Deleted' && recordedName(entry.oldValues)) ||
    entry.recordId;
  const record = [kind.charAt(0).toLocaleLowerCase() + kind.slice(1), which]
    .filter(Boolean)
    .join(' ');
  const key = entry.recordId ? fieldLabel(entry.recordId) : kind;
  const sentences = t('audit.happened', { returnObjects: true });
  const action = Object.hasOwn(sentences, entry.action)
    ? (entry.action as keyof typeof sentences)
    : 'other';
  return t(`audit.happened.${action}`, {
    who,
    record,
    key,
    action: wordFor(words.actions, entry.action),
  });
}
