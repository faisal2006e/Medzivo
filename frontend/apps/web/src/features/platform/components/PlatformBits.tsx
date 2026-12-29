import React, { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Badge, StatusDot, UsualState, type Tone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { useFormat } from '@/utils/format';
import type { ClinicListItem, PaymentMethod, ClinicStatus } from '../types';

/** Small pieces the portal's pages share. */

/** Amber waits for a payment, red is shut out. The others ask for nothing. */
const STATUS_TONES: Record<ClinicStatus, Tone> = {
  trial: 'neutral',
  active: 'neutral',
  pastDue: 'flag',
  readOnly: 'strike',
  suspended: 'strike',
  cancelled: 'neutral',
};

/** Beside a clinic's name in a page's title. */
export function ClinicStatusBadge({ status }: { status: ClinicStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`platform.status.${status}`)}</Badge>;
}

/** The same status in a table or a list. */
export function ClinicStatusDot({ status }: { status: ClinicStatus }) {
  const { t } = useTranslation();
  const word = t(`platform.status.${status}`);
  return status === 'active' ? (
    <UsualState>{word}</UsualState>
  ) : (
    <StatusDot tone={STATUS_TONES[status]}>{word}</StatusDot>
  );
}

/** Whole days from one calendar day (`yyyy-MM-dd`) to another; negative once it has passed. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** How near is near: a week before a trial or a paid period ends, it is written in amber. */
const NEAR_DAYS = 7;

/**
 * Until when a clinic may work: the end of its trial or of what it has paid for, as a date for a
 * column that says so (or "Until …" with `words`), or the day it becomes read-only. A closed clinic
 * has no such day.
 */
export function ClinicAccess({
  clinic,
  words = false,
}: {
  clinic: Pick<ClinicListItem, 'status' | 'trialEndsAt' | 'paidUntil' | 'readOnlyFrom'>;
  words?: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  if (clinic.status === 'suspended' || clinic.status === 'cancelled') return null;
  if ((clinic.status === 'pastDue' || clinic.status === 'readOnly') && clinic.readOnlyFrom) {
    return (
      <span className={clinic.status === 'readOnly' ? 'text-strike-700' : 'text-flag-700'}>
        {t('platform.clinics.access.readOnly', { date: format.date(clinic.readOnlyFrom) })}
      </span>
    );
  }
  const until = clinic.paidUntil ?? clinic.trialEndsAt;
  if (!until) return null;
  const near = daysBetween(format.today(), until) <= NEAR_DAYS;
  return (
    <span className={near ? 'text-flag-700' : undefined}>
      {words
        ? t('platform.clinics.access.until', { date: format.date(until) })
        : format.date(until)}
    </span>
  );
}

export function paymentMethodLabel(t: TFunction, method: PaymentMethod): string {
  return t(`platform.clinic.methods.${method}`);
}

/** The line as it starts a sentence or stands alone: "Unlimited branches, 5 doctors". */
export const sentence = (line: string) => line.charAt(0).toUpperCase() + line.slice(1);

/** A limit, or "no limit" when there is none. */
export function limitText(t: TFunction, value: number | null): string {
  return value == null ? t('platform.plans.noLimit') : String(value);
}

/**
 * "2 branches, 6 doctors*, unlimited users": what a plan or a clinic may have, a star on a limit
 * set for the clinic instead of its plan's.
 */
export function limitsLine(
  t: TFunction,
  limits: { branches: number | null; doctors: number | null; users: number | null },
  overridden: { branches?: boolean; doctors?: boolean; users?: boolean } = {},
): string {
  const part = (kind: 'branches' | 'doctors' | 'users') => {
    const value = limits[kind];
    const text =
      value == null
        ? t(`platform.limits.${kind}Unlimited`)
        : t(`platform.limits.${kind}`, { count: value });
    return overridden[kind] ? `${text}*` : text;
  };
  return [part('branches'), part('doctors'), part('users')].join(', ');
}

/**
 * A value to carry somewhere else exactly as it is (a one-time password, an address to register),
 * selected as one piece, with a copy button. Never stored: it leaves the page when the dialog or
 * page that shows it closes.
 */
export function SecretValue({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <code
        aria-label={label}
        className="min-w-0 flex-1 rounded-md border border-rule bg-inset px-3 py-1 font-mono text-base break-all text-ink select-all"
      >
        {value}
      </code>
      <CopyButton value={value} name={label} />
    </div>
  );
}

export interface SignInDetail {
  label: string;
  value: string;
  /** Where they sign in: opens in a new tab. */
  href?: string;
  /** The password: in the face it is typed in, selected as one piece. */
  secret?: boolean;
}

/**
 * What somebody needs to sign in, to be passed on together: each line can be copied by itself, and
 * "Copy all" gives the lot as plain text for a message.
 */
export function SignInDetails({ items }: { items: SignInDetail[] }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(
        items.map(({ label, value }) => `${label}: ${value}`).join('\n'),
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      /* No clipboard (an insecure context): the values are selectable by hand. */
    }
  };
  return (
    <div>
      <dl className="divide-y divide-rule-subtle border-y border-rule">
        {items.map(({ label, value, href, secret }) => (
          <div
            key={label}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto]"
          >
            <dt className="text-sm text-graphite-500 max-sm:col-span-2">{label}</dt>
            <dd className="min-w-0 text-base break-words text-ink">
              {secret ? (
                <code aria-label={label} className="font-mono break-all select-all">
                  {value}
                </code>
              ) : href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-pen-700 hover:underline"
                >
                  {value}
                </a>
              ) : (
                <span className="select-all">{value}</span>
              )}
            </dd>
            <CopyButton value={value} name={label} />
          </div>
        ))}
      </dl>
      <div className="mt-4">
        {/* In a dialog it takes the focus: Enter copies, where the first button would close it for good. */}
        <Button variant="primary" data-autofocus="" onClick={() => void copyAll()}>
          <span aria-live="polite">
            {t(copied ? 'common.copied' : 'platform.newClinic.copyAll')}
          </span>
        </Button>
      </div>
    </div>
  );
}

/** One of a row of totals, as plain text: inside a `<dl>`. */
export function Figure({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: 'neutral' | 'flag' | 'strike';
}) {
  const accent =
    tone === 'flag' ? 'text-flag-700' : tone === 'strike' ? 'text-strike-700' : 'text-ink';
  return (
    <div>
      <dt className="text-sm text-graphite-600">{label}</dt>
      <dd>
        <span className={`text-xl font-semibold tabular-nums ${accent}`}>{value}</span>
        {hint ? <span className="block text-xs text-graphite-500">{hint}</span> : null}
      </dd>
    </div>
  );
}

/** Previous / next under a paged list. */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-end gap-2 border-t border-rule px-5 py-2.5 text-sm text-graphite-600">
      <span className="me-1.5 tabular-nums">{t('platform.clinics.page', { page, pages })}</span>
      <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('platform.clinics.previous')}
      </Button>
      <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t('platform.clinics.next')}
      </Button>
    </nav>
  );
}
