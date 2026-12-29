import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { z } from 'zod';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { createValidators, FormActions, FormInput, FormSelect, FormTextarea, idOrNull, useServerErrors } from '@/components/form';
import { Button, buttonClass } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { useBranchField } from '@/features/clinical/branches';
import { useInvalidateClinical } from '@/features/clinical/change';
import { choices, LETTER_KINDS } from '@/features/clinical/options';
import { PatientPageHeader } from '@/features/clinical/PatientPageHeader';
import { useMyDoctor } from '@/features/clinical/useMyDoctor';
import { usePrint } from '@/features/printing/usePrint';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import NotFoundPage from '@/pages/NotFound';
import { ROUTES, routePath } from '@/routes/access';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import type { LetterDto, LetterKind, PatientDto, WriteLetterRequest } from '@/types/api';
import { usePatient } from '../api';

/** What the server takes. */
const LONGEST = { recipient: 500, subject: 200, body: 20_000 };

/**
 * `/patients/:id/letters/new` (Encounter.Sign), with `?encounterId=` when it is written in a visit: a
 * letter on the doctor's own pad. The address is the patient's, so two letters are two tabs, and a
 * letter half written for one person never becomes another's.
 */
export default function LetterPage() {
  const { t } = useTranslation();
  const id = Number(useParams().id);
  const valid = Number.isInteger(id) && id > 0;
  const [params] = useSearchParams();
  const query = usePatient(valid ? id : null);
  if (!valid) return <NotFoundPage />;
  if (query.isPending) return <FormSkeleton rows={4} />;
  // Only while there is nothing to show: a later reading that fails must not take a half-written letter away.
  if (!query.data)
    return (
      <>
        <PageHeader parent={{ to: ROUTES.patients.path, label: t('nav.patients') }} title={t('letters.write')} />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </>
    );
  return <LetterEditor key={query.data.id} patient={query.data} visit={idOrNull(params.get('encounterId') ?? '')} />;
}

interface LetterValues {
  kind: string;
  branchId: string;
  recipient: string;
  subject: string;
  body: string;
}

function LetterEditor({ patient, visit }: { patient: PatientDto; visit: number | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const report = useErrorReporter();
  const invalidate = useInvalidateClinical();
  const branch = useBranchField();
  const { print } = usePrint();
  const { user } = useAuth();
  const doctor = useMyDoctor().data;
  // The visit it was begun in: a second link to this page must not move what is already written.
  const [encounterId, setEncounterId] = useState(visit);
  const [signing, setSigning] = useState<LetterValues | null>(null);
  const [busy, setBusy] = useState(false);
  const branches = encounterId === null ? branch.field[0]?.options : undefined;

  const schema = useMemo(() => {
    const v = createValidators(t);
    return z.object({
      kind: v.requiredSelect(),
      branchId: branches ? v.requiredSelect() : z.string(),
      recipient: v.requiredText(LONGEST.recipient),
      subject: v.requiredText(LONGEST.subject),
      body: v.requiredText(LONGEST.body),
    });
  }, [branches, t]);
  const form = useForm<LetterValues>({
    resolver: zodResolver(schema),
    defaultValues: { kind: 'referral', branchId: branch.initial, recipient: '', subject: '', body: '' },
  });
  const applyServerErrors = useServerErrors(form);
  const { isDirty } = form.formState;
  // The tab stays open behind the others: while nothing is written, it is for whatever opened it last.
  if (!isDirty && visit !== encounterId) setEncounterId(visit);
  useUnsavedChanges(isDirty);
  useTabTitle(t('letters.about', { name: patient.fullName }));

  const back =
    encounterId === null
      ? `${routePath('patientView', { id: patient.id })}?tab=letters`
      : routePath('encounterView', { id: encounterId });

  const sign = async (values: LetterValues) => {
    setBusy(true);
    try {
      const body: WriteLetterRequest = {
        patientId: patient.id,
        branchId: idOrNull(values.branchId),
        encounterId,
        kind: values.kind as LetterKind,
        recipient: values.recipient.trim(),
        subject: values.subject.trim(),
        body: values.body.trim(),
      };
      const letter = await apiPost<LetterDto>(API.LETTERS.LIST, body);
      toast.success(t('letters.written'));
      void invalidate();
      void print('letter', letter.id);
      navigate(back, { replace: true });
    } catch (error) {
      setSigning(null);
      report(error, applyServerErrors);
    } finally {
      setBusy(false);
    }
  };

  const head = (
    <PatientPageHeader
      parent={
        encounterId === null
          ? { to: back, label: t('letters.title') }
          : { to: back, label: t('encounters.one') }
      }
      patientId={patient.id}
      name={patient.fullName}
    />
  );

  if (!user?.doctor)
    return (
      <div className="max-w-4xl space-y-5">
        {head}
        <Notice title={t('letters.doctorsOnly')}>{t('letters.doctorsOnlyBody')}</Notice>
      </div>
    );

  const { control } = form;
  return (
    <div className="max-w-4xl space-y-6">
      {head}
      <form onSubmit={form.handleSubmit((values) => setSigning(values))} noValidate>
        <h2 className="border-t border-rule pt-5 text-md font-semibold text-ink">{t('letters.write')}</h2>
        <div className="mt-4 grid gap-x-5 gap-y-4 pb-8 sm:grid-cols-2">
          {/* Whom it is to stands beside what it is, as on the page itself, so the writing starts high. */}
          <FormTextarea
            control={control}
            name="recipient"
            label={t('letters.recipient')}
            hint={t('letters.recipientHint')}
            required
            rows={branches ? 8 : 4}
            maxLength={LONGEST.recipient}
          />
          <div className="space-y-4">
            <FormSelect
              control={control}
              name="kind"
              label={t('letters.kind')}
              required
              clearable={false}
              searchable={false}
              options={choices('letters.kinds', LETTER_KINDS)}
            />
            {branches ? (
              <FormSelect control={control} name="branchId" label={t('fields.branch')} required clearable={false} options={branches} />
            ) : null}
            <FormInput control={control} name="subject" label={t('letters.subject')} required maxLength={LONGEST.subject} autoComplete="off" />
          </div>
          <FormTextarea control={control} name="body" label={t('letters.body')} required rows={20} maxLength={LONGEST.body} className="leading-relaxed" wide />
        </div>
        <FormActions state={busy ? 'saving' : null} note={busy ? null : isDirty ? t('letters.notKept') : null}>
          <Link to={back} className={buttonClass('secondary')}>
            {t('common.cancel')}
          </Link>
          <Button type="submit" variant="primary" disabled={busy}>
            {t('letters.signAndPrint')}
          </Button>
        </FormActions>
      </form>
      {signing ? (
        <ConfirmDialog
          title={t('letters.signTitle')}
          confirmLabel={t('letters.signAndPrint')}
          destructive={false}
          pending={busy}
          onClose={() => setSigning(null)}
          onConfirm={() => void sign(signing)}
          description={
            <>
              <p className="font-medium text-ink">{patient.fullName}</p>
              <p className="text-sm break-words text-graphite-500">
                {t('letters.signTo', { kind: t(`letters.kinds.${signing.kind as LetterKind}`), name: signing.recipient.trim().split('\n')[0] })}
              </p>
              <div className="mt-3 space-y-3">
                <p>{t('letters.signBody')}</p>
                {/* Only when the server says so: an answer that did not come says nothing about a signature. */}
                {doctor && doctor.signatureUrl === null ? (
                  <p className="text-sm text-graphite-600">
                    {t('clinical.final.noSignature')}{' '}
                    <Link
                      to={ROUTES.profile.path}
                      onClick={() => setSigning(null)}
                      className="text-pen-700 underline-offset-2 hover:underline"
                    >
                      {t('clinical.final.addSignature')}
                    </Link>
                  </p>
                ) : null}
              </div>
            </>
          }
        />
      ) : null}
    </div>
  );
}
