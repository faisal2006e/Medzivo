import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiDelete, apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { blankToNull } from '@/components/form';
import { StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Section } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { useChange } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { choices, CONSENT_TYPES } from '@/features/clinical/options';
import { useAuth } from '@/hooks/useAuth';
import type { ConsentDto, ConsentType, PatientDto, PortalAccessDto, PortalPasswordDto } from '@/types/api';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { useConsents, usePortalAccess } from '../api';
import { IssuedPassword } from './IssuedPassword';

/** What the patient agreed to, and when they took it back; a withdrawn consent stays on the record. */
export function ConsentPanel({ patient }: { patient: PatientDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can } = useAuth();
  const query = useConsents(patient.id);
  const change = useChange();
  const [giving, setGiving] = useState(false);
  const [withdrawing, setWithdrawing] = useState<ConsentDto | null>(null);
  const mayManage = can(P.Patient.Consent);
  const fields = useMemo<FieldSpec[]>(
    () => [
      { name: 'type', label: t('consents.type'), kind: 'select', required: true, options: choices('consents.types', CONSENT_TYPES) },
      { name: 'givenBy', label: t('consents.givenBy'), hint: t('consents.givenByHint'), required: true, max: 150 },
      { name: 'notes', label: t('fields.notes'), kind: 'long', max: 1000 },
    ],
    [t],
  );
  return (
    <Section
      title={t('consents.title')}
      actions={
        mayManage ? (
          <Button size="sm" onClick={() => setGiving(true)}>
            {t('consents.record')}
          </Button>
        ) : null
      }
    >
      {query.isPending ? (
        <Skeleton className="h-24" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : query.data.length === 0 ? (
        <p className="text-sm text-graphite-500">{t('consents.none')}</p>
      ) : (
        <ul className="divide-y divide-rule-subtle border-t border-rule-subtle">
          {query.data.map((consent) => (
            <li key={consent.id} className="flex items-start gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <p className={`text-base font-medium ${consent.withdrawnAt ? 'text-graphite-600' : 'text-ink'}`}>
                    {t(`consents.types.${consent.type}`)}
                  </p>
                  <StatusDot tone={consent.withdrawnAt ? 'neutral' : 'mark'}>
                    {t(consent.withdrawnAt ? 'consents.withdrawn' : 'consents.given')}
                  </StatusDot>
                </div>
                <p className="text-graphite-600">
                  {t('consents.line', { name: consent.givenBy, when: format.dateTime(consent.givenAt) })}
                </p>
                {consent.notes ? <p className="whitespace-pre-line text-graphite-600">{consent.notes}</p> : null}
                {consent.withdrawnAt ? (
                  <p className="text-graphite-600">
                    {t('consents.withdrawnLine', { when: format.dateTime(consent.withdrawnAt), reason: consent.withdrawnReason ?? '' })}
                  </p>
                ) : null}
              </div>
              {mayManage && !consent.withdrawnAt ? (
                <Button size="sm" variant="ghost" onClick={() => setWithdrawing(consent)}>
                  {t('consents.withdraw')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {giving ? (
        <FieldsDialog
          title={t('consents.record')}
          description={t('consents.recordHint')}
          fields={fields}
          values={{ type: '', givenBy: patient.fullName, notes: '' }}
          onClose={() => setGiving(false)}
          onSubmit={async (values) => {
            await apiPost(API.PATIENTS.CONSENTS(patient.id), {
              type: values.type as ConsentType,
              givenBy: values.givenBy.trim(),
              notes: blankToNull(values.notes),
            });
            void change.invalidate();
            setGiving(false);
          }}
        />
      ) : null}
      {withdrawing ? (
        <ReasonDialog
          title={t('consents.withdrawTitle')}
          description={withdrawing.type === 'portalAccess' ? t('consents.withdrawPortal') : t('consents.withdrawBody')}
          label={t('fields.reason')}
          confirmLabel={t('consents.withdraw')}
          destructive
          pending={change.busy}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={1000}
          onClose={() => setWithdrawing(null)}
          onConfirm={(reason) =>
            void change
              .run(() => apiPost<ConsentDto[]>(API.PATIENTS.WITHDRAW_CONSENT(patient.id, withdrawing.id), { reason }))
              .then((done) => (done ? setWithdrawing(null) : undefined))
          }
        />
      ) : null}
    </Section>
  );
}

/** The patient's own sign-in: only with their consent, with a password shown once and changed at first use. */
export function PortalPanel({ patient }: { patient: PatientDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const access = usePortalAccess(patient.id, true);
  const change = useChange();
  const [issuing, setIssuing] = useState(false);
  /** `again` is remembered with it: once it is made, the account is there either way. */
  const [issued, setIssued] = useState<(PortalPasswordDto & { again: boolean }) | null>(null);
  const [closing, setClosing] = useState(false);
  const issue = useRef<HTMLButtonElement>(null);
  const fields = useMemo<FieldSpec[]>(
    () => [{ name: 'login', label: t('portalAccess.login'), hint: t('portalAccess.loginHint'), required: true, max: 256 }],
    [t],
  );
  const data = access.data;
  const open = data?.hasAccount && data.isActive;
  return (
    <Section title={t('portalAccess.title')} hint={t('portalAccess.hint')}>
      {access.isPending ? (
        <Skeleton className="h-16" />
      ) : access.isError ? (
        <ErrorState error={access.error} onRetry={() => void access.refetch()} retrying={access.isFetching} />
      ) : (
        <>
          <p className="text-base text-ink">
            {open
              ? t('portalAccess.open', { login: data?.login ?? '' })
              : t(!data?.hasConsent ? 'portalAccess.needsConsent' : data.hasAccount ? 'portalAccess.closed' : 'portalAccess.none')}
          </p>
          {open ? (
            <p className="text-sm text-graphite-600">
              {data?.lastLoginAt ? t('portalAccess.lastUsed', { when: format.dateTime(data.lastLoginAt) }) : t('portalAccess.neverUsed')}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button ref={issue} size="sm" disabled={!data?.hasConsent} onClick={() => setIssuing(true)}>
              {t(open ? 'portalAccess.newPassword' : 'portalAccess.create')}
            </Button>
            {open ? (
              <Button size="sm" variant="ghost" onClick={() => setClosing(true)}>
                {t('portalAccess.close')}
              </Button>
            ) : null}
          </div>
        </>
      )}
      {issuing ? (
        <FieldsDialog
          title={t(open ? 'portalAccess.newPasswordTitle' : 'portalAccess.create')}
          description={t(open ? 'portalAccess.newPasswordHint' : 'portalAccess.createHint')}
          fields={fields}
          values={{ login: data?.login ?? patient.email ?? patient.phone ?? patient.code }}
          submitLabel={t('portalAccess.issue')}
          onClose={() => setIssuing(false)}
          onSubmit={async (values) => {
            const made = await apiPost<PortalPasswordDto>(API.PATIENTS.PORTAL(patient.id), { login: values.login.trim() });
            setIssued({ ...made, again: Boolean(open) });
            void change.invalidate();
            setIssuing(false);
          }}
        />
      ) : null}
      {issued ? (
        <IssuedPassword
          name={patient.fullName}
          issued={issued}
          again={issued.again}
          onClose={() => {
            setIssued(null);
            // It was opened by the dialog before it, which is gone: the way back is the button that began it.
            issue.current?.focus();
          }}
        />
      ) : null}
      {closing ? (
        <ConfirmDialog
          title={t('portalAccess.closeTitle', { name: patient.fullName })}
          description={t('portalAccess.closeBody')}
          confirmLabel={t('portalAccess.close')}
          destructive={false}
          pending={change.busy}
          onClose={() => setClosing(false)}
          onConfirm={() =>
            void change
              .run(() => apiDelete<PortalAccessDto>(API.PATIENTS.PORTAL(patient.id)))
              .then(() => setClosing(false))
          }
        />
      ) : null}
    </Section>
  );
}
