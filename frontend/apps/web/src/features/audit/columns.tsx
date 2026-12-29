import type { Column } from '@medicore/data-grid';
import type { TFunction } from 'i18next';
import { codeColumn, dateTimeColumn, textColumn } from '@/components/grid/columns';
import { isAlarming, storedName, wordFor, type AuditWords } from './labels';
import type { AuditLogListRow } from './types';

function inWords(map: Record<string, string>): Partial<Column> {
  const words = (value: unknown) =>
    value == null || value === '' ? '' : wordFor(map, String(value));
  return {
    cellRenderer: words,
    exportText: words,
    searchValueTransformer: storedName(map),
  };
}

/**
 * Grid `audit-logs`: newest first. What happened is the row's link: it opens the entry. The
 * names the server stores are shown in words, and searched, printed and exported by them.
 */
export function auditColumns(
  t: TFunction,
  words: AuditWords,
  onOpen: (id: number) => void,
  /** Reports by the name on their page; the log has their code. */
  reports: Record<string, string>,
): Column[] {
  // A patient signs in to the portal with a phone number, and has no name here.
  const who = (value: unknown) => {
    const name = typeof value === 'string' ? value : '';
    const portal = /^patient:(.+)$/.exec(name);
    return portal ? t('audit.columns.portalUser', { login: portal[1]! }) : name;
  };
  const which = (value: unknown, row?: AuditLogListRow) => {
    const id = value == null ? '' : String(value);
    if (row?.entityName !== 'Report') return id;
    return /^custom-0$/.test(id) ? t('audit.columns.newReport') : (reports[id] ?? id);
  };
  const reportCode = storedName({ ...reports, 'custom-0': t('audit.columns.newReport') });
  // What `who` writes, turned back: "Patient +92 321 5550010" is stored as "patient:+92 321 5550010".
  const patient = t('audit.columns.portalUser', { login: '' }).trim().toLocaleLowerCase();
  const storedWho = (typed: string) => {
    const text = typed.trim();
    const login = text.slice(patient.length).trim();
    return login && text.toLocaleLowerCase().startsWith(`${patient} `) ? `patient:${login}` : typed;
  };
  return [
    dateTimeColumn('timestamp', t('audit.columns.when'), 170),
    textColumn('userName', t('audit.columns.user'), 180, {
      cellRenderer: who,
      exportText: who,
      searchValueTransformer: storedWho,
    }),
    textColumn('action', t('audit.columns.action'), 210, {
      cellRenderer: (value: unknown, row?: AuditLogListRow) =>
        value == null || value === '' || !row ? (
          ''
        ) : (
          <button
            type="button"
            onClick={() => onOpen(row.id)}
            className={`cursor-pointer font-medium hover:underline ${
              isAlarming(String(value)) ? 'text-strike-700' : 'text-ink hover:text-pen-700'
            }`}
          >
            {wordFor(words.actions, String(value))}
          </button>
        ),
      exportText: (value: unknown) => wordFor(words.actions, String(value)),
      searchValueTransformer: storedName(words.actions),
    }),
    textColumn('entityName', t('audit.columns.entity'), 180, inWords(words.records)),
    textColumn('recordId', t('audit.columns.record'), 170, {
      cellRenderer: which,
      exportText: which,
      // The other records in this column have numbers, and a number is asked for as it is.
      searchValueTransformer: (typed: string) => (/^\d+$/.test(typed.trim()) ? typed : reportCode(typed)),
    }),
    textColumn('module', t('audit.columns.module'), 200, inWords(words.modules)),
    textColumn('ipAddress', t('audit.columns.ip'), 130, { visible: false }),
    codeColumn('correlationId', t('audit.columns.request'), 200, { visible: false }),
  ];
}
