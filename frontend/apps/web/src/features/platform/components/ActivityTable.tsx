import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Table, Td, Th } from '@/components/ui/Table';
import i18n from '@/i18n';
import { useFormat, type Formatter } from '@/utils/format';
import { same } from '@/utils/same';
import { platformApi, platformKeys } from '../api';
import {
  AUDIT_ACTIONS,
  CLINIC_STATUSES,
  PAYMENT_METHODS,
  type AuditEntryDto,
  type ClinicStatus,
  type PaymentMethod,
  type PlanDto,
} from '../types';
import { paymentMethodLabel } from './PlatformBits';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/** A reason the server gives by name: `WrongPassword`. */
const CODE_NAME = /^[A-Z][a-z]+(?:[A-Z][a-z]+)+$/;

type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The words for an action the portal records; an action this build does not know, as it is. */
export function actionLabel(t: TFunction, action: string): string {
  return (AUDIT_ACTIONS as readonly string[]).includes(action)
    ? t(`platform.actions.${action as AuditAction}`)
    : action;
}

/** Kept with a record for the server's own use: it changes with every save and tells a reader nothing. */
const BOOKKEEPING = new Set(['rowVersion', 'updatedAt']);

/** One thing an entry recorded; `was` is there when the entry is of a change. */
export interface Fact {
  key: string;
  was?: unknown;
  now: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === '';

/**
 * An entry's details as single facts. Of a before and an after only what changed is left, and what
 * was recorded empty is left out: it says nothing.
 */
export function factsOf(details: unknown): Fact[] {
  if (isEmpty(details)) return [];
  if (!isRecord(details)) return [{ key: '', now: details }];
  const { before, after, ...rest } = details;
  if (isRecord(before) && isRecord(after)) {
    const changed = Object.keys({ ...before, ...after })
      .filter((key) => !BOOKKEEPING.has(key) && !same(before[key], after[key]))
      .map((key) => ({ key, was: before[key], now: after[key] }));
    return [...changed, ...factsOf(rest)];
  }
  // An approved plan request: the numbers of the plan it left and the one it went to.
  if (typeof before === 'number' && typeof after === 'number') {
    const { plan: _named, ...others } = rest;
    return [{ key: 'planId', was: before, now: after }, ...factsOf(others)];
  }
  return Object.entries(details).flatMap(([key, value]): Fact[] => {
    if (isRecord(value) && 'before' in value && 'after' in value) {
      return same(value.before, value.after) ? [] : [{ key, was: value.before, now: value.after }];
    }
    if (isRecord(value)) return factsOf(value);
    return isEmpty(value) ? [] : [{ key, now: value }];
  });
}

/** `accountName` → "Account name". */
function inWords(name: string): string {
  const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a fact is called: its translation, or the recorded name in words. */
function factLabel(t: TFunction, key: string): string {
  const path = `platform.activity.fields.${key}`;
  return key !== '' && i18n.exists(path) ? (t as (key: string) => string)(path) : inWords(key);
}

/** The same thing named by the server's code and by a page here: `AwsS3` is `awsS3`. */
const spelled = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

/** A backup destination's kind or a storage's service, as their own pages call them. */
function kindName(t: TFunction, key: string, value: string): string | null {
  const group =
    key === 'provider'
      ? 'platform.backups.destinations.providers'
      : key === 'kind'
        ? 'platform.storage.kinds'
        : null;
  const path = `${group}.${spelled(value)}`;
  return group && i18n.exists(path) ? (t as (key: string) => string)(path) : null;
}

/** Where an entry names a clinic's status: as itself, or as what it was and became. */
const STATUS_KEYS = new Set(['status', 'from', 'to']);

/** A value as the rest of the portal writes it: dates, money, plans by name, codes in words. */
function factValue(
  t: TFunction,
  format: Formatter,
  plans: PlanDto[],
  key: string,
  value: unknown,
): string {
  // No destination of its own is a place too: Medzivo's storage.
  if (value === null && key === 'destinationId') {
    return t('platform.backups.schedule.platformStorage');
  }
  if (isEmpty(value)) return t('common.none');
  if (Array.isArray(value)) {
    return value.map((item) => factValue(t, format, plans, key, item)).join(', ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'boolean') return t(value ? 'common.yes' : 'common.no');
  if (key === 'amount' || key === 'monthlyPrice') return format.money(String(value));
  if (typeof value === 'number') {
    const isPlan = key === 'plan' || key === 'planId' || key === 'from';
    return (isPlan && plans.find((plan) => plan.id === value)?.name) || String(value);
  }
  const text = String(value);
  if (ISO_DATE.test(text)) return format.date(text);
  if (ISO_INSTANT.test(text)) return format.dateTime(text);
  if (STATUS_KEYS.has(key) && (CLINIC_STATUSES as readonly string[]).includes(text)) {
    return t(`platform.status.${text as ClinicStatus}`);
  }
  if (key === 'method' && (PAYMENT_METHODS as readonly string[]).includes(text)) {
    return paymentMethodLabel(t, text as PaymentMethod);
  }
  return (
    kindName(t, key, text) ?? (key === 'reason' && CODE_NAME.test(text) ? inWords(text) : text)
  );
}

/** This many facts stand in a row; the rest are a click away. */
const SHOWN = 4;

function Details({ details, plans }: { details: unknown; plans: PlanDto[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [all, setAll] = useState(false);
  const facts = factsOf(details);
  if (facts.length === 0) return null;
  // One more would take the room of the button that hides it.
  const folds = facts.length > SHOWN + 1;
  const shown = folds && !all ? facts.slice(0, SHOWN) : facts;
  return (
    <>
      <dl className="flex flex-wrap gap-x-5 gap-y-0.5">
        {shown.map((fact, index) => (
          <div key={`${fact.key}${index}`} className="min-w-0 break-words">
            {fact.key ? (
              <dt className="me-1.5 inline text-graphite-500">{factLabel(t, fact.key)}</dt>
            ) : null}
            <dd className="inline text-graphite-800">
              {'was' in fact ? (
                <>
                  <span className="text-graphite-600">
                    {factValue(t, format, plans, fact.key, fact.was)}
                  </span>
                  {' → '}
                </>
              ) : null}
              {factValue(t, format, plans, fact.key, fact.now)}
            </dd>
          </div>
        ))}
      </dl>
      {folds ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="mt-0.5 text-pen-700 hover:underline pointer-coarse:-mb-2 pointer-coarse:py-2.5"
        >
          {all
            ? t('platform.activity.less')
            : t('platform.activity.more', { count: facts.length - SHOWN })}
        </button>
      ) : null}
    </>
  );
}

function ClinicLink({ entry }: { entry: AuditEntryDto }) {
  if (!entry.clinicId || !entry.clinicCode) return null;
  return (
    <Link to={`/clinics/${entry.clinicId}`} className="text-ink hover:text-pen-700 hover:underline">
      {entry.clinicCode}
    </Link>
  );
}

/** Who did what, when: the portal's log, or one clinic's part of it. */
export function ActivityTable({
  entries,
  showClinic = true,
}: {
  entries: AuditEntryDto[];
  showClinic?: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  // An entry may name a plan by its number only.
  const plans = useQuery({
    queryKey: platformKeys.plans(),
    queryFn: ({ signal }) => platformApi.plans(signal),
  });
  const who = (entry: AuditEntryDto) =>
    entry.user === 'system' ? t('platform.activity.automatic') : entry.user;

  return (
    <Table label={t('platform.activity.title')}>
      <thead>
        <tr>
          <Th className="max-md:hidden">{t('platform.activity.when')}</Th>
          <Th>{t('platform.activity.action')}</Th>
          {showClinic ? <Th className="max-md:hidden">{t('platform.activity.clinic')}</Th> : null}
          <Th className="max-md:hidden">{t('platform.activity.details')}</Th>
          <Th className="max-lg:hidden">{t('platform.activity.who')}</Th>
        </tr>
      </thead>
      <tbody className="[&>tr:last-child>td]:border-b-0">
        {entries.map((entry) => (
          <tr key={entry.id}>
            <Td className="whitespace-nowrap max-md:hidden">
              {format.dateTime(entry.at)}
              {/* A tablet needs the room for the details: who stands under when. */}
              <span className="mt-0.5 block text-xs text-graphite-500 lg:hidden">{who(entry)}</span>
            </Td>
            <Td className="md:w-44 lg:w-56">
              <span className="font-medium">{actionLabel(t, entry.action)}</span>
              {/* Narrow, the row is read downwards: what, when and by whom, then the details. */}
              <div className="mt-0.5 space-y-0.5 md:hidden">
                <p className="text-xs break-words text-graphite-500">
                  {`${format.dateTime(entry.at)}, ${who(entry)}`}
                </p>
                {showClinic && entry.clinicCode ? (
                  <p>
                    <ClinicLink entry={entry} />
                  </p>
                ) : null}
                <Details details={entry.details} plans={plans.data ?? []} />
              </div>
            </Td>
            {showClinic ? (
              <Td className="max-md:hidden">
                <ClinicLink entry={entry} />
              </Td>
            ) : null}
            <Td className="max-md:hidden">
              <Details details={entry.details} plans={plans.data ?? []} />
            </Td>
            <Td className="text-graphite-600 max-lg:hidden">{who(entry)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
