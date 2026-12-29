import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { DetailRow } from '@/components/ui/DetailItem';
import { Dialog } from '@/components/ui/Dialog';
import { Disclosure } from '@/components/ui/Disclosure';
import { ErrorState } from '@/components/ui/ErrorState';
import { Spinner } from '@/components/ui/Spinner';
import { Table, Td, Th } from '@/components/ui/Table';
import { useFormat } from '@/utils/format';
import { useAuditEntry } from '../api';
import {
  auditRows,
  auditShape,
  fieldLabel,
  isEmpty,
  isRecord,
  REDACTED,
  type AuditFieldRow,
} from '../diff';
import { auditSentence, auditWords, wordFor } from '../labels';
import type { AuditLogDto, AuditValue } from '../types';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

type Shape = ReturnType<typeof auditShape>;

/**
 * One audit entry (docs/16 §4): what happened in a sentence, when, and the record as it was and
 * as it became, field by field. An update lists the fields that changed; an event that records
 * whole objects (a settings group) hides the unchanged fields until asked, and a record added or
 * deleted its empty ones. Where the request came from, and the names as they are stored, are
 * under "Technical details".
 */
export function AuditEntryDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const entry = useAuditEntry(id);
  const words = useMemo(() => auditWords(t), [t]);
  const data = entry.data;
  return (
    <Dialog
      title={data ? auditSentence(t, words, data) : t('audit.entry.title')}
      description={
        data
          ? `${format.dateTime(data.timestamp)} · ${wordFor(words.modules, data.module)}`
          : undefined
      }
      onClose={onClose}
      wide
    >
      {entry.isPending ? (
        <div className="grid place-items-center py-12">
          <Spinner />
        </div>
      ) : entry.isError ? (
        <ErrorState
          error={entry.error}
          onRetry={() => void entry.refetch()}
          retrying={entry.isFetching}
        />
      ) : (
        <EntryBody entry={entry.data} />
      )}
    </Dialog>
  );
}

function EntryBody({ entry }: { entry: AuditLogDto }) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const shape = auditShape(entry.oldValues, entry.newValues);
  const rows = auditRows(entry.oldValues, entry.newValues);
  const quiet = rows.filter((row) =>
    shape === 'changed' ? !row.changed : isEmpty(shape === 'created' ? row.after : row.before),
  );
  // An entry whose every field is quiet has nothing else to say: show them.
  const mayHide = quiet.length > 0 && quiet.length < rows.length;
  const visible = mayHide && !showAll ? rows.filter((row) => !quiet.includes(row)) : rows;

  return (
    <div className="space-y-4">
      {rows.length === 0 ? (
        <p className="text-sm text-graphite-600">{t('audit.entry.noValues')}</p>
      ) : (
        <Table label={t('audit.entry.caption')} className="rounded-md border border-rule">
          <thead>
            <tr>
              <Th className="w-1/3">{t('audit.entry.field')}</Th>
              {shape === 'changed' ? (
                <>
                  <Th className="w-1/3">{t('audit.entry.before')}</Th>
                  <Th className="w-1/3">{t('audit.entry.after')}</Th>
                </>
              ) : (
                <Th>
                  {t(entry.action === 'Deleted' ? 'audit.entry.deleted' : 'audit.entry.value')}
                </Th>
              )}
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>*]:border-b-0">
            {visible.map((row) => (
              <FieldRow key={row.field || '(value)'} row={row} shape={shape} />
            ))}
          </tbody>
        </Table>
      )}

      {mayHide ? (
        <Button
          size="sm"
          variant="ghost"
          className="-ms-3"
          onClick={() => setShowAll((current) => !current)}
        >
          {shape === 'changed'
            ? showAll
              ? t('audit.entry.hideUnchanged')
              : t('audit.entry.showUnchanged', { count: quiet.length })
            : showAll
              ? t('audit.entry.hideEmpty')
              : t('audit.entry.showEmpty', { count: quiet.length })}
        </Button>
      ) : null}

      <Disclosure
        className="border-t border-rule pt-3 text-sm"
        summary={<span className="font-medium">{t('audit.entry.technical')}</span>}
      >
        <dl className="mt-2">
          <DetailRow label={t('audit.entry.number')}>{entry.id}</DetailRow>
          <DetailRow label={t('audit.entry.storedAs')}>
            {[entry.action, entry.module, entry.entityName, entry.recordId]
              .filter(Boolean)
              .join(' · ')}
          </DetailRow>
          <DetailRow label={t('audit.entry.address')}>
            {entry.ipAddress ?? t('audit.entry.notRecorded')}
          </DetailRow>
          <DetailRow label={t('audit.entry.browser')}>
            {entry.userAgent ?? t('audit.entry.notRecorded')}
          </DetailRow>
          <DetailRow label={t('audit.entry.request')}>
            {entry.correlationId ?? t('audit.entry.notRecorded')}
          </DetailRow>
        </dl>
      </Disclosure>
    </div>
  );
}

/** A field's name in words; the stored name is its tooltip. */
function useFieldName(): (field: string) => string {
  const { t } = useTranslation();
  const words = useMemo(() => auditWords(t).fields, [t]);
  return (field) =>
    field === ''
      ? t('audit.entry.value')
      : Object.hasOwn(words, field)
        ? words[field]!
        : fieldLabel(field);
}

function FieldRow({ row, shape }: { row: AuditFieldRow; shape: Shape }) {
  const nameOf = useFieldName();
  const lists = shape === 'changed' && isList(row.before) && isList(row.after) && row.changed;
  return (
    <tr>
      <th
        scope="row"
        title={row.field || undefined}
        className="border-b border-rule-subtle px-3 py-2 text-start align-top font-medium break-words first:ps-5"
      >
        {nameOf(row.field)}
      </th>
      {lists ? (
        <ListCells before={row.before as Plain[]} after={row.after as Plain[]} />
      ) : shape === 'changed' ? (
        <>
          <Td className="text-graphite-600">
            <ValueView value={row.before} />
          </Td>
          <Td>
            <ValueView value={row.after} />
          </Td>
        </>
      ) : (
        <Td>
          <ValueView value={shape === 'created' ? row.after : row.before} />
        </Td>
      )}
    </tr>
  );
}

type Plain = string | number | boolean | null;

function isPlain(value: AuditValue | undefined): value is Plain {
  return value !== undefined && (value === null || typeof value !== 'object');
}

function isList(value: AuditValue | undefined): value is Plain[] {
  return Array.isArray(value) && value.every(isPlain);
}

/**
 * A list that changed (a role's permissions): what was taken away on one side, what was added on
 * the other, and what stayed the same behind a line that says how many.
 */
function ListCells({ before, after }: { before: Plain[]; after: Plain[] }) {
  const { t } = useTranslation();
  const removed = before.filter((item) => !after.includes(item));
  const added = after.filter((item) => !before.includes(item));
  const same = before.filter((item) => after.includes(item));
  return (
    <>
      <Td className="text-graphite-600">
        {removed.length > 0 ? (
          <ValueView value={removed} />
        ) : (
          <span className="text-graphite-500">{t('audit.entry.nothingRemoved')}</span>
        )}
      </Td>
      <Td>
        {added.length > 0 ? (
          <ValueView value={added} />
        ) : (
          <span className="text-graphite-500">{t('audit.entry.nothingAdded')}</span>
        )}
        {same.length > 0 ? (
          <Disclosure
            className="mt-1.5"
            summary={t('audit.entry.sameItems', { count: same.length })}
          >
            <div className="mt-1 text-graphite-600">
              <ValueView value={same} />
            </div>
          </Disclosure>
        ) : null}
      </Td>
    </>
  );
}

/** A stored value as a person reads it: dates in the business's format, secrets as "hidden". */
function ValueView({ value }: { value: AuditValue | undefined }) {
  const { t } = useTranslation();
  const format = useFormat();
  const nameOf = useFieldName();
  if (value === undefined)
    return <span className="text-graphite-500">{t('audit.entry.notRecorded')}</span>;
  if (isEmpty(value)) return <span className="text-graphite-500">{t('audit.entry.empty')}</span>;
  if (typeof value === 'boolean') return <>{value ? t('common.yes') : t('common.no')}</>;
  if (typeof value === 'number') return <span className="tabular-nums">{String(value)}</span>;
  if (typeof value === 'string') {
    if (value === REDACTED)
      return <span className="text-graphite-500">{t('audit.entry.hidden')}</span>;
    if (ISO_DATE_TIME.test(value)) return <span title={value}>{format.dateTime(value)}</span>;
    if (ISO_DATE.test(value)) return <span title={value}>{format.date(value)}</span>;
    // Anywhere: a signature's hash has no place to break and would push the other side off the table.
    return <span className="wrap-anywhere whitespace-pre-line">{value}</span>;
  }
  if (isList(value))
    return (
      <ul className="space-y-0.5">
        {value.map((item, index) => (
          <li key={index}>
            <ValueView value={item} />
          </li>
        ))}
      </ul>
    );
  if (isRecord(value) && Object.values(value).every(isPlain))
    return (
      <ul className="space-y-0.5">
        {Object.entries(value).map(([field, item]) => (
          <li key={field}>
            <span className="text-graphite-500" title={field}>
              {nameOf(field)}
            </span>{' '}
            <ValueView value={item} />
          </li>
        ))}
      </ul>
    );
  return (
    <pre className="max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
